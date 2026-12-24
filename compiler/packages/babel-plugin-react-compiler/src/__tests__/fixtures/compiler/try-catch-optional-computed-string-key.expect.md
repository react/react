
## Input

```javascript
function Component({result}) {
  try {
    const reason = result?.['reason'];
    return <span>{reason ?? 'none'}</span>;
  } catch {
    return <span>error</span>;
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{result: {reason: 'ok'}}],
  sequentialRenders: [
    {result: {reason: 'ok'}},
    {result: {reason: 'failed'}},
    {result: {}},
    {result: null},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(t0) {
  const $ = _c(3);
  const { result } = t0;
  try {
    const reason = result?.reason;
    const t1 = reason ?? "none";
    let t2;
    if ($[0] !== t1) {
      t2 = <span>{t1}</span>;
      $[0] = t1;
      $[1] = t2;
    } else {
      t2 = $[1];
    }
    return t2;
  } catch {
    let t1;
    if ($[2] === Symbol.for("react.memo_cache_sentinel")) {
      t1 = <span>error</span>;
      $[2] = t1;
    } else {
      t1 = $[2];
    }
    return t1;
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ result: { reason: "ok" } }],
  sequentialRenders: [
    { result: { reason: "ok" } },
    { result: { reason: "failed" } },
    { result: {} },
    { result: null },
  ],
};

```
      
### Eval output
(kind: ok) <span>ok</span>
<span>failed</span>
<span>none</span>
<span>none</span>