// ==UserScript==
// @name         标签屏蔽
// @namespace    http://tampermonkey.net/
// @version      2026-12-09 v1
// @description  屏蔽bing部分标签 主要体现下抹除功能，下面的不一定是广告
// @author       jrz
// @match        https://www.bing.com/*
// @icon         https://www.google.com/logos/doodles/2026/seasonal-holidays-2026-b-6753651837111391.2-la22242a.gif

// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    setInterval(() => {
        const ads = document.querySelectorAll("li .b_ans");
        ads.forEach(ad => ad.style.display = 'none')
        console.log('delelete all ads in this site successfully!')
    }, 2000);
})();