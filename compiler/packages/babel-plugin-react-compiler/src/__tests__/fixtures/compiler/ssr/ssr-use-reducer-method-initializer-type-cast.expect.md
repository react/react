
## Input

```javascript
// @outputMode:"ssr"
import {useReducer} from 'react';

function reducer(state: unknown) {
  return state;
}

function Component() {
  const arr = [10, 20, 30];
  // React calls `slice` without a receiver, which throws, so the hook is kept
  const [state] = useReducer(reducer, 1, arr.slice as any);
  return <div>{JSON.stringify(state)}</div>;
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

function reducer(state) {
  return state;
}

function Component() {
  const arr = [10, 20, 30];

  const [state] = useReducer(reducer, 1, arr.slice as any);
  return <div>{JSON.stringify(state)}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: exception) Cannot convert undefined or null to object