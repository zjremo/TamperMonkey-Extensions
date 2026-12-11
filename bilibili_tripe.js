// ==UserScript==
// @name         bilibili三连按钮demo
// @namespace    https://bbs.tampermonkey.net.cn/
// @version      0.1
// @description  给bilibili增加一个真三连按钮
// @author       Wyz
// @match        https://www.bilibili.com/video/*
// @grant        none
// @run-at       document-end
// ==/UserScript==

let triple = document.createElement("button");
triple.innerText = "三连";
triple.className = `triple_btn`
triple.style.background = "#757575";//颜色弄得差不多吧
triple.style.color = "#fff";
triple.onclick = function () {
    //三连代码 因为此时b站它设置了允许跨域请求，所以这里直接采取原始的ajax请求即可
    let httpRequest = new XMLHttpRequest();
    httpRequest.open('POST', 'https://api.bilibili.com/x/web-interface/archive/like/triple');
    httpRequest.setRequestHeader("Content-type", "application/x-www-form-urlencoded");
    httpRequest.withCredentials = true;//设置跨域发送
    let aid = window.__INITIAL_STATE__.aid; // 从全局变量中获取指定信息
    let sKey = "bili_jct";
    let csrf = decodeURIComponent(document.cookie.replace(new RegExp("(?:(?:^|.*;)\\s*" + encodeURIComponent(sKey).replace(/[-.+*]/g, "\\$&") + "\\s*\\=\\s*([^;]*).*$)|^.*$"), "$1")) || null;
    httpRequest.send('aid=' + aid + '&csrf=' + csrf);
    httpRequest.onreadystatechange = function () {
        if (httpRequest.readyState == 4 && httpRequest.status == 200) {
            var json = JSON.parse(httpRequest.responseText);
            console.log(json);
            if (json.code == 0) {
                alert("三连成功!刷新页面可见");
            } else {
                alert("三连失败/(ㄒoㄒ)/~~");
            }
        }
    };
};
let ops = document.querySelector('#arc_toolbar_report .video-toolbar-left');
// 监听成功后，触发下面的事件插入三连按钮
let observer = new MutationObserver(function (mutations) {
    let share = document.querySelector('.video-share-wrap');
    if (share.parentElement.querySelector('.triple_btn') == null) {
        share.parentElement.insertBefore(triple, share);
    }
});
// 监听ops是否被渲染出来
observer.observe(ops, { childList: true, subtree: true });