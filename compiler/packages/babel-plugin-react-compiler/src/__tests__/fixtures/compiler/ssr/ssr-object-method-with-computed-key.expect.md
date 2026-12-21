
## Input

```javascript
// @outputMode:"ssr"
import {useState} from 'react';

function Component({keyName}) {
  const [ready, setReady] = useState(false);
  // The method keeps its computed key
  const actions = {
    [keyName]() {
      setReady(true);
    },
  };
  if (!ready) {
    actions[keyName]();
  }
  return <div>{ready ? 'yes' : 'no'}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{keyName: 'initialize'}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useState } from "react";

function Component(t0) {
  const { keyName } = t0;
  const [ready, setReady] = useState(false);

  const actions = {
    [keyName]() {
      setReady(true);
    },
  };
  if (!ready) {
    actions[keyName]();
  }

  return <div>{ready ? "yes" : "no"}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ keyName: "initialize" }],
};

```
      
### Eval output
(kind: ok) <div>yes</div>