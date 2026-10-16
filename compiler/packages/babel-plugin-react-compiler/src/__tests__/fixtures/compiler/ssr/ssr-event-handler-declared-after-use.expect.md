
## Input

```javascript
// @outputMode:"ssr"
import {useState} from 'react';

function Component() {
  const [count, setCount] = useState(0);
  const el = <button onClick={handleClick}>{count}</button>;
  // A function declaration stays a function, even as an event handler
  function handleClick() {
    setCount(1);
  }
  return el;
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

function Component() {
  const [count, setCount] = useState(0);
  handleClick;
  const el = <button>{count}</button>;

  function handleClick() {
    setCount(1);
  }

  return el;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <button>0</button>