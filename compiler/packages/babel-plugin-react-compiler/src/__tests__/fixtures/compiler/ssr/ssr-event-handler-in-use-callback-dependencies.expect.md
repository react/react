
## Input

```javascript
// @outputMode:"ssr"
import {useCallback, useState} from 'react';

function Component() {
  const [count, setCount] = useState(0);
  const [, setUnused] = useState(0);
  const onClick = () => {
    setUnused(count);
  };
  // `onClick` changes on every render, so useCallback returns the new callback
  const getCount = useCallback(() => count, [onClick]);
  if (count === 0) {
    setCount(1);
  }
  return <button onClick={onClick}>{getCount()}</button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useCallback, useState } from "react";

function Component() {
  const [count, setCount] = useState(0);
  const [, setUnused] = useState(0);
  const onClick = () => {
    setUnused(count);
  };

  const getCount = useCallback(() => count, [onClick]);
  if (count === 0) {
    setCount(1);
  }

  return <button>{getCount()}</button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <button>1</button>