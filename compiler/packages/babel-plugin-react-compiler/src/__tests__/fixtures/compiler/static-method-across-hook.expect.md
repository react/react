
## Input

```javascript
import {useState} from 'react';

class DataProvider {
  static getConstantValue() {
    return 'something';
  }

  static createResult(value, first, second) {
    return {value, first, second};
  }
}

// The primitive cannot be mutated by createResult. The two calls can be
// memoized separately without making either hook conditional.
function Component() {
  const [first] = useState(1);
  const constant = DataProvider.getConstantValue();
  const [second] = useState(2);
  const result = DataProvider.createResult(constant, first, second);
  return <div>{result.value + result.first + result.second}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { useState } from "react";

class DataProvider {
  static getConstantValue() {
    return "something";
  }

  static createResult(value, first, second) {
    return { value, first, second };
  }
}

// The primitive cannot be mutated by createResult. The two calls can be
// memoized separately without making either hook conditional.
function Component() {
  const $ = _c(6);
  const [first] = useState(1);
  let t0;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    t0 = DataProvider.getConstantValue();
    $[0] = t0;
  } else {
    t0 = $[0];
  }
  const constant = t0;
  const [second] = useState(2);
  let t1;
  if ($[1] !== first || $[2] !== second) {
    t1 = DataProvider.createResult(constant, first, second);
    $[1] = first;
    $[2] = second;
    $[3] = t1;
  } else {
    t1 = $[3];
  }
  const result = t1;
  const t2 = result.value + result.first + result.second;
  let t3;
  if ($[4] !== t2) {
    t3 = <div>{t2}</div>;
    $[4] = t2;
    $[5] = t3;
  } else {
    t3 = $[5];
  }
  return t3;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>something12</div>