
## Input

```javascript
// @enableJsxOutlining
const _c = 'user value';

function Component({arr}) {
  return (
    <>
      {_c}
      {arr.map((i, id) => {
        return (
          <Bar key={id}>
            <Baz i={i}></Baz>
          </Bar>
        );
      })}
    </>
  );
}

function Bar({children}) {
  return <div>{children}</div>;
}

function Baz({i}) {
  return i;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{arr: ['foo', 'bar']}],
};

```

## Code

```javascript
import { c as _c2 } from "react/compiler-runtime"; // @enableJsxOutlining
const _c = "user value";

function Component(t0) {
  const $ = _c2(4);
  const { arr } = t0;
  let t1;
  if ($[0] !== arr) {
    t1 = arr.map(_temp2);
    $[0] = arr;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  let t2;
  if ($[2] !== t1) {
    t2 = (
      <>
        {_c}
        {t1}
      </>
    );
    $[2] = t1;
    $[3] = t2;
  } else {
    t2 = $[3];
  }
  return t2;
}
function _temp2(i, id) {
  const T0 = _temp;
  return <T0 i={i} key={id} />;
}
function _temp(t0) {
  const $ = _c2(2);
  const { i: i } = t0;
  let t1;
  if ($[0] !== i) {
    t1 = (
      <Bar>
        <Baz i={i} />
      </Bar>
    );
    $[0] = i;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  return t1;
}

function Bar(t0) {
  const $ = _c2(2);
  const { children } = t0;
  let t1;
  if ($[0] !== children) {
    t1 = <div>{children}</div>;
    $[0] = children;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  return t1;
}

function Baz(t0) {
  const { i } = t0;
  return i;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ arr: ["foo", "bar"] }],
};

```
      
### Eval output
(kind: ok) user value<div>foo</div><div>bar</div>