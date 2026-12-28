
## Input

```javascript
import {useEffect} from 'react';

let i = 0;

function bump() {
  'use no memo';
  i += 1;
}

export function App() {
  useEffect(() => {
    const runNumber = i;
    console.log('effect run', runNumber);
    bump();
    return () => {
      console.log('cleanup run', runNumber);
    };
  }, []);
  return <div>OK</div>;
}

export function useSnapshot() {
  const runNumber = i;
  bump();
  return [runNumber, i];
}

export const FIXTURE_ENTRYPOINT = {
  fn: useSnapshot,
  params: [],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { useEffect } from "react";

let i = 0;

function bump() {
  "use no memo";
  i += 1;
}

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
  bump();
  return () => {
    console.log("cleanup run", runNumber);
  };
}

export function useSnapshot() {
  const $ = _c(1);
  const runNumber = i;
  bump();
  let t0;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    t0 = [runNumber, i];
    $[0] = t0;
  } else {
    t0 = $[0];
  }
  return t0;
}

export const FIXTURE_ENTRYPOINT = {
  fn: useSnapshot,
  params: [],
};

```
      
### Eval output
(kind: ok) [0,1]