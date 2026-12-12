
## Input

```javascript
import {Stringify} from 'shared-runtime';

function Component({a, b, c}) {
  const x = [a, b, c, 4, 5];
  const removed = x.splice(1, 1);
  const first = x.shift();
  x.unshift(c);
  x.fill(0, 3);
  x.copyWithin(1, 0, 1);
  return <Stringify x={x} removed={removed} first={first} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{a: 1, b: 2, c: 3}],
  sequentialRenders: [
    {a: 1, b: 2, c: 3},
    {a: 1, b: 2, c: 3},
    {a: 7, b: 8, c: 9},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { Stringify } from "shared-runtime";

function Component(t0) {
  const $ = _c(4);
  const { a, b, c } = t0;
  let t1;
  if ($[0] !== a || $[1] !== b || $[2] !== c) {
    const x = [a, b, c, 4, 5];
    const removed = x.splice(1, 1);
    const first = x.shift();
    x.unshift(c);
    x.fill(0, 3);
    x.copyWithin(1, 0, 1);
    t1 = <Stringify x={x} removed={removed} first={first} />;
    $[0] = a;
    $[1] = b;
    $[2] = c;
    $[3] = t1;
  } else {
    t1 = $[3];
  }
  return t1;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ a: 1, b: 2, c: 3 }],
  sequentialRenders: [
    { a: 1, b: 2, c: 3 },
    { a: 1, b: 2, c: 3 },
    { a: 7, b: 8, c: 9 },
  ],
};

```
      
### Eval output
(kind: ok) <div>{"x":[3,3,4,0],"removed":[2],"first":1}</div>
<div>{"x":[3,3,4,0],"removed":[2],"first":1}</div>
<div>{"x":[9,9,4,0],"removed":[8],"first":7}</div>