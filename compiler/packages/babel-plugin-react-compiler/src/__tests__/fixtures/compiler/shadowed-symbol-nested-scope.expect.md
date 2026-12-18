
## Input

```javascript
import {useMemo} from 'react';

function Component({value}) {
  const items = useMemo(() => {
    const Symbol = [value];
    return Symbol;
  }, [value]);
  return (
    <div>
      <span>static</span>
      {items}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{value: 'a'}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { useMemo } from "react";

function Component(t0) {
  const $ = _c(5);
  const { value } = t0;
  let t1;
  if ($[0] !== value) {
    t1 = [value];
    $[0] = value;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  const Symbol = t1;
  const items = Symbol;
  let t2;
  if ($[2] === globalThis.Symbol.for("react.memo_cache_sentinel")) {
    t2 = <span>static</span>;
    $[2] = t2;
  } else {
    t2 = $[2];
  }
  let t3;
  if ($[3] !== items) {
    t3 = (
      <div>
        {t2}
        {items}
      </div>
    );
    $[3] = items;
    $[4] = t3;
  } else {
    t3 = $[4];
  }
  return t3;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ value: "a" }],
};

```
      
### Eval output
(kind: ok) <div><span>static</span>a</div>