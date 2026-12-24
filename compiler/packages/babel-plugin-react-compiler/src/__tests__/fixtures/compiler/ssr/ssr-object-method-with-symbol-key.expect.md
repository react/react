
## Input

```javascript
// @outputMode:"ssr"
import {useState} from 'react';

function Component() {
  const [ready, setReady] = useState(false);
  // The method keeps its computed key, and destructuring runs it
  const iterable = {
    [Symbol.iterator]() {
      if (!ready) {
        setReady(true);
      }
      return [42][Symbol.iterator]();
    },
  };
  const [value] = iterable;
  return <div>{ready ? value : 'no'}</div>;
}

export const FIXTURE_ENTRYPOINT = {fn: Component, params: [{}]};

```

## Code

```javascript
// @outputMode:"ssr"
import { useState } from "react";

function Component() {
  const [ready, setReady] = useState(false);

  const iterable = {
    [Symbol.iterator]() {
      if (!ready) {
        setReady(true);
      }

      return [42][Symbol.iterator]();
    },
  };
  const [value] = iterable;
  return <div>{ready ? value : "no"}</div>;
}

export const FIXTURE_ENTRYPOINT = { fn: Component, params: [{}] };

```
      
### Eval output
(kind: ok) <div>42</div>