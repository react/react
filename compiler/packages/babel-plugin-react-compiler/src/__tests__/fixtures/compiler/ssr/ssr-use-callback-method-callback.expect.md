
## Input

```javascript
// @outputMode:"ssr"
import {useCallback} from 'react';

function Component({obj}) {
  // Calling the result calls `method` without a receiver, so the hook is kept
  return <div>{useCallback(obj.method, [obj])()}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [
    {
      obj: {
        label: 'bound',
        method() {
          return this ? this.label : 'unbound';
        },
      },
    },
  ],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useCallback } from "react";

function Component(t0) {
  const { obj } = t0;

  return <div>{useCallback(obj.method, [obj])()}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [
    {
      obj: {
        label: "bound",
        method() {
          return this ? this.label : "unbound";
        },
      },
    },
  ],
};

```
      
### Eval output
(kind: ok) <div>unbound</div>