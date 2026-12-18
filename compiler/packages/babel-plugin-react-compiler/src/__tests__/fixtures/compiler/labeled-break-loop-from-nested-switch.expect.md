
## Input

```javascript
// Labeled breaks out of a loop from a nested switch and from an if inside a case
function Component({items}) {
  const log = [];
  loop: for (const item of items) {
    switch (item.length) {
      case 1:
        if (item === 'x') {
          break loop;
        }
        log.push('1:' + item);
        break;
      case 4:
        switch (item) {
          case 'stop':
            break loop;
          default:
            log.push('4:' + item);
        }
        break;
      default:
        log.push(item);
    }
  }
  return log;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: []}],
  sequentialRenders: [
    {items: ['a', 'abcd', 'stop', 'b']},
    {items: ['a', 'x', 'b']},
    {items: ['ab', 'abcd', 'a']},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // Labeled breaks out of a loop from a nested switch and from an if inside a case
function Component(t0) {
  const $ = _c(2);
  const { items } = t0;
  let log;
  if ($[0] !== items) {
    log = [];
    bb0: for (const item of items) {
      bb1: switch (item.length) {
        case 1: {
          if (item === "x") {
            break bb0;
          }

          log.push("1:" + item);
          break bb1;
        }
        case 4: {
          switch (item) {
            case "stop": {
              break bb0;
            }
            default: {
              log.push("4:" + item);
            }
          }
          break bb1;
        }
        default: {
          log.push(item);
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
  params: [{ items: [] }],
  sequentialRenders: [
    { items: ["a", "abcd", "stop", "b"] },
    { items: ["a", "x", "b"] },
    { items: ["ab", "abcd", "a"] },
  ],
};

```
      
### Eval output
(kind: ok) ["1:a","4:abcd"]
["1:a"]
["ab","4:abcd","1:a"]