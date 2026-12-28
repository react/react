
## Input

```javascript
function Component({name}) {
  function greeting(greeting) {
    return 'Hello ' + greeting;
  }
  return <div>{greeting(name)}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{name: 'a'}],
  sequentialRenders: [{name: 'a'}, {name: 'a'}, {name: 'b'}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(t0) {
  const $ = _c(3);
  const { name } = t0;
  let t1;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    t1 = function greeting(greeting) {
      return "Hello " + greeting;
    };
    $[0] = t1;
  } else {
    t1 = $[0];
  }
  const greeting_0 = t1;

  const t2 = greeting_0(name);
  let t3;
  if ($[1] !== t2) {
    t3 = <div>{t2}</div>;
    $[1] = t2;
    $[2] = t3;
  } else {
    t3 = $[2];
  }
  return t3;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ name: "a" }],
  sequentialRenders: [{ name: "a" }, { name: "a" }, { name: "b" }],
};

```
      
### Eval output
(kind: ok) <div>Hello a</div>
<div>Hello a</div>
<div>Hello b</div>