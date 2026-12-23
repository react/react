
## Input

```javascript
function unrelated() {
  const undefined = 'local-undef';
  const NaN = 'local-nan';
  const Infinity = 'local-inf';
  return [undefined, NaN, Infinity];
}

function Component({obj, cond}) {
  if (cond) {
    return;
  }
  const a = 0 / 0;
  const b = 1 / 0;
  const c = -1 / 0;
  return [
    Number.isNaN(a),
    b === Number.POSITIVE_INFINITY,
    c === Number.NEGATIVE_INFINITY,
    obj[0 / 0],
    obj[1 / 0],
    obj[-1 / 0],
  ];
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{obj: {NaN: 'n', Infinity: 'i', '-Infinity': 'ni'}, cond: false}],
  sequentialRenders: [
    {obj: {NaN: 'n', Infinity: 'i', '-Infinity': 'ni'}, cond: false},
    {obj: {NaN: 'n', Infinity: 'i', '-Infinity': 'ni'}, cond: true},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function unrelated() {
  const $ = _c(1);
  let t0;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    t0 = ["local-undef", "local-nan", "local-inf"];
    $[0] = t0;
  } else {
    t0 = $[0];
  }
  return t0;
}

function Component(t0) {
  const $ = _c(5);
  const { obj, cond } = t0;
  if (cond) {
    return;
  }
  let t1;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    t1 = Number.isNaN(NaN);
    $[0] = t1;
  } else {
    t1 = $[0];
  }
  let t2;
  if ($[1] !== obj[-Infinity] || $[2] !== obj[Infinity] || $[3] !== obj[NaN]) {
    t2 = [
      t1,
      Infinity === Number.POSITIVE_INFINITY,
      -Infinity === Number.NEGATIVE_INFINITY,
      obj[NaN],
      obj[Infinity],
      obj[-Infinity],
    ];
    $[1] = obj[-Infinity];
    $[2] = obj[Infinity];
    $[3] = obj[NaN];
    $[4] = t2;
  } else {
    t2 = $[4];
  }
  return t2;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [
    { obj: { NaN: "n", Infinity: "i", "-Infinity": "ni" }, cond: false },
  ],
  sequentialRenders: [
    { obj: { NaN: "n", Infinity: "i", "-Infinity": "ni" }, cond: false },
    { obj: { NaN: "n", Infinity: "i", "-Infinity": "ni" }, cond: true },
  ],
};

```
      
### Eval output
(kind: ok) [true,true,true,"n","i","ni"]
