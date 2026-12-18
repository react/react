
## Input

```javascript
// @outputMode:"ssr"

import {useReducer} from 'react';

const initializer = x => x;

function Component() {
  const [state, dispatch] = useReducer((_, next) => next, 0, initializer);
  const ref = useRef(null);
  const onChange = e => {
    dispatch(e.target.value);
  };
  useEffect(() => {
    log(ref.current.value);
  });
  return <input value={state} onChange={onChange} ref={ref} />;
}

```

## Code

```javascript
// @outputMode:"ssr"

import { useReducer } from "react";

const initializer = (x) => {
  return x;
};

function Component() {
  const [state] = useReducer(_temp, 0, initializer);

  return <input value={state} />;
}
function _temp(_, next) {
  return next;
}

```
      