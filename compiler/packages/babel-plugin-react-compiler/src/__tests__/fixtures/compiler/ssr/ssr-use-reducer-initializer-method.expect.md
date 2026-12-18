
## Input

```javascript
// @outputMode:"ssr"
import {useReducer} from 'react';

const offset = {
  value: 4,
  init(n) {
    return n + (this === offset ? this.value : 0);
  },
};

function Component() {
  // React calls the initializer without a receiver, so the hook is kept
  const [count] = useReducer((state, action) => action, 5, offset.init);
  return <div>{count}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useReducer } from "react";

const offset = {
  value: 4,
  init(n) {
    return n + (this === offset ? this.value : 0);
  },
};

function Component() {
  const [count] = useReducer(_temp, 5, offset.init);
  return <div>{count}</div>;
}
function _temp(state, action) {
  return action;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>5</div>