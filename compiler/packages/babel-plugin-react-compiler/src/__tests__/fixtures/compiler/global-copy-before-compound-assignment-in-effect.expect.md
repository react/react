
## Input

```javascript
import {useEffect} from 'react';

let i = 0;

export function App() {
  useEffect(() => {
    const runNumber = i;
    console.log('effect run', runNumber);
    i += 1;
    return () => {
      console.log('cleanup run', runNumber);
    };
  }, []);
  return <div>OK</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: App,
  params: [{}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { useEffect } from "react";

let i = 0;

export function App() {
  const $ = _c(2);
  let t0;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    t0 = [];
    $[0] = t0;
  } else {
    t0 = $[0];
  }
  useEffect(_temp, t0);
  let t1;
  if ($[1] === Symbol.for("react.memo_cache_sentinel")) {
    t1 = <div>OK</div>;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  return t1;
}
function _temp() {
  const runNumber = i;
  console.log("effect run", runNumber);
  i = i + 1;
  return () => {
    console.log("cleanup run", runNumber);
  };
}

export const FIXTURE_ENTRYPOINT = {
  fn: App,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>OK</div>
logs: ['effect run',0]