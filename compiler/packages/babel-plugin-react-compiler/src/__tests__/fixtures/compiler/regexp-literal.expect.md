
## Input

```javascript
function Component(props) {
  const pattern = /foo/g;
  const value = makeValue();
  // We treat RegExp instances as mutable objects (bc they are)
  // so by default we assume this could be mutating `value`:
  if (pattern.test(value)) {
    return <div>{value}</div>;
  }
  return <div>Default</div>;
}

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(props) {
  const $ = _c(6);
  const pattern = /foo/g;
  let t0;
  let value;
  if ($[0] !== pattern) {
    value = makeValue();
    t0 = pattern.test(value);
    $[0] = pattern;
    $[1] = t0;
    $[2] = value;
  } else {
    t0 = $[1];
    value = $[2];
  }
  if (t0) {
    let t1;
    if ($[3] !== value) {
      t1 = <div>{value}</div>;
      $[3] = value;
      $[4] = t1;
    } else {
      t1 = $[4];
    }
    return t1;
  }
  let t1;
  if ($[5] === Symbol.for("react.memo_cache_sentinel")) {
    t1 = <div>Default</div>;
    $[5] = t1;
  } else {
    t1 = $[5];
  }
  return t1;
}

```
      