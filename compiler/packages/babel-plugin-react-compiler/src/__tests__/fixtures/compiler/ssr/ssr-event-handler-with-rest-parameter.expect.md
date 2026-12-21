
## Input

```javascript
// @outputMode:"ssr"
import {useState} from 'react';

function Button({onClick, children}) {
  return <button disabled={!onClick}>{children}</button>;
}

function Component() {
  const [count, setCount] = useState(0);
  // The emptied handler drops its rest parameter
  const onClick = (...args) => {
    setCount(args.length);
  };
  return <Button onClick={onClick}>{count}</Button>;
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

function Button(t0) {
  const { onClick, children } = t0;
  return <button disabled={!onClick}>{children}</button>;
}

function Component() {
  const count = 0;

  const onClick = () => {};

  return <Button onClick={onClick}>{count}</Button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <button>0</button>