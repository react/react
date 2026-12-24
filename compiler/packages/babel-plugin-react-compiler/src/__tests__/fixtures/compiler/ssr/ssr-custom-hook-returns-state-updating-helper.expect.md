
## Input

```javascript
// @outputMode:"ssr"
import {useState} from 'react';

function useHelper() {
  const [count, setCount] = useState(0);
  // The caller may call a function this hook returns during render
  const ensureOne = () => {
    if (count === 0) {
      setCount(1);
    }
  };
  return [count, ensureOne];
}

function Component() {
  const [count, ensureOne] = useHelper();
  ensureOne();
  return <div>{count}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useState } from "react";

function useHelper() {
  const [count, setCount] = useState(0);

  const ensureOne = () => {
    if (count === 0) {
      setCount(1);
    }
  };

  return [count, ensureOne];
}

function Component() {
  const [count, ensureOne] = useHelper();
  ensureOne();
  return <div>{count}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>1</div>