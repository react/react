
## Input

```javascript
// @outputMode:"ssr"
import {useMemo} from 'react';

function Component({a, b}) {
  const iter = [a, b].values();
  // The dependency list iterates `iter`, so the hook is kept
  const label = useMemo(() => a + b, [...iter]);
  return <p>{iter.next().done ? label : 'unexpected'}</p>;
}

export const FIXTURE_ENTRYPOINT = {fn: Component, params: [{a: 'o', b: 'k'}]};

```

## Code

```javascript
// @outputMode:"ssr"
import { useMemo } from "react";

function Component(t0) {
  const { a, b } = t0;
  const iter = [a, b].values();

  const label = useMemo(() => a + b, [...iter]);
  return <p>{iter.next().done ? label : "unexpected"}</p>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ a: "o", b: "k" }],
};

```
      
### Eval output
(kind: ok) <p>ok</p>