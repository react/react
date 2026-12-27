
## Input

```javascript
// Assignments in a try/catch are control-dependent on the try's reactive
// inputs: a reactive condition decides which branch runs and which value is
// stored. Values assigned in the catch handler and after the try must stay
// reactive so that memoized JSX downstream is invalidated when props change.

function Component(props) {
  let label;
  try {
    const value = props.ok ? 'ready' : 'empty';
    label = value;
  } catch (e) {
    label = 'error';
  }
  return <div data-label={label} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ok: true}],
  sequentialRenders: [{ok: true}, {ok: false}, {ok: true}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // Assignments in a try/catch are control-dependent on the try's reactive
// inputs: a reactive condition decides which branch runs and which value is
// stored. Values assigned in the catch handler and after the try must stay
// reactive so that memoized JSX downstream is invalidated when props change.

function Component(props) {
  const $ = _c(2);
  let label;
  try {
    const value = props.ok ? "ready" : "empty";
    label = value;
  } catch (t0) {
    label = "error";
  }
  let t1;
  if ($[0] !== label) {
    t1 = <div data-label={label} />;
    $[0] = label;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  return t1;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ ok: true }],
  sequentialRenders: [{ ok: true }, { ok: false }, { ok: true }],
};

```
      
### Eval output
(kind: ok) <div data-label="ready"></div>
<div data-label="empty"></div>
<div data-label="ready"></div>