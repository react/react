
## Input

```javascript
// A component-named local aliasing a lowercase module-level component must
// still render that component, including when the element has children.
function wrapper(props) {
  return <span>{props.children}</span>;
}

function Component(props) {
  const Wrapper = wrapper;
  return <Wrapper>{props.value}</Wrapper>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{value: 'hello'}],
  sequentialRenders: [{value: 'hello'}, {value: 'world'}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // A component-named local aliasing a lowercase module-level component must
// still render that component, including when the element has children.
function wrapper(props) {
  const $ = _c(2);
  let t0;
  if ($[0] !== props.children) {
    t0 = <span>{props.children}</span>;
    $[0] = props.children;
    $[1] = t0;
  } else {
    t0 = $[1];
  }
  return t0;
}

function Component(props) {
  const $ = _c(2);

  const T0 = wrapper;
  let t0;
  if ($[0] !== props.value) {
    t0 = <T0>{props.value}</T0>;
    $[0] = props.value;
    $[1] = t0;
  } else {
    t0 = $[1];
  }
  return t0;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ value: "hello" }],
  sequentialRenders: [{ value: "hello" }, { value: "world" }],
};

```
      
### Eval output
(kind: ok) <span>hello</span>
<span>world</span>