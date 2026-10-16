
## Input

```javascript
// @outputMode:"ssr"
import {useState} from 'react';

function useSnapshot(ready) {
  /*
   * The caller can update its own state during render, which runs this hook again with the
   * state it already has, so `snapshot` keeps its hook
   */
  const [snapshot] = useState({ready});
  return snapshot;
}

function Component() {
  const [ready, setReady] = useState(false);
  const snapshot = useSnapshot(ready);
  if (!ready) {
    setReady(true);
  }
  return <div>{String(snapshot.ready)}</div>;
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

function useSnapshot(ready) {
  const [snapshot] = useState({ ready });
  return snapshot;
}

function Component() {
  const [ready, setReady] = useState(false);
  const snapshot = useSnapshot(ready);
  if (!ready) {
    setReady(true);
  }

  return <div>{String(snapshot.ready)}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>false</div>