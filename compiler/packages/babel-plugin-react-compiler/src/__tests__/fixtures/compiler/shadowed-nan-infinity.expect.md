
## Input

```javascript
function Component({NaN, Infinity, x}) {
  const a = 0 / 0;
  const b = 1 / 0;
  const c = -1 / 0;
  const d = x / b;
  const e = x * c;
  return [
    Number.isNaN(a),
    b === Number.POSITIVE_INFINITY,
    c === Number.NEGATIVE_INFINITY,
    d,
    e,
    NaN,
    Infinity,
  ];
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{NaN: 123, Infinity: 456, x: 2}],
  sequentialRenders: [
    {NaN: 123, Infinity: 456, x: 2},
    {NaN: 789, Infinity: 101, x: -3},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(t0) {
  const $ = _c(6);
  const { NaN, Infinity, x } = t0;

  const d = x / (1 / 0);
  const e = x * (-1 / 0);
  let t1;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    t1 = Number.isNaN(0 / 0);
    $[0] = t1;
  } else {
    t1 = $[0];
  }
  let t2;
  if ($[1] !== Infinity || $[2] !== NaN || $[3] !== d || $[4] !== e) {
    t2 = [
      t1,
      1 / 0 === Number.POSITIVE_INFINITY,
      -1 / 0 === Number.NEGATIVE_INFINITY,
      d,
      e,
      NaN,
      Infinity,
    ];
    $[1] = Infinity;
    $[2] = NaN;
    $[3] = d;
    $[4] = e;
    $[5] = t2;
  } else {
    t2 = $[5];
  }
  return t2;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ NaN: 123, Infinity: 456, x: 2 }],
  sequentialRenders: [
    { NaN: 123, Infinity: 456, x: 2 },
    { NaN: 789, Infinity: 101, x: -3 },
  ],
};

```
      
### Eval output
(kind: ok) [true,true,true,0,null,123,456]
[true,true,true,0,null,789,101]