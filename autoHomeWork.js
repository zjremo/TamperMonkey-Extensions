// ==UserScript==
// @name         小雅作业自动批改
// @namespace    https://bbs.tampermonkey.net.cn/
// @version      2.4
// @description  自动化批改作业
// @author       jrz
// @match        https://nankai.ai-augmented.com/app/jx-web/mycourse/**/task
// @match        https://nankai.ai-augmented.com/app/jx-web/mycourse/**/resource/**
// @run-at       document-end
// ==/UserScript==

/*
等待tbody出现，内部存放着所有的task 
*/
const curTaskKey = 'auto-homework-cur-taskId';
const tasksCountKey = 'auto-homework-task_count';
const taskBoardHref = 'auto-homework-taskBoardHref';

function waitElementRender(selector, interval = 200) {
    return new Promise((resolve) => {
        const timer = setInterval(() => {
            const e = document.querySelector(selector);
            if (e) {
                clearInterval(timer); // 找到了就直接中断timer 
                resolve(e);
            }
        }, interval);
    });
}

function waitElementRenderWithCond(selector, interval = 200, filter_text = '跳转') {
    return new Promise((resolve) => {
        const timer = setInterval(() => {
            const btn = Array.from(document.querySelectorAll(selector)).find((b) => b.innerText.includes(filter_text)); // 这个selector可能会筛选出很多，需要过滤
            if (btn !== null) {
                clearInterval(timer);
                resolve(btn);
            }
        }, interval);
    });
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
    console.log(`tasks count: ${rows.length}...`);
    
    const tasks = []; // 存放任务标签 
    for (const row of rows) {
        const task = row.querySelector(".xy_clickable");
        if (task !== null) {
            tasks.unshift(task);
        }
    }
    tasks.forEach((value, index) => {
        console.log(`task${index}:`, value);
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

async function callAI() {
    return '95';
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

async function processReview() {
    const reviewCount = 2; // 先设置改2份
    let i = 0;
    while (i < reviewCount) {
        // 1. 执行逻辑，获取打分 Todo
        const score =  await callAI();
        
        // 2. 填入分数到输入框 
        const scoreTextInput = await waitElementRender('input.ant-input-number-input');
        // 2.1 直接对value修改，react组件的state还是没有改变。直接用原生setter赋值
        await setInputScore(scoreTextInput, score);

        // 3. 点击btn提交
        const submitBtn = await waitElementRenderWithCond(".ant-form-item-children button.ant-btn.ant-btn-primary", interval=200, filter_text='提交批阅');
        submitBtn.click();

        // // 4. 点击下一位
        const nextStudentBtn = await waitElementRender('.ant-modal-confirm-btns button.ant-btn.ant-btn-primary')
        nextStudentBtn.click();
        i++;
        console.log('begin sleep...');
        await sleep(1000);
        console.log('end sleep...');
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
        // 1. enter 批阅 button, click
        await getReviewBtnAndClick();

        // 2. check 待批阅数是否为0 ===> 成功，直接将localStorage中的计数+1
        const notReviewLabel = await waitElementRender(".header_center span.red-num");
        if (notReviewLabel.textContent === '0') { // 本次批阅已经完成
            updateCurTaskId(); // 更新localStorage
            console.log(`task: ${curTaskId}, 已经全部完成批改`);

            // 然后跳转到初始任务界面
            const backHref = localStorage.getItem(taskBoardHref);
            location.href = backHref;
        } else {
            console.log(`本次没有完成批改, 开始自动化批改作业`)
            // 获取 去批阅 按钮
            const goCheckBtn = await waitElementRender('a.xy-blue.xy_go_check');
            goCheckBtn.click();

            // 批改任务处理
            await processReview();
            return;
        }
    }) ();
} else {
    console.log('location href not match our script!')
}