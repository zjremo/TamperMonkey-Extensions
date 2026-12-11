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

console.log("====================");

const parent = {
    value: 2, 
    method() {
        return this.value + 1;
    },
};

console.log(parent.method());

const child = {
    __proto__: parent,
};
console.log(child.method());

child.value = 4;
console.log(child.method());

console.log("====================");
const person = {
    name: "Tom",
    sayHello: function() {
        console.log(this.name);
    }
};
person.sayHello();

const original = person.sayHello;
person.sayHello = function() {
    console.log("Hook 触发");
    original.apply(this, arguments);
};
person.sayHello();