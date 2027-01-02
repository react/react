
## Input

```javascript
// @validateExhaustiveEffectDependencies:"all"
import {useEffect} from 'react';

function useTimer(n) {
  // ok - id is captured by its own initializer, but is local to the effect
  useEffect(() => {
    const id = setInterval(() => clearInterval(id), n);
    return () => clearInterval(id);
  }, [n]);
}

function useRecursiveFunction(n) {
  // ok - countDown calls itself, but is local to the effect
  useEffect(() => {
    function countDown(k) {
      if (k > 0) {
        log(k);
        countDown(k - 1);
      }
    }
    countDown(n);
  }, [n]);
}

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // @validateExhaustiveEffectDependencies:"all"
import { useEffect } from "react";

function useTimer(n) {
  const $ = _c(3);
  let t0;
  let t1;
  if ($[0] !== n) {
    t0 = () => {
      const id = setInterval(() => clearInterval(id), n);
      return () => clearInterval(id);
    };
    t1 = [n];
    $[0] = n;
    $[1] = t0;
    $[2] = t1;
  } else {
    t0 = $[1];
    t1 = $[2];
  }
  useEffect(t0, t1);
}

function useRecursiveFunction(n) {
  const $ = _c(3);
  let t0;
  let t1;
  if ($[0] !== n) {
    t0 = () => {
      function countDown(k) {
        if (k > 0) {
          log(k);
          countDown(k - 1);
        }
      }
      countDown(n);
    };
    t1 = [n];
    $[0] = n;
    $[1] = t0;
    $[2] = t1;
  } else {
    t0 = $[1];
    t1 = $[2];
  }
  useEffect(t0, t1);
}

```
      
### Eval output
(kind: exception) Fixture not implemented