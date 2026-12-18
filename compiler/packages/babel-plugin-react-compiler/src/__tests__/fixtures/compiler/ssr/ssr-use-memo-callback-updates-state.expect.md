
## Input

```javascript
// @outputMode:"ssr"
import {useMemo, useState} from 'react';

function Component({value}) {
  // useMemo runs its callback during render, so the callback is kept although it calls a setter
  const [last, setLast] = useState(null);
  const label = useMemo(() => {
    if (last !== value) {
      setLast(value);
    }
    return `value: ${value}`;
  }, [last, value]);
  return (
    <div>
      {label} (last: {String(last)})
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{value: 1}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useMemo, useState } from "react";

function Component(t0) {
  const { value } = t0;

  const [last, setLast] = useState(null);
  const label = useMemo(() => {
    if (last !== value) {
      setLast(value);
    }

    return `value: ${value}`;
  }, [last, value]);
  return (
    <div>
      {label} (last: {String(last)})
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ value: 1 }],
};

```
      
### Eval output
(kind: ok) <div>value: 1 (last: 1)</div>