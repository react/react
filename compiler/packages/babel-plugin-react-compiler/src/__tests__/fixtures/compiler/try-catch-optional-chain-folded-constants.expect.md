
## Input

```javascript
// Optional chains in a try block lower their test and consequent blocks into
// SequenceExpressions. Constant propagation can fold an argument (e.g. `-1`)
// or a computed key (`'reason'`) so that the instruction producing the constant
// becomes dead; pruning its lvalue must not emit a stray expression statement
// in the middle of the sequence, otherwise codegen cannot recognize the
// optional call/member expression.
function Component({result}) {
  let value;
  try {
    value = `${result.history?.at(-1)}:${result?.['reason']}`;
  } catch {
    value = 'error';
  }
  return <div>{value}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{result: {history: ['a', 'b'], reason: 'r'}}],
  sequentialRenders: [
    {result: {history: ['a', 'b'], reason: 'r'}},
    {result: {history: [], reason: 'x'}},
    {result: {history: null, reason: 'y'}},
    {result: null},
    {result: {history: ['c'], reason: 'z'}},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // Optional chains in a try block lower their test and consequent blocks into
// SequenceExpressions. Constant propagation can fold an argument (e.g. `-1`)
// or a computed key (`'reason'`) so that the instruction producing the constant
// becomes dead; pruning its lvalue must not emit a stray expression statement
// in the middle of the sequence, otherwise codegen cannot recognize the
// optional call/member expression.
function Component(t0) {
  const $ = _c(4);
  const { result } = t0;
  let value;
  try {
    let t1;
    if ($[0] !== result) {
      t1 = result.history?.at(-1);
      $[0] = result;
      $[1] = t1;
    } else {
      t1 = $[1];
    }
    value = `${t1}:${result?.reason}`;
  } catch {
    value = "error";
  }
  let t1;
  if ($[2] !== value) {
    t1 = <div>{value}</div>;
    $[2] = value;
    $[3] = t1;
  } else {
    t1 = $[3];
  }
  return t1;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ result: { history: ["a", "b"], reason: "r" } }],
  sequentialRenders: [
    { result: { history: ["a", "b"], reason: "r" } },
    { result: { history: [], reason: "x" } },
    { result: { history: null, reason: "y" } },
    { result: null },
    { result: { history: ["c"], reason: "z" } },
  ],
};

```
      
### Eval output
(kind: ok) <div>b:r</div>
<div>undefined:x</div>
<div>undefined:y</div>
<div>error</div>
<div>c:z</div>