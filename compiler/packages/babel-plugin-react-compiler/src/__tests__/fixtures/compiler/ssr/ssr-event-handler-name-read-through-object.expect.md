
## Input

```javascript
// @outputMode:"ssr"
import {useState} from 'react';

function Component() {
  const [count, setCount] = useState(0);
  const handlers = {
    onClick: (a, b) => {
      setCount(a + b);
    },
  };
  // Reading the name of a function loaded out of an object keeps the function
  const fn = handlers.onClick;
  return (
    <button data-name={fn.name} onClick={fn}>
      {count}
    </button>
  );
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
  const handlers = {
    onClick: (a, b) => {
      setCount(a + b);
    },
  };

  const fn = handlers.onClick;
  return <button data-name={fn.name}>{count}</button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <button data-name="onClick">0</button>