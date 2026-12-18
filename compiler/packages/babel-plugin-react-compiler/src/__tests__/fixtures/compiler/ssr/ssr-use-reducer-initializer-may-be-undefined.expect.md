
## Input

```javascript
// @outputMode:"ssr"
import {useReducer} from 'react';

function Component({init}) {
  // React skips an undefined initializer, so the hook is kept
  const [count] = useReducer((state, action) => action, 42, init);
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

function Component(t0) {
  const { init } = t0;

  const [count] = useReducer(_temp, 42, init);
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
(kind: ok) <div>42</div>