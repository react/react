
## Input

```javascript
// @outputMode:"ssr"
import {useEffect, useReducer} from 'react';

function reducer(state, action) {
  return state + action;
}

function Component({init}) {
  // `init` is typed as a function because the effect calls it, but it may be
  // undefined, so the hook is kept
  const [state] = useReducer(reducer, 42, init);
  useEffect(() => {
    if (init) {
      init(0);
    }
  }, [init]);
  return <div>{state}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{init: undefined}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useEffect, useReducer } from "react";

function reducer(state, action) {
  return state + action;
}

function Component(t0) {
  const { init } = t0;

  const [state] = useReducer(reducer, 42, init);

  return <div>{state}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ init: undefined }],
};

```
      
### Eval output
(kind: ok) <div>42</div>