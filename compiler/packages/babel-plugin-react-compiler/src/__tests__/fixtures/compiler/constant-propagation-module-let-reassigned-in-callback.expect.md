
## Input

```javascript
let activeDrag = null;

function Editor() {
  const handleDrop = () => {
    const internal = activeDrag;
    activeDrag = null;
    if (internal) {
      console.log('moved', internal.id);
    }
  };
  return <div onDrop={handleDrop} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Editor,
  params: [],
  isComponent: true,
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
let activeDrag = null;

function Editor() {
  const $ = _c(1);
  const handleDrop = _temp;
  let t0;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    t0 = <div onDrop={handleDrop} />;
    $[0] = t0;
  } else {
    t0 = $[0];
  }
  return t0;
}
function _temp() {
  const internal = activeDrag;
  activeDrag = null;
  if (internal) {
    console.log("moved", internal.id);
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Editor,
  params: [],
  isComponent: true,
};

```
      
### Eval output
(kind: ok) <div></div>