
## Input

```javascript
// @enableJsxOutlining
function Component({arr}) {
  return (
    <div>
      {arr.map(i => (
        <Item key={i} Symbol={i}>
          <Child />
        </Item>
      ))}
    </div>
  );
}

function Item(props) {
  return (
    <b>
      {props.Symbol}
      {props.children}
    </b>
  );
}

function Child() {
  return <i>child</i>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{arr: [1, 2]}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // @enableJsxOutlining
function Component(t0) {
  const $ = _c(4);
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
    t2 = <div>{t1}</div>;
    $[2] = t1;
    $[3] = t2;
  } else {
    t2 = $[3];
  }
  return t2;
}
function _temp2(i) {
  const T0 = _temp;
  return <T0 key={i} Symbol={i} />;
}
function _temp(t0) {
  const $ = _c(3);
  const { Symbol: Symbol } = t0;
  let t1;
  if ($[0] === globalThis.Symbol.for("react.memo_cache_sentinel")) {
    t1 = <Child />;
    $[0] = t1;
  } else {
    t1 = $[0];
  }
  let t2;
  if ($[1] !== Symbol) {
    t2 = <Item Symbol={Symbol}>{t1}</Item>;
    $[1] = Symbol;
    $[2] = t2;
  } else {
    t2 = $[2];
  }
  return t2;
}

function Item(props) {
  const $ = _c(3);
  let t0;
  if ($[0] !== props.Symbol || $[1] !== props.children) {
    t0 = (
      <b>
        {props.Symbol}
        {props.children}
      </b>
    );
    $[0] = props.Symbol;
    $[1] = props.children;
    $[2] = t0;
  } else {
    t0 = $[2];
  }
  return t0;
}

function Child() {
  const $ = _c(1);
  let t0;
  if ($[0] === globalThis.Symbol.for("react.memo_cache_sentinel")) {
    t0 = <i>child</i>;
    $[0] = t0;
  } else {
    t0 = $[0];
  }
  return t0;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ arr: [1, 2] }],
};

```
      
### Eval output
(kind: ok) <div><b>1<i>child</i></b><b>2<i>child</i></b></div>