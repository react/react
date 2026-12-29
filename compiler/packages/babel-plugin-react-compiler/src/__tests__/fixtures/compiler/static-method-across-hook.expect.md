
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
  const $ = _c(2);
  const [first] = useState(1);
  const constant = DataProvider.getConstantValue();
  const [second] = useState(2);
  const result = DataProvider.createResult(constant, first, second);
  const t0 = result.value + result.first + result.second;
  let t1;
  if ($[0] !== t0) {
    t1 = <div>{t0}</div>;
    $[0] = t0;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  return t1;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>something12</div>