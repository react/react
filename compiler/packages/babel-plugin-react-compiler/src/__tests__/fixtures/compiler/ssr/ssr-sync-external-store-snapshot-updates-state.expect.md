
## Input

```javascript
// @outputMode:"ssr"
import {useState, useSyncExternalStore} from 'react';

function subscribe() {
  return () => {};
}

function Component() {
  const [count, setCount] = useState(0);
  // React calls getServerSnapshot during render
  const getSnapshot = () => {
    if (count === 0) {
      setCount(1);
    }
    return count;
  };
  const value = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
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
import { useState, useSyncExternalStore } from "react";

function subscribe() {
  return _temp;
}
function _temp() {}

function Component() {
  const [count, setCount] = useState(0);

  const getSnapshot = () => {
    if (count === 0) {
      setCount(1);
    }

    return count;
  };

  const value = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return <div>{value}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>1</div>