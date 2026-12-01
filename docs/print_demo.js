"use strict";
/* Prints the data behind docs/demo.png as JSON; see make_demo.js. */
console.log(JSON.stringify(require("./make_demo.js").demoData(), null, 1));
