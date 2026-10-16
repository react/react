
## Input

```javascript
// @outputMode:"ssr"
import {useState} from 'react';

function Component() {
  let ready, setReady;
  // A destructuring assignment evaluates to the whole tuple, so the state keeps its hook
  const pair = ([ready, setReady] = useState(false));
  if (!ready) {
    pair[1](true);
  }
  return <div>{String(ready)}</div>;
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
  let ready;

  const pair = ([ready] = useState(false));
  if (!ready) {
    pair[1](true);
  }

  return <div>{String(ready)}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>true</div>