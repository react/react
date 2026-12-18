
## Input

```javascript
import {useState} from 'react';

export function Repro() {
  const [raw] = useState<string | undefined>(undefined);
  const v = (() => {
    try {
      return {raw} ? raw : undefined;
    } catch {}
    return undefined;
  })();
  return <div>{v}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Repro,
  params: [],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { useState } from "react";

export function Repro() {
  const $ = _c(4);
  const [raw] = useState(undefined);
  let t0;
  if ($[0] !== raw) {
    bb0: {
      try {
        t0 = { raw } ? raw : undefined;
        break bb0;
      } catch {}

      t0 = undefined;
    }
    $[0] = raw;
    $[1] = t0;
  } else {
    t0 = $[1];
  }
  const v = t0;
  let t1;
  if ($[2] !== v) {
    t1 = <div>{v}</div>;
    $[2] = v;
    $[3] = t1;
  } else {
    t1 = $[3];
  }
  return t1;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Repro,
  params: [],
};

```
      
### Eval output
(kind: ok) <div></div>