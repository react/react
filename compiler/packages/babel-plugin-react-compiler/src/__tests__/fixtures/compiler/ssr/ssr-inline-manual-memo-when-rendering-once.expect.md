
## Input

```javascript
// @outputMode:"ssr"
import {useCallback, useMemo, useState} from 'react';

function Component({items}) {
  // The component renders once, so useMemo/useCallback are inlined and the handler is removed
  const [count, setCount] = useState(0);
  const total = useMemo(
    () => items.reduce((sum, item) => sum + item, count),
    [items, count]
  );
  const onClick = useCallback(() => setCount(c => c + 1), []);
  return <button onClick={onClick}>{total}</button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: [1, 2, 3]}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useCallback, useMemo, useState } from "react";

function Component(t0) {
  const { items } = t0;

  const count = 0;
  const total = (() => items.reduce(_temp, count))();

  return <button>{total}</button>;
}
function _temp(sum, item) {
  return sum + item;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ items: [1, 2, 3] }],
};

```
      
### Eval output
(kind: ok) <button>6</button>