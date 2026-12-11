const o = {
    a: 1,
    b: 2,
    __proto__: { // 原型链
        c: 3,
        d: 4
    }
};

console.log(o.a);
console.log(o.b);
console.log(o.c); // 没有的话会顺着原型链向上找
console.log(o.d);
