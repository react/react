
## Input

```javascript
// @validateRefAccessDuringRender
import * as R from 'react';

function Component() {
  const ref = R.useRef(null);
  return R.createElement('canvas', {ref});
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // @validateRefAccessDuringRender
import * as R from "react";

function Component() {
  const $ = _c(1);
  const ref = R.useRef(null);
  let t0;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    t0 = R.createElement("canvas", { ref });
    $[0] = t0;
  } else {
    t0 = $[0];
  }
  return t0;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [],
};

```
      
### Eval output
(kind: ok) <canvas></canvas>