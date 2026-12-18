
## Input

```javascript
// A labeled break inside a switch must exit the loop, not just the switch
function Component({items}) {
  const log = [];
  loop: for (const item of items) {
    switch (item) {
      case 'stop':
        break loop;
      case 'skip':
        continue;
      case 'twice':
        log.push(item);
        break;
      default:
        log.push(item);
    }
    log.push('|');
  }
  return log;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: []}],
  sequentialRenders: [
    {items: ['a', 'skip', 'twice', 'stop', 'b']},
    {items: ['a', 'b']},
    {items: ['stop', 'a']},
    {items: ['a', 'skip', 'twice', 'stop', 'b']},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // A labeled break inside a switch must exit the loop, not just the switch
function Component(t0) {
  const $ = _c(2);
  const { items } = t0;
  let log;
  if ($[0] !== items) {
    log = [];
    bb0: for (const item of items) {
      bb1: switch (item) {
        case "stop": {
          break bb0;
        }
        case "skip": {
          continue;
        }
        case "twice": {
          log.push(item);
          break bb1;
        }
        default: {
          log.push(item);
        }
      }
      log.push("|");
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
    { items: ["a", "skip", "twice", "stop", "b"] },
    { items: ["a", "b"] },
    { items: ["stop", "a"] },
    { items: ["a", "skip", "twice", "stop", "b"] },
  ],
};

```
      
### Eval output
(kind: ok) ["a","|","twice","|"]
["a","|","b","|"]
[]
["a","|","twice","|"]