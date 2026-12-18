
## Input

```javascript
// @outputMode:"ssr"
import {useState} from 'react';

function useCheck(check) {
  check();
}

function Component() {
  const [n, setN] = useState(0);
  // A custom hook may call its argument during render
  useCheck(() => {
    if (!n) {
      setN(1);
    }
  });
  return <b>{n}</b>;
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

function useCheck(check) {
  check();
}

function Component() {
  const [n, setN] = useState(0);

  useCheck(() => {
    if (!n) {
      setN(1);
    }
  });
  return <b>{n}</b>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <b>1</b>