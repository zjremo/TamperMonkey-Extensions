// ==UserScript==
// @name         google search engine
// @namespace    http://tampermonkey.net/
// @version      2026-12-09 v1
// @description  google search engine to replace bing
// @author       jrz
// @match        https://www.bing.com
// @icon         https://www.google.com/logos/doodles/2026/seasonal-holidays-2026-b-6753651837111391.2-la22242a.gif
// @grant        none
// ==/UserScript==

(function() {
    'use strict';
    // define style
    const style = document.createElement('style');
    style.textContent = `
        .search-btn {
            position: absolute;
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

        .search-btn:hover {
            background-color: #e8f0fe;
            border-color: #d2e3fc;
            box-shadow: 0 1px 3px rgba(60, 64, 67, 0.3);
        }
    `;
    document.head.appendChild(style);

    const googleUrl = 'https://www.google.com/search';

    // 获取当前搜索框
    const curf = document.getElementById('sb_form');

    // 创建 Google 搜索按钮
    const googleBtn = document.createElement('button');
    googleBtn.textContent = 'google search';
    googleBtn.className = 'search-btn';
    googleBtn.type = 'button';

    // 设置按钮位置
    googleBtn.style.position = 'absolute';
    googleBtn.style.top = 'calc(100% + 12px)';
    googleBtn.style.right = '10px';
    googleBtn.style.zIndex = '9999';

    // 添加到 form 内部
    curf.appendChild(googleBtn);

    // 处理搜索事件
    googleBtn.addEventListener('click', () => {
        const inputText = document.querySelector("#sb_form_q").value.trim();

        if (inputText) {
            const params = new URLSearchParams({
                q: inputText
            });

            window.open(`${googleUrl}?${params.toString()}`, '_blank');
        }
    });
})();
