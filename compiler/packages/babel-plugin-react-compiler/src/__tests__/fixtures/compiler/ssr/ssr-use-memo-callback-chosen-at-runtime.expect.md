
## Input

```javascript
// @outputMode:"ssr"
import {useMemo, useState} from 'react';

function Component({choose}) {
  const [count, setCount] = useState(0);
  const updateDuringRender = () => {
    if (count === 0) {
      setCount(1);
    }
    return count;
  };
  const fallback = () => count;
  // The pass can't tell which function the callback is, so it keeps both
  const callback = choose ? updateDuringRender : fallback;
  const value = useMemo(callback, [callback]);
  return <div>{value}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{choose: true}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useMemo, useState } from "react";

function Component(t0) {
  const { choose } = t0;
  const [count, setCount] = useState(0);
  const updateDuringRender = () => {
    if (count === 0) {
      setCount(1);
    }

    return count;
  };

  const fallback = () => count;

  const callback = choose ? updateDuringRender : fallback;
  const value = useMemo(callback, [callback]);
  return <div>{value}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ choose: true }],
};

```
      
### Eval output
(kind: ok) <div>1</div>