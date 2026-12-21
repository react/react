
## Input

```javascript
// @outputMode:"ssr"
import {useMemo, useState} from 'react';

function Component({getToken}) {
  const [step, setStep] = useState(0);
  // The emptied `advance` is still a new function on every render, so useMemo
  // recomputes `token` during the render-phase update
  const advance = () => setStep(step + 1);
  const token = useMemo(getToken, [advance]);
  const [first] = useState(token);
  if (first === token) {
    setStep(1);
  }
  return <div>{step}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{getToken: () => ({})}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useMemo, useState } from "react";

function Component(t0) {
  const { getToken } = t0;
  const [step, setStep] = useState(0);

  const advance = () => {};
  const token = useMemo(getToken, [advance]);
  const [first] = useState(token);
  if (first === token) {
    setStep(1);
  }

  return <div>{step}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [
    {
      getToken: () => {
        return {};
      },
    },
  ],
};

```
      
### Eval output
(kind: ok) <div>1</div>