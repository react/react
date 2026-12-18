
## Input

```javascript
// A component-named local that aliases a lowercase global must not be
// emitted as `<base />`, which JSX would treat as the intrinsic <base> element.
const base = 'div';

function Component() {
  const Comp = base;
  return <Comp />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // A component-named local that aliases a lowercase global must not be
// emitted as `<base />`, which JSX would treat as the intrinsic <base> element.
const base = "div";

function Component() {
  const $ = _c(1);

  const T0 = base;
  let t0;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    t0 = <T0 />;
    $[0] = t0;
  } else {
    t0 = $[0];
  }
  return t0;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div></div>