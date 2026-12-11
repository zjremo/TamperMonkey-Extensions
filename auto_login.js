// ==UserScript==
// @name         论坛自动登录
// @namespace    http://tampermonkey.net/
// @version      2026-12-11 v1
// @description  论坛自动登录实现
// @author       jrz
// @match        https://www.52pojie.cn/
// @grant        none
// ==/UserScript==

(function() {
    'use strict';
    
    const acount = document.getElementById("ls_username");
    const password = document.getElementById("ls_password");
    const autologin = document.getElementById("ls_cookietime");

    if (!acount || !password || !autologin) {
        console.log("check exists elements failed, exit...!");
        return;
    }
    console.log("check exists successfully!");

    console.log("begin auto fill message...");
    acount.value = "zjremo";
    password.value = "123456";
    autologin.checked = true;
    console.log("auto fill message successfully...");

    const loginBtn = document.querySelector(".fastlg_l .pn.vm");
    if (!loginBtn) {
        console.log("lost loginBtn...");
        return;
    }
    loginBtn.click()
})();