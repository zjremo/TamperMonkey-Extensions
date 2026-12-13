const num = 2;
const p1 = new Promise((resolve, reject) => {
    if (num % 2 === 0) { // 偶数
        resolve([2, 4, 6]);
    } else {
        reject("it's not even numbers");
    }
}).then((value) => {
    console.log(value);
}).catch((err) => {
    console.error(err);
});

const p2 = new Promise((resolve) => {
    console.log("p2 constructor...");
    setTimeout(() => {
        resolve("set timeout ok!!")
    }, 5000);
});

p2.then((value) => {
    throw new Error("hello, world");
}).then((value) => {
    console.log(`${value}_jrz`);
    return `${value}_jrz`;
}, (err) => {console.error(err)}).then((value) => {
    console.log(value); // undefined 前一个then已经处理了error
});

async function func3() {
    const p1 = new Promise((resolve) => {
        setTimeout(() => {
            resolve("123");
        }, 2000);
    });
    let str = await p1;
    console.log(`str: ${str}, sleep 2s over`);

    const p2 = new Promise((resolve) => {
        setTimeout(() => {
            resolve("456");
        }, 3000);
    });
    str = await p2;
    console.log(`str: ${str}, sleep 3s over`);
}

func3();
console.log("test demo");