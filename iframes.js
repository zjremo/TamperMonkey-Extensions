// ==UserScript==
// @name         iframe test
// @noframes
// @match        *://*/*
// @grant        GM_addStyle
// ==/UserScript==

// noframes 限制油猴脚本不在iframe中执行
console.log("当前 URL:", window.location.href);

console.log(
    "是否顶级页面:",
    window.self === window.top
);

GM_addStyle(`
    body {
        background-color: pink !important;
    }
`);