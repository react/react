
## Input

```javascript
let count = 0;

export function increment() {
  'use no memo';
  count = count + 1;
}

function Component() {
  const snapshot = count;
  const onClick = () => {
    console.log(snapshot);
  };
  return <button onClick={onClick} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [],
  isComponent: true,
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
let count = 0;

export function increment() {
  "use no memo";
  count = count + 1;
}

function Component() {
  const $ = _c(1);
  const snapshot = count;
  let t0;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    const onClick = () => {
      console.log(snapshot);
    };
    t0 = <button onClick={onClick} />;
    $[0] = t0;
  } else {
    t0 = $[0];
  }
  return t0;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [],
  isComponent: true,
};

```
      
### Eval output
(kind: ok) <button></button>