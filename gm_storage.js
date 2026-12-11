// ==UserScript==
// @name         测试GM_setValue与GM_getValue
// @namespace    http://tampermonkey.net/
// @version      0.1
// @description  测试GM_setValue与GM_getValue
// @author       jrz
// @match        https://bbs.tampermonkey.net.cn/
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_getValue 
// @grant        GM_addValueChangeListener
// ==/UserScript==

let num = 0;

setInterval(() => {
    num++;
    if (num % 2 == 0) {
        GM_setValue("test", num);
        console.log("set test: ", GM_getValue("test"))
    } else {
        GM_deleteValue("test")
    }
}, 5000);

// 可以监听GM存储库中的键值变更
GM_addValueChangeListener("test", function(name, old_value, new_value, remote) {
    console.log("监听到更改", name, old_value, new_value, remote);
});