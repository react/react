
## Input

```javascript
// @outputMode:"ssr"
import {useState} from 'react';

function Component() {
  const [count, setCount] = useState(0);
  // Reading a property of a handler during render needs the handler itself
  function handleClick(a, b) {
    setCount(a + b);
  }
  return (
    <button data-arity={handleClick.length} onClick={handleClick}>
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

  const handleClick = function handleClick(a, b) {
    setCount(a + b);
  };

  return <button data-arity={handleClick.length}>{count}</button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <button data-arity="2">0</button>