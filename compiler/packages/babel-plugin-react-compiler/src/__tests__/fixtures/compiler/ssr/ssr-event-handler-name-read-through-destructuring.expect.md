
## Input

```javascript
// @outputMode:"ssr"
import {useState} from 'react';

function Component() {
  const [count, setCount] = useState(0);
  const fn = () => {
    setCount(count + 1);
  };
  // Reading the name of a destructured function keeps the function
  const {handleClick} = {handleClick: fn};
  return <div data-name={handleClick.name}>{count}</div>;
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
  const fn = () => {
    setCount(count + 1);
  };

  const { handleClick } = { handleClick: fn };
  return <div data-name={handleClick.name}>{count}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div data-name="fn">0</div>