
## Input

```javascript
function Component({items, onDone}) {
  const onClick = () => {
    const it = (function* () {
      yield;
      yield* items;
      onDone();
    })();
    return it;
  };
  return <button onClick={onClick}>go</button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: [1, 2], onDone: () => {}}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(t0) {
  const $ = _c(3);
  const { items, onDone } = t0;
  let t1;
  if ($[0] !== items || $[1] !== onDone) {
    const onClick = () => {
      const it = (function* () {
        yield undefined;
        yield* items;
        onDone();
      })();
      return it;
    };
    t1 = <button onClick={onClick}>go</button>;
    $[0] = items;
    $[1] = onDone;
    $[2] = t1;
  } else {
    t1 = $[2];
  }
  return t1;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ items: [1, 2], onDone: () => {} }],
};

```
      
### Eval output
(kind: ok) <button>go</button>
