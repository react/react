
## Input

```javascript
// @outputMode:"ssr"
import {useState, useSyncExternalStore} from 'react';

function subscribe() {
  return () => {};
}

function Component({shouldUpdate}) {
  const [flag, setFlag] = useState(false);
  // A custom hook (useSyncExternalStore isn't modeled) may call its arguments
  // during render, so `getSnapshot` is kept
  const getSnapshot = () => {
    if (shouldUpdate && !flag) {
      setFlag(true);
    }
    return 'snap';
  };
  const val = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return (
    <div>
      {val}:{String(flag)}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{shouldUpdate: false}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useState, useSyncExternalStore } from "react";

function subscribe() {
  return () => {};
}

function Component(t0) {
  const { shouldUpdate } = t0;
  const [flag, setFlag] = useState(false);

  const getSnapshot = () => {
    if (shouldUpdate && !flag) {
      setFlag(true);
    }

    return "snap";
  };

  const val = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return (
    <div>
      {val}:{String(flag)}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ shouldUpdate: false }],
};

```
      
### Eval output
(kind: ok) <div>snap:false</div>