
## Input

```javascript
function Component({a, b}) {
  let x = a;
  const items = [x, (x = b)];
  return <div>{items.join(', ')}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{a: 1, b: 2}],
  sequentialRenders: [
    {a: 1, b: 2},
    {a: 3, b: 2},
    {a: 3, b: 4},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(t0) {
  const $ = _c(5);
  const { a, b } = t0;
  let x = a;
  const t1 = x;
  const t2 = (x = b);
  let t3;
  if ($[0] !== t1 || $[1] !== t2) {
    t3 = [t1, t2];
    $[0] = t1;
    $[1] = t2;
    $[2] = t3;
  } else {
    t3 = $[2];
  }
  const items = t3;
  const t4 = items.join(", ");
  let t5;
  if ($[3] !== t4) {
    t5 = <div>{t4}</div>;
    $[3] = t4;
    $[4] = t5;
  } else {
    t5 = $[4];
  }
  return t5;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ a: 1, b: 2 }],
  sequentialRenders: [
    { a: 1, b: 2 },
    { a: 3, b: 2 },
    { a: 3, b: 4 },
  ],
};

```
      
### Eval output
(kind: ok) <div>1, 2</div>
<div>3, 2</div>
<div>3, 4</div>