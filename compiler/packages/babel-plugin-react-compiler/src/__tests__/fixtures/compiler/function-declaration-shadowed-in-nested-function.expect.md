
## Input

```javascript
function Component({name}) {
  function format(value) {
    function format() {
      const format = value + '!';
      return format;
    }
    return format();
  }
  return <div>{format(name)}</div>;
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
    t1 = function format(value) {
      const format_0 = function format() {
        const format = value + "!";
        return format;
      };

      return format_0();
    };
    $[0] = t1;
  } else {
    t1 = $[0];
  }
  const format_1 = t1;

  const t2 = format_1(name);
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
(kind: ok) <div>a!</div>
<div>a!</div>
<div>b!</div>