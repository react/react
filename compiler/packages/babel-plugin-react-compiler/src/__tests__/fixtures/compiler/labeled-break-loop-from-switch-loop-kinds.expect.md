
## Input

```javascript
// Labeled breaks from a switch out of while, do-while and for loops
function Component({items}) {
  const log = [];

  let i = 0;
  whileLoop: while (i < items.length) {
    const item = items[i++];
    switch (item) {
      case 'stop':
        break whileLoop;
      default:
        log.push('w:' + item);
    }
  }

  let j = 0;
  doLoop: do {
    const item = items[j++];
    switch (item) {
      case 'stop':
        break doLoop;
      default:
        log.push('d:' + item);
    }
  } while (j < items.length);

  forLoop: for (let k = 0; k < items.length; k++) {
    switch (items[k]) {
      case 'stop':
        break forLoop;
      default:
        log.push('f:' + items[k]);
    }
  }

  return log;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: ['x']}],
  sequentialRenders: [
    {items: ['a', 'stop', 'b']},
    {items: ['a', 'b']},
    {items: ['stop', 'a']},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // Labeled breaks from a switch out of while, do-while and for loops
function Component(t0) {
  const $ = _c(2);
  const { items } = t0;
  let log;
  if ($[0] !== items) {
    log = [];

    let i = 0;
    bb0: while (i < items.length) {
      const item = items[i++];
      switch (item) {
        case "stop": {
          break bb0;
        }
        default: {
          log.push("w:" + item);
        }
      }
    }

    let j = 0;
    bb1: do {
      const item_0 = items[j++];
      switch (item_0) {
        case "stop": {
          break bb1;
        }
        default: {
          log.push("d:" + item_0);
        }
      }
    } while (j < items.length);
    bb2: for (let k = 0; k < items.length; k++) {
      switch (items[k]) {
        case "stop": {
          break bb2;
        }
        default: {
          log.push("f:" + items[k]);
        }
      }
    }
    $[0] = items;
    $[1] = log;
  } else {
    log = $[1];
  }

  return log;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ items: ["x"] }],
  sequentialRenders: [
    { items: ["a", "stop", "b"] },
    { items: ["a", "b"] },
    { items: ["stop", "a"] },
  ],
};

```
      
### Eval output
(kind: ok) ["w:a","d:a","f:a"]
["w:a","w:b","d:a","d:b","f:a","f:b"]
[]