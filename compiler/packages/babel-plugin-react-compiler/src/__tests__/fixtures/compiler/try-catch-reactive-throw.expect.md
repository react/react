
## Input

```javascript
// Whether a statement in a try block throws can depend on reactive props.
// The catch handler and code after the try must stay reactive: here decoding
// succeeds on one render and throws on the next, so the value assigned in
// the catch handler and the JSX using it have to be re-evaluated.

function Component(props) {
  let result;
  try {
    decodeURI(props.text);
    result = 'ok';
  } catch (e) {
    result = 'invalid';
  }
  return <div data-result={result} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{text: 'hello%20world'}],
  sequentialRenders: [
    {text: 'hello%20world'},
    {text: '%'},
    {text: 'hello%20world'},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // Whether a statement in a try block throws can depend on reactive props.
// The catch handler and code after the try must stay reactive: here decoding
// succeeds on one render and throws on the next, so the value assigned in
// the catch handler and the JSX using it have to be re-evaluated.

function Component(props) {
  const $ = _c(2);
  let result;
  try {
    decodeURI(props.text);
    result = "ok";
  } catch (t0) {
    result = "invalid";
  }
  let t1;
  if ($[0] !== result) {
    t1 = <div data-result={result} />;
    $[0] = result;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  return t1;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ text: "hello%20world" }],
  sequentialRenders: [
    { text: "hello%20world" },
    { text: "%" },
    { text: "hello%20world" },
  ],
};

```
      
### Eval output
(kind: ok) <div data-result="ok"></div>
<div data-result="invalid"></div>
<div data-result="ok"></div>