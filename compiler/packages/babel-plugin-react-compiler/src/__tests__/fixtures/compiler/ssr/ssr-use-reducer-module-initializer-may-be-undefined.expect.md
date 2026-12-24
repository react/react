
## Input

```javascript
// @outputMode:"ssr"
import {useReducer} from 'react';

const init = undefined;

function reducer(state) {
  return state;
}

function Component() {
  // React skips an undefined initializer, so the hook is kept
  const [state] = useReducer(reducer, 42, init);
  return <div>{state}</div>;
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

const init = undefined;

function reducer(state) {
  return state;
}

function Component() {
  const [state] = useReducer(reducer, 42, init);
  return <div>{state}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>42</div>