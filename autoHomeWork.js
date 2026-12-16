// ==UserScript==
// @name         小雅作业自动批改
// @namespace    https://bbs.tampermonkey.net.cn/
// @version      3.4
// @description  自动化批改作业
// @author       jrz
// @match        https://nankai.ai-augmented.com/app/jx-web/mycourse/**/task
// @match        https://nankai.ai-augmented.com/app/jx-web/mycourse/**/resource/**
// @grant        GM.xmlHttpRequest
// @connect      api.deepseek.com
// @run-at       document-start
// ==/UserScript==

/*
    作业批改 页面全局变量 
*/
const tokenKey = 'NK-prd-access-token';
const LLMLocalKey = 'auto-homework-llm_api_key';

let curQuoteId = null; // 记录当前的quote_id
let resolveQuoteId = null; // 事件驱动quote_id
const apiGateway = 'https://nankai.ai-augmented.com/api/jx-oresource';
const aiBaseUrl = 'https://api.deepseek.com/chat/completions';
const systemPrompt = `你是专业客观的Java作业智能批改助手。
任务：根据【作业要求】、学生作业（文件名与阿里云OSS下载链接以map形式提供）、历史打分记录进行评分。

硬性打分规则：
1. 评分优先客观公正，依据作业本身质量判定，严禁为了凑平均分故意压分或者抬分；班级整体平均分目标区间为 85～90，仅作为整体分布参考；
2. 基础功能全部正确实现，基准分约 90；
3. 额外实现拓展功能、完善边界/异常处理、代码健壮性好、结构规范，可酌情高于90；
4. 功能缺失、逻辑错误、运行报错、不符合作业要求，按错误程度扣分；
5. 参考历史打分记录，保证评分标准前后一致。

重要输出约束：
你只允许输出最终的分数数字，不要输出任何评语、解释、文字说明、多余符号，除此之外不能有任何其他内容。`;
const LLM_model = 'deepseek-flash';
let LLM_api_key = null;

/* 
    task 页面全局变量
*/
const curTaskKey = 'auto-homework-cur-taskId';
const tasksCountKey = 'auto-homework-task_count';
const taskBoardHref = 'auto-homework-taskBoardHref';

function waitElementRender(selector, interval = 200, timeout = 3000) {
    return new Promise((resolve) => {
        const start = Date.now();
        const timer = setInterval(() => {
            const e = document.querySelector(selector);
            if (e) {
                clearInterval(timer); // 找到了就直接中断timer 
                resolve(e);
            }

            if (Date.now() - start >= timeout) {
                clearInterval(timer);
                resolve(null);
            }
        }, interval);
    });
}

function waitElementRenderWithCond(selector, interval = 200, filter_text = '跳转') {
    return new Promise((resolve) => {
        const timer = setInterval(() => {
            const btn = Array.from(document.querySelectorAll(selector)).find((b) => b.innerText.includes(filter_text)); // 这个selector可能会筛选出很多，需要过滤
            if (btn) {
                clearInterval(timer);
                resolve(btn);
            }
        }, interval);
    });
}

function getCookie(key) {
    const reg = new RegExp(`(^|; )${key}=([^;]*)`);
    const match = document.cookie.match(reg);
    return match ? decodeURIComponent(match[2]) : null;
}

/*
tbody下的孩子节点(task)全部渲染完毕
*/
function waitTasksAppear(tbody) {
    return new Promise((resolve) => {
        if (tbody.children.length > 0) {
            resolve(tbody);
            return;
        }

        const obs = new MutationObserver(() => {
            if (tbody.children.length > 0) {
                obs.disconnect();
                resolve(tbody);
            }
        });
        obs.observe(tbody, {childList: true});
    })
}

async function getTasks() {
    // 1. tbody 渲染完毕
    const tbody = await waitElementRender("tbody.ant-table-tbody");
    // 2. 等待tbody中的tasks渲染完毕
    await waitTasksAppear(tbody);

    // 3. 执行逻辑
    const rows = tbody.children;
    console.log(`[getTasks] tasks count: ${rows.length}...`);
    
    const tasks = []; // 存放任务标签 
    for (const row of rows) {
        const task = row.querySelector(".xy_clickable");
        if (task !== null) {
            tasks.unshift(task);
        }
    }
    tasks.forEach((value, index) => {
        console.log(`[getTasks] task${index}:`, value);
    });
    return tasks;
}

async function getReviewBtnAndClick() {
    const reviewBtn = await waitElementRender('a[data-xy-click-pt-name="批阅"]');
    reviewBtn.click();
}

function updateCurTaskId() {
    const curTaskId = localStorage.getItem(curTaskKey), tasksCount = localStorage.getItem(tasksCountKey);
    if (curTaskId !== tasksCount) {
        const nextTaskId = parseInt(curTaskId) + 1;
        // 更新当前最新执行任务
        localStorage.setItem(curTaskKey, nextTaskId.toString());
    }
}

function waitForQuoteId(timeout = 5000) {
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            resolveQuoteId = null;
            resolve(null);
        }, timeout);

        resolveQuoteId = (quoteId) => {
            clearTimeout(timer);
            resolveQuoteId = null;
            resolve(quoteId);
        };
    });
}

function callOssApi(filename, quote_id) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest(); 
        // Query params 就file_name一个
        const params = new URLSearchParams();
        params.set('filename', filename);
        
        const url = `${apiGateway}/cloud/file_down/${quote_id}/v2?${params}`;
        xhr.open('GET', url, true);
        xhr.withCredentials = true; // 一定要携带cookie 
        // 设置请求头
        const token = getCookie(tokenKey); // token起验证作用，要从cookie中获取
        console.log(`[callOssApi] token: ${token}`);
        console.log(`[callOssApi] url: ${url}`);
        xhr.setRequestHeader('authorization', `Bearer ${token}`);
        xhr.setRequestHeader('x-language', 'zh-CN');

        xhr.onload = function() { 
            if (xhr.status < 200 || xhr.status >= 300) {
                reject(new Error(`HTTP ${xhr.status}: ${xhr.statusText}`));
                return;
            }

            try {
                const result = JSON.parse(xhr.responseText);

                if (!result.success || !result.data?.download_url) {
                    reject(new Error(result.message || '获取 download_url 失败'));
                    return;
                }

                resolve({
                    filename,
                    downloadUrl: result.data.download_url,
                    size: result.data.size
                });
            } catch (err) {
                reject(err);
            }
        }

        xhr.onerror = function () {
            reject(new Error('callOssApi, Network Error'));
        };

        xhr.ontimeout = function () {
            reject(new Error('Request Timeout'));
        };

        xhr.timeout = 5000; // 请求超时时间
        xhr.send();
    });
}

/*
请求v2格式接口 获取文件的阿里云OSS download_url

接口格式，不要忘记携带cookie:
    https://nankai.ai-augmented.com/api/jx-oresource/cloud/file_down/${quote_id}/v2?filename=${filename}
*/
async function getFilesDownLoadUrls(fileMap) {
    if (!fileMap || fileMap.size === 0) {
        console.error('[getFilesDownLoadUrls] In getFileDownLoadUrls, you have passed empty fileMap!')
        return null;
    }
    
    const downloadUrlsMap = new Map();
    for (const [quote_id, filename] of fileMap) {
        try {
            const res = await callOssApi(filename, quote_id);
            downloadUrlsMap.set(quote_id, res); // 避免文件名重名覆盖等
            console.log(`[getFilesDownLoadUrls] [quote_id: ${quote_id}, filename: ${filename}] get downloadUrl successfully, download_url: ${res.downloadUrl}`);
        } catch (err) {
            console.error(`[getFilesDownLoadUrls] [quote_id: ${quote_id}, filename: ${filename}] get downloadUrl failed!, e: ${err.message}`);
        }
    }
    return downloadUrlsMap;
}

/*
拼接传给ai的messages

args:
1. systemPrompt string 系统提示词; 
2. title string 题目;
3. downloadUrls Map<string, string> 用户作业文件下载地址;
4. scoreHistory Array<number> 过往打分记录历史
*/
async function getMessages(systemPrompt, title, downloadUrls, scoreHistory) {
    // 1. 拼接UserContext title + downloadUrls + scoreHistory
    const files = Array.from(downloadUrls.values()).map(file => ({
        filename: file.filename,
        downloadUrl: file.downloadUrl
    }));

    const userContext = `
作业题目：
${title}

过往的打分记录：
${JSON.stringify(scoreHistory, null, 2)}

学生的作业文件对应的阿里云oss下载地址：
${JSON.stringify(files, null, 2)}
`
    // 2. 拼接messages
    return [
        {role: 'system', content: systemPrompt},
        {role: 'user', content: userContext},
    ];
}

/*
请求LLM回复
*/
async function getLLMResp(messages, api_key) {
    try {
        const res = await GM.xmlHttpRequest({
            method: "POST",
            url: aiBaseUrl,
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${api_key}`,
            },
            data: JSON.stringify({
                model: LLM_model,
                messages: messages,
                stream: false
            })
        });

        if (res.status < 200 || res.status >= 300) {
            throw new Error(`HTTP status error, status: ${res.status}`);
        }

        const data = JSON.parse(res.responseText);
        return data.choices[0].message.content;
    } catch (err) {
        console.error(`[getLLMResp] err: ${err}`);
        throw err; // 遇到bug就停，不要瞎改
    }
}

/*
让ai打分

args: 
    title string 题目
    history [] 过往的打分历史

1. 基于点击事件会发送请求，获取quote_id，建立映射quote_id -> filename;
2. 用quote_id + filename 拼接v2格式接口，请求远端获取oss download_url;
3. System_promt + download_urls + user_prompt 发送给ai，然后获取分数响应;
*/
async function callAI(title, scoreHistory) {
    // 获取左侧所有文件元素
    const hwFileList = await waitElementRender('.attach_subject_file_list')
    if (hwFileList === null) {
        console.log('[callAI] 无法获取左侧文件栏列表标签元素');
        return 0;
    }

    const hwFiles = hwFileList.children;
    if (hwFiles === null || hwFiles.length === 0) {
        console.log('[callAI] 左侧文件栏列表没有孩子元素');
        return 0; // 同样是白卷
    }

    const fileMap = new Map(); // quote_id => file_name
    // 1. 逐个点击左侧文件，获取quote_id => file_name
    for (const f of hwFiles) {
        // 可能页面先加载的，此时curQuoteId已经有值了
        if (curQuoteId !== null && !fileMap.has(curQuoteId)) {
            fileMap.set(curQuoteId, f.textContent.trim());
            curQuoteId = null;
            continue;
        }
        
        // curQuoteId === null，触发点击事件
        const quoteIdPromise = waitForQuoteId(); // 注册promise 
        f.click();
        const quoteId = await quoteIdPromise;

        if (quoteId !== null) {
            fileMap.set(quoteId, f.textContent.trim());
            console.log(`[callAI] ${quoteId} -> ${f.textContent.trim()}`);
        } else {
            console.error(`[callAI] ${f.textContent} can't find quote_id`);
        }
        curQuoteId = null;
    }
    console.log('[callAI] fileMap:', fileMap);

    // 2. 发送跨域请求，并解码出download_url
    const downloadUrlsMap = await getFilesDownLoadUrls(fileMap);
    console.log('[callAI] getFilesDownLoadUrls successfully!, downloadUrlsMap:', downloadUrlsMap);
    
    // 3. 组装提示词和获取api_key
    const messages = await getMessages(systemPrompt, title, downloadUrlsMap, scoreHistory);
    console.log('[callAI] messages: ', messages);
    let api_key = null;
    if (LLM_api_key === null) { //从localStorage获取
        LLM_api_key = localStorage.getItem(LLMLocalKey);
        if (LLM_api_key == null) {
            console.error('[callAI] You must provide LLM api_key');
            throw new Error('LLM api_key not exists!');
        }
    }
    api_key = LLM_api_key;
    
    // 4. 跨域请求AI，返回打分结果
    const replyScore = await getLLMResp(messages, api_key);
    scoreHistory.push(replyScore); // 更新打分历史
    // 5. 获取分数 score 
    return replyScore;
}

function sleep(ms) {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    })
}

// 应对react组件渲染
async function setInputScore(input, value) {
    input.focus();

    // 绕过 React 的 value tracker，让 React 认为值确实变了
    const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
    ).set;
    setter.call(input, String(value));

    // 触发 React onChange，把新值同步进 state
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));

    input.blur(); // 让 InputNumber 触发表单校验/格式化
}

/*
等待批改的题目渲染 涉及动态渲染的问题
还是得异步等待
*/
function waitQuestionRender(timeout = 5000) {
    return new Promise((resolve) => {
        // 先检查是否已经渲染
        const spans = document.querySelectorAll('span[data-text]');

        if (spans.length > 0) {
            resolve(spans);
            return;
        }

        const observer = new MutationObserver(() => {
            const spans = document.querySelectorAll('span[data-text]');

            if (spans.length > 0) {
                observer.disconnect();
                clearTimeout(timer);
                resolve(spans);
            }
        });

        // 监听整个文档的 DOM 变化
        observer.observe(document.body, {
            childList: true,
            subtree: true
        });

        const timer = setTimeout(() => {
            observer.disconnect();
            resolve(null);
        }, timeout);
    });
}

async function getQuestion() {
    const spans = await waitQuestionRender();

    if (!spans || spans.length === 0) {
        console.error('[getQuestion] 无法获取问题');
        return null;
    }

    const question = Array.from(spans)
        .map(span => span.textContent.trim())
        .filter(text => text.length > 0)
        .join('\n');
        
    console.log('[getQuestion] question:', question);
    return question;
}

async function processReview() {
    // 获取题目
    const question = await getQuestion();
    if (question === null) {
        console.error('[processReview] get question failed!');
        return;
    }
    
    // 组装打分历史
    const scoreHistory = [];
    while (true) {
        // 先获取输入框，如果它是disabled，说明已经批改过，组装打分历史 
        const scoreTextInput = await waitElementRender('input.ant-input-number-input');
        if (scoreTextInput.disabled) {
            scoreHistory.push(scoreTextInput.value);
            // 点击下一位
            const nextStudent = await waitElementRender('button.ant-btn.nextBtn.ant-btn-link')
            nextStudent.click();
            i++;
            continue;
        }
        // 1. 执行逻辑，获取打分 Todo
        const score = await callAI(question, scoreHistory);
        
        // 2. 填入分数到输入框 
        // 2.1 直接对value修改，react组件的state还是没有改变。直接用原生setter赋值
        await setInputScore(scoreTextInput, score);

        // 3. 点击btn提交
        const submitBtn = await waitElementRenderWithCond(".ant-form-item-children button.ant-btn.ant-btn-primary", interval=200, filter_text='提交批阅');
        submitBtn.click();

        // 4. 点击下一位
        // nextStudentBtnCenter 点击提交批阅后弹出来，位于center部分
        // nextStudentBtnBottom 下一位 位于底部 
        const nextStudentBtnCenter = await waitElementRender('.ant-modal-confirm-btns button.ant-btn.ant-btn-primary')
        const nextStudentBtnBottom = await waitElementRender('button.ant-btn.nextBtn.ant-btn-link'); 
        if (nextStudentBtnCenter === null || (nextStudentBtnBottom != null && nextStudentBtnBottom.disabled)) { // 此时已经是最后一份，批改完成 
            break;
        }
        nextStudentBtnCenter.click();
        console.log('[processReview] begin sleep...');
        await sleep(1000);
        console.log('[processReview] end sleep...');
    }
}

if (location.href.includes('task')) {
    (async () => {
        try {
            const tasks = await getTasks();
            console.log("get tasks: ", tasks);

            let latestTaskId = localStorage.getItem(curTaskKey);
            let tasksCount = localStorage.getItem(tasksCountKey);
            let curTaskId;

            if (latestTaskId !== null && tasksCount !== null) {
                if (latestTaskId === tasksCount) { // 任务全部完成
                    return;
                }
                curTaskId = latestTaskId;
            }

            // 两者要么同时为null，要么同时不为null
            if (latestTaskId === null) {
                localStorage.setItem(tasksCountKey, tasks.length.toString());
                localStorage.setItem(curTaskKey, '0');
                localStorage.setItem(taskBoardHref, location.href);
                curTaskId = 0;
            }

            // 继续进入作业页面
            tasks.at(curTaskId)?.click();
            const gotoBtn = await waitElementRenderWithCond("button.ant-btn.ant-btn-primary");
            console.log("auto go to next url...");
            console.log("gotoBtn: ", gotoBtn);
            gotoBtn.click();
        } catch (err) {
            console.error(`process error: ${err}`);
        }
    })();
} else if (location.href.includes('resource')) {
    (async () => {
        // 劫持 xhr ====> 存储quote_id
        (function hookXMLHttpRequest() {
            const originalOpen = XMLHttpRequest.prototype.open;

            XMLHttpRequest.prototype.open = function (method, url, ...args) {
                if (typeof url === 'string' && url.includes('/resource/queryStatus')) {
                    const parsedUrl = new URL(url, location.href);
                    curQuoteId = parsedUrl.searchParams.get('quote_id');
                    console.log('[XHR Hook] quote_id:', curQuoteId);

                    if (resolveQuoteId && curQuoteId) {
                        resolveQuoteId(curQuoteId);
                    }
                }
                return originalOpen.call(this, method, url, ...args);
            };
        })();

        // 1. enter 批阅 button, click
        await getReviewBtnAndClick();

        // 2. check 待批阅数是否为0 ===> 成功，直接将localStorage中的计数+1
        const notReviewLabel = await waitElementRender(".header_center span.red-num");
        if (notReviewLabel.textContent === '0') { // 本次批阅已经完成
            updateCurTaskId(); // 更新localStorage
            console.log(`task: ${curTaskId}, 已经全部完成批改`);

            // 然后跳转到初始任务界面
            const backHref = localStorage.getItem(taskBoardHref);
        } else {
            console.log(`本次没有完成批改, 开始自动化批改作业`)
            // 获取 去批阅 按钮
            const goCheckBtn = await waitElementRender('a.xy-blue.xy_go_check');
            goCheckBtn.click();

            // 批改任务处理
            await processReview();
        }
        // 回到初始任务页面
        location.href = backHref;
    }) ();
} else {
    console.log('location href not match our script!')
}