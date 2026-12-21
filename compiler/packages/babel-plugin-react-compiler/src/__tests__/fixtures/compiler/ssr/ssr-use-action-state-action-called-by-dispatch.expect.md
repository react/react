
## Input

```javascript
// @outputMode:"ssr"
import {useActionState, useState} from 'react';

function Component() {
  const [count, setCount] = useState(0);
  // On the server, calling `dispatch` during render calls the action, so it is
  // kept (the client renderer throws instead)
  const action = (prev, payload) => {
    if (count === 0) {
      setCount(payload);
    }
    return payload;
  };
  const [state, dispatch] = useActionState(action, 0);
  if (count === 0) {
    dispatch(42);
  }
  return <div data-state={state} data-count={count} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useActionState, useState } from "react";

function Component() {
  const [count, setCount] = useState(0);

  const action = (prev, payload) => {
    if (count === 0) {
      setCount(payload);
    }

    return payload;
  };

  const [state, dispatch] = useActionState(action, 0);
  if (count === 0) {
    dispatch(42);
  }

  return <div data-state={state} data-count={count} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: exception) Cannot update form state while rendering.