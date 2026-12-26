
## Input

```javascript
// A RegExp literal with the `g` (global) or `y` (sticky) flag is stateful:
// `test()` and `exec()` update its `lastIndex`. Such literals have to be
// created fresh whenever the original code would evaluate them. If the
// compiler memoizes the literal across renders, `lastIndex` leaks from one
// render into the next and `test()` can return a stale result.

function Component(props) {
  const matched = /foo/g.test(props.text);
  return <div data-matched={matched} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{text: 'foo bar'}],
  sequentialRenders: [{text: 'foo bar'}, {text: 'foo baz'}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // A RegExp literal with the `g` (global) or `y` (sticky) flag is stateful:
// `test()` and `exec()` update its `lastIndex`. Such literals have to be
// created fresh whenever the original code would evaluate them. If the
// compiler memoizes the literal across renders, `lastIndex` leaks from one
// render into the next and `test()` can return a stale result.

function Component(props) {
  const $ = _c(5);
  const t0 = /foo/g;
  let t1;
  if ($[0] !== props.text || $[1] !== t0) {
    t1 = t0.test(props.text);
    $[0] = props.text;
    $[1] = t0;
    $[2] = t1;
  } else {
    t1 = $[2];
  }
  const matched = t1;
  let t2;
  if ($[3] !== matched) {
    t2 = <div data-matched={matched} />;
    $[3] = matched;
    $[4] = t2;
  } else {
    t2 = $[4];
  }
  return t2;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ text: "foo bar" }],
  sequentialRenders: [{ text: "foo bar" }, { text: "foo baz" }],
};

```
      
### Eval output
(kind: ok) <div data-matched="true"></div>
<div data-matched="true"></div>