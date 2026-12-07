
## Input

```javascript
// Unlabeled breaks inside a switch only exit the switch, and an unlabeled
// break of a loop nested in a case only exits that inner loop
function Component({items}) {
  const log = [];
  for (const item of items) {
    switch (item) {
      case 'stop':
        break;
      case 'chars':
        for (const ch of item) {
          if (ch === 'a') {
            break;
          }
          log.push(ch);
        }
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
    {items: ['a', 'stop', 'chars', 'b']},
    {items: ['stop']},
    {items: ['a', 'stop', 'chars', 'b']},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // Unlabeled breaks inside a switch only exit the switch, and an unlabeled
// break of a loop nested in a case only exits that inner loop
function Component(t0) {
  const $ = _c(2);
  const { items } = t0;
  let log;
  if ($[0] !== items) {
    log = [];
    for (const item of items) {
      bb0: switch (item) {
        case "stop": {
          break bb0;
        }
        case "chars": {
          for (const ch of item) {
            if (ch === "a") {
              break;
            }

            log.push(ch);
          }

          break bb0;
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
    { items: ["a", "stop", "chars", "b"] },
    { items: ["stop"] },
    { items: ["a", "stop", "chars", "b"] },
  ],
};

```
      
### Eval output
(kind: ok) ["a","|","|","c","h","|","b","|"]
["|"]
["a","|","|","c","h","|","b","|"]