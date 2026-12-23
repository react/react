
## Input

```javascript
function Component({undefined, cond, value}) {
  const items = [];
  if (cond === 'early') {
    items.push(value);
    return;
  }
  if (cond === 'shadowed') {
    return undefined;
  }
  items.push(value);
  return [items, undefined];
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{undefined: 'shadowed', cond: 'early', value: 1}],
  sequentialRenders: [
    {undefined: 'shadowed', cond: 'early', value: 1},
    {undefined: 'shadowed', cond: 'shadowed', value: 1},
    {undefined: 'shadowed', cond: 'both', value: 2},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(t0) {
  const $ = _c(8);
  const { undefined, cond, value } = t0;
  let items;
  let t1;
  if ($[0] !== cond || $[1] !== undefined || $[2] !== value) {
    t1 = Symbol.for("react.early_return_sentinel");
    bb0: {
      items = [];
      if (cond === "early") {
        items.push(value);
        t1 = void 0;
        break bb0;
      }

      if (cond === "shadowed") {
        t1 = undefined;
        break bb0;
      }

      items.push(value);
    }
    $[0] = cond;
    $[1] = undefined;
    $[2] = value;
    $[3] = items;
    $[4] = t1;
  } else {
    items = $[3];
    t1 = $[4];
  }
  if (t1 !== Symbol.for("react.early_return_sentinel")) {
    return t1;
  }
  let t2;
  if ($[5] !== items || $[6] !== undefined) {
    t2 = [items, undefined];
    $[5] = items;
    $[6] = undefined;
    $[7] = t2;
  } else {
    t2 = $[7];
  }
  return t2;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ undefined: "shadowed", cond: "early", value: 1 }],
  sequentialRenders: [
    { undefined: "shadowed", cond: "early", value: 1 },
    { undefined: "shadowed", cond: "shadowed", value: 1 },
    { undefined: "shadowed", cond: "both", value: 2 },
  ],
};

```
      
### Eval output
(kind: ok) 
"shadowed"
[[2],"shadowed"]