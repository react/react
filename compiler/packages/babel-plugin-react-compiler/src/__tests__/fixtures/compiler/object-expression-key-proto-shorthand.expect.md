
## Input

```javascript
function Component(props) {
  const __proto__ = props.proto;
  const object = {__proto__};
  return {keys: Object.keys(object)};
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{proto: {inherited: true}}],
  sequentialRenders: [{proto: {inherited: true}}, {proto: {inherited: false}}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(props) {
  const $ = _c(2);
  const __proto__ = props.proto;
  let t0;
  if ($[0] !== __proto__) {
    const object = { ["__proto__"]: __proto__ };
    t0 = { keys: Object.keys(object) };
    $[0] = __proto__;
    $[1] = t0;
  } else {
    t0 = $[1];
  }
  return t0;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ proto: { inherited: true } }],
  sequentialRenders: [
    { proto: { inherited: true } },
    { proto: { inherited: false } },
  ],
};

```
      
### Eval output
(kind: ok) {"keys":["__proto__"]}
{"keys":["__proto__"]}