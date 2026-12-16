// ==UserScript==
// @name         小雅作业自动批改
// @namespace    https://bbs.tampermonkey.net.cn/
// @version      4.0
// @description  自动化批改作业
// @author       jrz
// @match        https://nankai.ai-augmented.com/app/jx-web/mycourse/**/task
// @match        https://nankai.ai-augmented.com/app/jx-web/mycourse/**/resource/**
// @grant        GM.xmlHttpRequest
// @connect      api.deepseek.com
// @connect      oss.ai-augmented.com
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
const filesApiUrl = 'https://api.deepseek.com/files';
const fileUploadExpireSeconds = 3600; // 上传文件 1 小时后自动过期
const systemPrompt = `你是严谨、客观的Java作业批改助手。
任务：只根据【作业题目】和本次上传的学生作业文件内容评分。必须实际阅读所有文件（包括图片中的文字与代码），不要只根据文件名推断；不得参考其他学生的分数，不得预设班级平均分。

评分维度（总分100，total必须等于四项之和）：
- requirement 作业要求完成度（0-40）：逐条核对题目要求，未实现或不符合要求的内容按项扣分；
- correctness 正确性与可运行性（0-30）：逻辑正确、可编译/运行、输出符合要求；存在逻辑错误或运行报错按严重程度扣分；
- edge_cases 边界与异常处理（0-20）：输入边界、异常处理、空数据/异常数据的健壮性；
- code_quality 代码规范（0-10）：命名、结构、可读性、注释等。

给分档位（严格按质量落档，不要默认给90分以上）：
- 90-100：所有要求完整实现且无功能错误，同时边界/异常处理完善、代码规范，或有额外拓展；上述条件缺一项都不得进入该档；
- 80-89：主体功能完整可运行，但仅有基础实现、边界/异常处理不完善或存在少量非致命问题；
- 70-79：核心功能基本可用，但存在明显缺项、逻辑错误或运行风险；
- 60-69：只完成部分要求，需要较多修改才能运行或达标；
- 0-59：基本未实现、无法运行或文件与题目无关。
不同质量的作业要体现分差；若作业质量确实相近，可以给相近分数。每个维度都必须给出真实依据，不能习惯性给高分。

输出约束：
只输出一个 JSON 对象，不要 Markdown 代码块，不要任何额外文字。格式如下：
{"total": 整数, "dimension": {"requirement": 0-40, "correctness": 0-30, "edge_cases": 0-20, "code_quality": 0-10}, "deductions": [{"reason": "具体问题", "points": -5}], "summary": "一句话评分依据"}
total 必须等于 dimension 四项之和，且为 0-100 的整数；deductions 只列主要扣分点。`;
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
根据文件名判断 Files API 的 purpose：
- 图片、纯文本/源码、表格、电子书：user_data
- PDF、Word、PowerPoint：rich_layout_recognition（保留文字和图片）
- 压缩包等二进制格式无法直接交给 Files API：返回 null 并跳过
*/
function getUploadPurpose(filename) {
    const extMatch = /\.([^.]+)$/.exec(String(filename || '').trim());
    const ext = extMatch ? extMatch[1].toLowerCase() : '';
    if (!ext) {
        return null;
    }
    if (['rar', 'zip', '7z', 'tar', 'gz', 'bz2', 'xz', 'exe', 'dll', 'so', 'dylib', 'class', 'jar', 'bin', 'iso'].includes(ext)) {
        return null;
    }
    if (['pdf', 'doc', 'docx', 'ppt', 'pptx'].includes(ext)) {
        return 'rich_layout_recognition';
    }
    return 'user_data';
}

function downloadOssFileBuffer(url) {
    return GM.xmlHttpRequest({
        method: 'GET',
        url: url,
        responseType: 'arraybuffer',
        timeout: 120000
    }).then((res) => {
        if (res.status < 200 || res.status >= 300) {
            throw new Error(`下载文件失败 HTTP ${res.status}: ${url}`);
        }
        if (!res.response || typeof res.response.byteLength !== 'number') {
            throw new Error(`下载文件失败，响应不是二进制数据: ${url}`);
        }
        return res.response;
    });
}

function uploadFileToDeepSeek(file, apiKey) {
    const purpose = getUploadPurpose(file.filename);
    if (!purpose) {
        return Promise.reject(new Error(`不支持通过 Files API 上传的文件类型: ${file.filename}`));
    }

    return downloadOssFileBuffer(file.downloadUrl).then((fileBuffer) => {
        const formData = new FormData();
        // 文档上传时，purpose 必须放在 file 字段之前
        formData.append('purpose', purpose);
        formData.append('expires_after[anchor]', 'created_at');
        formData.append('expires_after[seconds]', String(fileUploadExpireSeconds));
        formData.append('file', new Blob([fileBuffer]), file.filename);

        return GM.xmlHttpRequest({
            method: 'POST',
            url: filesApiUrl,
            headers: {
                'Authorization': `Bearer ${apiKey}`
            },
            data: formData,
            timeout: 300000
        });
    }).then((res) => {
        if (res.status < 200 || res.status >= 300) {
            const detail = String(res.responseText || '').slice(0, 500);
            throw new Error(`上传文件失败 HTTP ${res.status} (${file.filename}): ${detail}`);
        }
        let data;
        try {
            data = JSON.parse(res.responseText);
        } catch (err) {
            throw new Error(`上传文件响应无法解析 (${file.filename}): ${res.responseText}`);
        }
        if (!data || !data.id) {
            throw new Error(`上传文件失败，响应中没有 file_id (${file.filename}): ${res.responseText}`);
        }
        return {
            filename: file.filename,
            fileId: data.id,
            purpose: purpose
        };
    });
}

async function uploadHomeworkFiles(downloadUrlsMap, apiKey) {
    if (!downloadUrlsMap || downloadUrlsMap.size === 0) {
        console.warn('[uploadHomeworkFiles] 没有可上传的文件');
        return [];
    }

    const uploadedFiles = [];
    for (const file of downloadUrlsMap.values()) {
        const purpose = getUploadPurpose(file.filename);
        if (!purpose) {
            console.warn(`[uploadHomeworkFiles] 跳过无法通过 Files API 处理的文件: ${file.filename}`);
            continue;
        }
        try {
            const uploaded = await uploadFileToDeepSeek(file, apiKey);
            uploadedFiles.push(uploaded);
            console.log(`[uploadHomeworkFiles] ${uploaded.filename} -> ${uploaded.fileId} (${purpose})`);
        } catch (err) {
            // 单个文件上传失败不终止整个流程，但会在控制台报错
            console.error(`[uploadHomeworkFiles] 上传 ${file.filename} 失败:`, err);
        }
    }
    return uploadedFiles;
}

/*
拼接传给ai的messages

args:
1. systemPrompt string 系统提示词; 
2. title string 题目;
3. uploadedFiles Array<{filename, fileId, purpose}> 已上传到 Files API 的文件;
4. scoreHistory Array<number> 过往打分记录历史
*/
async function getMessages(systemPrompt, title, uploadedFiles, scoreHistory) {
    // scoreHistory 参数保留兼容，但不再传给模型，避免历史分数造成锚定
    const fileList = uploadedFiles.map(file => ({
        filename: file.filename,
        file_id: file.fileId,
        purpose: file.purpose
    }));

    const userContext = `
作业题目：
${title}

学生的作业文件（已上传到 DeepSeek Files API，并通过下方的 file 内容块引用）：
${JSON.stringify(fileList, null, 2)}
`;
    // 文件内容通过 file 内容块引用 file_id
    const userContent = [{type: 'text', text: userContext}];
    for (const file of uploadedFiles) {
        userContent.push({type: 'file', file_id: file.fileId});
    }
    return [
        {role: 'system', content: systemPrompt},
        {role: 'user', content: userContent},
    ];
}

/*
请求LLM回复
*/
function clampScore(score) {
    const n = Number(score);
    if (!Number.isFinite(n)) return null;
    return Math.max(0, Math.min(100, Math.round(n)));
}

// 从模型响应中解析分数：优先读取 JSON 的 dimension 求和，其次 total/score，最后回退到最后一个 0-100 数字
function extractScoreFromContent(content) {
    const raw = String(content ?? '').trim();
    if (!raw) throw new Error('AI 未返回评分内容');

    const candidates = [raw];
    const codeBlock = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (codeBlock) candidates.push(codeBlock[1].trim());

    // 提取响应中的 JSON 对象（从后往前尝试，兼容模型在 JSON 前附带思考文字）
    const objects = [];
    for (let i = 0; i < raw.length; i++) {
        if (raw[i] !== '{') continue;
        let depth = 0, inString = false, escaped = false;
        for (let j = i; j < raw.length; j++) {
            const ch = raw[j];
            if (inString) {
                if (escaped) escaped = false;
                else if (ch === '\\') escaped = true;
                else if (ch === '"') inString = false;
                continue;
            }
            if (ch === '"') inString = true;
            else if (ch === '{') depth++;
            else if (ch === '}') {
                depth--;
                if (depth === 0) {
                    objects.push(raw.slice(i, j + 1));
                    break;
                }
            }
        }
    }
    candidates.push(...objects.reverse());

    for (const text of candidates) {
        let obj;
        try { obj = JSON.parse(text); } catch { continue; }
        if (!obj || typeof obj !== 'object') continue;

        const dim = obj.dimension || obj.dimensions;
        if (dim && typeof dim === 'object') {
            const values = Object.values(dim).map(Number).filter(Number.isFinite);
            if (values.length >= 2) {
                const sum = clampScore(values.reduce((a, b) => a + b, 0));
                if (sum !== null) return sum;
            }
        }

        const total = obj.total ?? obj.score ?? obj.final_score ?? obj.finalScore;
        if (total !== undefined && total !== null) {
            const n = clampScore(total);
            if (n !== null) return n;
        }
    }

    const numbers = [...raw.matchAll(/(?<![\d.])(\d{1,3}(?:\.\d+)?)(?![\d.])/g)]
        .map(m => Number(m[1]))
        .filter(n => n >= 0 && n <= 100);
    if (numbers.length > 0) return clampScore(numbers[numbers.length - 1]);
    throw new Error(`无法从 AI 响应中解析分数: ${raw.slice(0, 300)}`);
}

/*
请求LLM回复，返回 0-100 的整数分数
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
                temperature: 0.2,
                stream: false
            })
        });

        if (res.status < 200 || res.status >= 300) {
            throw new Error(`HTTP status error, status: ${res.status}, body: ${String(res.responseText || '').slice(0, 500)}`);
        }

        const data = JSON.parse(res.responseText);
        const content = data.choices[0].message.content;
        const score = extractScoreFromContent(content);
        console.log('[getLLMResp] content:', content);
        console.log('[getLLMResp] parsed score:', score);
        return score;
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
3. 下载 OSS 文件并上传到 DeepSeek Files API（POST /files），获取 file_id;
4. System_prompt + file 内容块 + user_prompt 发送给ai，然后获取分数响应;
*/
async function callAI(title, scoreHistory) {
    // 获取左侧所有文件元素
    const hwFileList = await waitElementRender('.attach_subject_file_list');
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
        const fileName = (f.getAttribute('title') || f.textContent || '').trim();
        // 可能页面先加载的，此时curQuoteId已经有值了
        if (curQuoteId !== null && !fileMap.has(curQuoteId)) {
            fileMap.set(curQuoteId, fileName);
            curQuoteId = null;
            continue;
        }

        // curQuoteId === null，触发点击事件
        const quoteIdPromise = waitForQuoteId(); // 注册promise
        f.click();
        const quoteId = await quoteIdPromise;

        if (quoteId !== null) {
            fileMap.set(quoteId, fileName);
            console.log(`[callAI] ${quoteId} -> ${fileName}`);
        } else {
            console.error(`[callAI] ${fileName} can't find quote_id`);
        }
        curQuoteId = null;
    }
    console.log('[callAI] fileMap:', fileMap);

    // 2. 获取 api_key（后续上传文件和调用模型都需要）
    if (LLM_api_key === null) { //从localStorage获取
        LLM_api_key = localStorage.getItem(LLMLocalKey);
        if (LLM_api_key == null) {
            console.error('[callAI] You must provide LLM api_key');
            throw new Error('LLM api_key not exists!');
        }
    }
    const api_key = LLM_api_key;

    // 3. 发送跨域请求，并解码出download_url
    const downloadUrlsMap = await getFilesDownLoadUrls(fileMap);
    console.log('[callAI] getFilesDownLoadUrls successfully!, downloadUrlsMap:', downloadUrlsMap);

    // 4. 下载 OSS 文件并上传到 DeepSeek Files API，获取 file_id
    const uploadedFiles = await uploadHomeworkFiles(downloadUrlsMap, api_key);
    console.log('[callAI] uploadHomeworkFiles successfully!, uploadedFiles:', uploadedFiles);

    // 5. 组装提示词，学生文件通过 file 内容块引用 file_id
    const messages = await getMessages(systemPrompt, title, uploadedFiles, scoreHistory);
    console.log('[callAI] messages: ', messages);

    // 6. 跨域请求AI，返回打分结果
    const replyScore = await getLLMResp(messages, api_key);
    // 不再记录历史分数并传给模型，避免后续打分被历史分数锚定
    // 7. 获取分数 score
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
            ++i;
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

        // 最后返回的任务页面url
        const backHref = localStorage.getItem(taskBoardHref);
        // 2. check 待批阅数是否为0 ===> 成功，直接将localStorage中的计数+1
        const notReviewLabel = await waitElementRender(".header_center span.red-num");
        if (notReviewLabel.textContent === '0') { // 本次批阅已经完成
            updateCurTaskId(); // 更新localStorage
            console.log(`task: ${curTaskId}, 已经全部完成批改`);

        } else {
            console.log(`本次没有完成批改, 开始自动化批改作业`)
            // 获取 去批阅 按钮
            const goCheckBtn = await waitElementRender('a.xy-blue.xy_go_check');
            goCheckBtn.click();
            // 批改任务处理
            await processReview();

            // 本次任务完成，需要update curTaskId
            updateCurTaskId();
        }
        // 回到初始任务页面
        location.href = backHref;
    }) ();
} else {
    console.log('location href not match our script!')
}