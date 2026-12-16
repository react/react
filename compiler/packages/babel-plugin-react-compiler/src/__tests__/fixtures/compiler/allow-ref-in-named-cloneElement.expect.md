
## Input

```javascript
// @validateRefAccessDuringRender
import {cloneElement, useRef} from 'react';

function Component({child}) {
  const ref = useRef(null);
  return cloneElement(child, {ref});
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{child: <div />}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // @validateRefAccessDuringRender
import { cloneElement, useRef } from "react";

function Component(t0) {
  const $ = _c(3);
  const { child } = t0;
  const ref = useRef(null);
  let t1;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    t1 = { ref };
    $[0] = t1;
  } else {
    t1 = $[0];
  }
  let t2;
  if ($[1] !== child) {
    t2 = cloneElement(child, t1);
    $[1] = child;
    $[2] = t2;
  } else {
    t2 = $[2];
  }
  return t2;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ child: <div /> }],
};

```
      
### Eval output
(kind: ok) <div></div>