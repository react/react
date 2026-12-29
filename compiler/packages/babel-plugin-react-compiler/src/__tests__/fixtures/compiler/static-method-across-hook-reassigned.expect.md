
## Input

```javascript
import {useState} from 'react';

class Provider {
  static create() {
    return 'initial';
  }

  static createCounter() {
    return {count: 0};
  }

  static increment(obj, amount) {
    obj.count += amount;
    return obj.count;
  }
}

// The class binding is constant but the method is not. Reusing the object
// across state changes would accumulate mutations from previous renders.
Provider.create = Provider.createCounter;

function Component() {
  const obj = Provider.create();
  const [amount] = useState(1);
  return <div>{Provider.increment(obj, amount)}</div>;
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

class Provider {
  static create() {
    return "initial";
  }

  static createCounter() {
    return { count: 0 };
  }

  static increment(obj, amount) {
    obj.count += amount;
    return obj.count;
  }
}

// The class binding is constant but the method is not. Reusing the object
// across state changes would accumulate mutations from previous renders.
Provider.create = Provider.createCounter;

function Component() {
  const $ = _c(2);
  const obj = Provider.create();
  const [amount] = useState(1);
  const t0 = Provider.increment(obj, amount);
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
(kind: ok) <div>1</div>