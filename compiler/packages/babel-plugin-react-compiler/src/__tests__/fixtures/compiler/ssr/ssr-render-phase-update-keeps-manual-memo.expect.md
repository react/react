
## Input

```javascript
// @outputMode:"ssr"
import {useMemo, useState} from 'react';

function Component() {
  /*
   * React keeps `token` when the render-phase update below renders the component again, so
   * useMemo stays a hook
   */
  const [ready, setReady] = useState(() => false);
  const token = useMemo(() => ({}), []);
  const [initial] = useState(token);
  if (!ready) {
    setReady(true);
  }
  return <div>{String(token === initial)}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useMemo, useState } from "react";

function Component() {
  const [ready, setReady] = useState(_temp);
  const token = useMemo(_temp2, []);
  const [initial] = useState(token);
  if (!ready) {
    setReady(true);
  }

  return <div>{String(token === initial)}</div>;
}
function _temp2() {
  return {};
}
function _temp() {
  return false;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>true</div>