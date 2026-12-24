
## Input

```javascript
function Component({result}) {
  try {
    const last = result.history?.at(-1);
    return <span>{last ?? 'none'}</span>;
  } catch {
    return <span>error</span>;
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{result: {history: ['a', 'b']}}],
  sequentialRenders: [
    {result: {history: ['a', 'b']}},
    {result: {history: ['x']}},
    {result: {history: null}},
    {result: {history: []}},
    {result: null},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(t0) {
  const $ = _c(5);
  const { result } = t0;
  try {
    let t1;
    if ($[0] !== result) {
      t1 = result.history?.at(-1);
      $[0] = result;
      $[1] = t1;
    } else {
      t1 = $[1];
    }
    const last = t1;
    const t2 = last ?? "none";
    let t3;
    if ($[2] !== t2) {
      t3 = <span>{t2}</span>;
      $[2] = t2;
      $[3] = t3;
    } else {
      t3 = $[3];
    }
    return t3;
  } catch {
    let t1;
    if ($[4] === Symbol.for("react.memo_cache_sentinel")) {
      t1 = <span>error</span>;
      $[4] = t1;
    } else {
      t1 = $[4];
    }
    return t1;
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ result: { history: ["a", "b"] } }],
  sequentialRenders: [
    { result: { history: ["a", "b"] } },
    { result: { history: ["x"] } },
    { result: { history: null } },
    { result: { history: [] } },
    { result: null },
  ],
};

```
      
### Eval output
(kind: ok) <span>b</span>
<span>x</span>
<span>none</span>
<span>none</span>
<span>error</span>