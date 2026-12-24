
## Input

```javascript
// @outputMode:"ssr"
import {useMemo} from 'react';

const obj = {
  compute() {
    return this === obj ? 'bound' : 'unbound';
  },
};

function Component() {
  // React calls the callback without a receiver, so the hook is kept
  const value = useMemo(obj.compute, []);
  return <div>{value}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useMemo } from "react";

const obj = {
  compute() {
    return this === obj ? "bound" : "unbound";
  },
};

function Component() {
  const value = useMemo(obj.compute, []);
  return <div>{value}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>unbound</div>