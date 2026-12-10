// ==UserScript==
// @name         AI rewrite textInput
// @namespace    http://tampermonkey.net/
// @version      2026-12-10
// @description  ai rewrite engine
// @author       jrz
// @match        https://www.bing.com
// @icon         https://www.google.com/logos/doodles/2026/seasonal-holidays-2026-b-6753651837111391.2-la22242a.gif
// @grant        GM.xmlHttpRequest
// @connect      api.moonshot.cn
// ==/UserScript==

const baseUrl = "https://api.moonshot.cn/v1/chat/completions";
const api_key = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";
const system_prompt = "你是一个专业的搜索指示词重写助手，你的任务是根据用户的输入问题来重写优化为适合搜索引擎的语言。务必保证精简语义明确，最终就输出一句话给我，去除任何的MarkDown等相关的输出符号。"

async function aiRewrite(text) {
    try {
        const res = await GM.xmlHttpRequest({
            method: "POST",
            url: baseUrl,
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${api_key}`,
            },
            data: JSON.stringify({
                model: "kimi-k3",
                messages: [
                    { role: "system", content: system_prompt },
                    { role: "user", content: text }
                ]
            })
        });

        if (res.status < 200 || res.status >= 300) {
            throw new Error(`HTTP Error: ${res.status}`);
        }

        const data = JSON.parse(res.responseText);
        return data.choices[0].message.content;
    } catch (error) {
        console.error("AI Rewrite Failed:", error);
        throw error;
    }
}


(function() {
    'use strict';
    // define style
    const style = document.createElement('style');
    style.textContent = `
        .rewrite-btn {
            position: relative;
            top: calc(100% + 16px);
            right: 10px;
            z-index: 9999;

            padding: 10px 22px;
            background-color: #f8faff;
            color: #1a73e8;
            border: 1px solid #dadce0;
            border-radius: 24px;

            font-size: 14px;
            font-weight: 500;
            font-family: Arial, sans-serif;

            cursor: pointer;
            transition: all 0.2s ease;
        }

        .rewrite-btn:hover {
            background-color: #e8f0fe;
            border-color: #d2e3fc;
            box-shadow: 0 1px 3px rgba(60, 64, 67, 0.3);
        }
    `;
    document.head.appendChild(style);

    // 创建 ai rewrite 按钮
    const rewriteBtn = document.createElement('button');
    rewriteBtn.textContent = 'rewrite for ai';
    rewriteBtn.className = 'rewrite-btn';
    rewriteBtn.type = 'button';

    // 获取当前搜索框
    const curf = document.getElementById('sb_form');
    if (!curf) {
        console.error("Search form not found!");
        return;
    }
    curf.appendChild(rewriteBtn);

    rewriteBtn.addEventListener('click', async () => {
        const el = document.querySelector("#sb_form_q");
        const inputText = el?.value?.trim();

        if (!inputText) return;

        try {
            rewriteBtn.disabled = true;
            rewriteBtn.textContent = "rewriting...";

            console.log("Begin rewriting:", inputText);

            const result = await aiRewrite(inputText);

            console.log("Rewrite result:", result);

            el.value = result;
            el.dispatchEvent(new Event('input', { bubbles: true }));

        } catch (error) {
            console.error("Rewrite failed:", error);
        } finally {
            rewriteBtn.disabled = false;
            rewriteBtn.textContent = "rewrite for ai";
        }
    });
})();
