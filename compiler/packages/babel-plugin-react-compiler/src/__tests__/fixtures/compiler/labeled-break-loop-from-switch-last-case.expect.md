
## Input

```javascript
// Every case leaves the loop, so the switch has no reachable fallthrough.
// The labeled break in the last case must still exit the loop.
function Component({items}) {
  const log = [];
  loop: for (const item of items) {
    switch (item) {
      case 'skip':
        log.push('skipped');
        continue loop;
      default:
        log.push(item);
        break loop;
    }
  }
  return log;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: []}],
  sequentialRenders: [
    {items: ['skip', 'a', 'b']},
    {items: ['a', 'b']},
    {items: ['skip', 'skip']},
    {items: ['skip', 'a', 'b']},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // Every case leaves the loop, so the switch has no reachable fallthrough.
// The labeled break in the last case must still exit the loop.
function Component(t0) {
  const $ = _c(2);
  const { items } = t0;
  let log;
  if ($[0] !== items) {
    log = [];
    bb0: for (const item of items) {
      switch (item) {
        case "skip": {
          log.push("skipped");
          continue;
        }
        default: {
          log.push(item);
          break bb0;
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
    { items: ["skip", "a", "b"] },
    { items: ["a", "b"] },
    { items: ["skip", "skip"] },
    { items: ["skip", "a", "b"] },
  ],
};

```
      
### Eval output
(kind: ok) ["skipped","a"]
["a"]
["skipped","skipped"]
["skipped","a"]