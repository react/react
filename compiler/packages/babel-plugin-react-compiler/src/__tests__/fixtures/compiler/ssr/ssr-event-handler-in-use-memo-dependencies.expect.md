
## Input

```javascript
// @outputMode:"ssr"
import {useMemo, useState} from 'react';

function Component() {
  const [count, setCount] = useState(0);
  const [, setUnused] = useState(0);
  const onClick = () => {
    setUnused(count);
  };
  // `onClick` changes on every render, so useMemo recomputes during the render-phase update
  const derived = useMemo(() => count, [onClick]);
  if (count === 0) {
    setCount(1);
  }
  return <button onClick={onClick}>{derived}</button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useMemo, useState } from "react";

function Component() {
  const [count, setCount] = useState(0);
  const [, setUnused] = useState(0);
  const onClick = () => {
    setUnused(count);
  };

  const derived = useMemo(() => count, [onClick]);
  if (count === 0) {
    setCount(1);
  }

  return <button>{derived}</button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <button>1</button>