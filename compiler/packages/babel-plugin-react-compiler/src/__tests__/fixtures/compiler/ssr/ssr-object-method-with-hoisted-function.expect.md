
## Input

```javascript
// @outputMode:"ssr"
import {useState} from 'react';

function Component() {
  const [n, setN] = useState(0);
  // An object method with a hoisted function declaration compiles
  const counter = {
    next() {
      const val = step();
      function step() {
        return n + 1;
      }
      return val;
    },
  };
  const item = {label: counter.next(), onClick: () => setN(counter.next())};
  return <button onClick={item.onClick}>{item.label}</button>;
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
  const [n, setN] = useState(0);

  const counter = {
    next() {
      const val = step();
      function step() {
        return n + 1;
      }

      return val;
    },
  };
  const item = { label: counter.next(), onClick: () => setN(counter.next()) };
  return <button>{item.label}</button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <button>1</button>