
## Input

```javascript
import {Stringify} from 'shared-runtime';

function Component({a, b}) {
  const x = {count: a};
  const items = [x];
  const item = items.find(entry => entry.count > 0, null);
  item.count += b;
  return <Stringify x={x} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{a: 1, b: 1}],
  sequentialRenders: [
    {a: 1, b: 1},
    {a: 1, b: 2},
    {a: 1, b: 3},
    {a: 2, b: 3},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { Stringify } from "shared-runtime";

function Component(t0) {
  const $ = _c(3);
  const { a, b } = t0;
  let t1;
  if ($[0] !== a || $[1] !== b) {
    const x = { count: a };
    const items = [x];
    const item = items.find(_temp, null);
    item.count = item.count + b;
    t1 = <Stringify x={x} />;
    $[0] = a;
    $[1] = b;
    $[2] = t1;
  } else {
    t1 = $[2];
  }
  return t1;
}
function _temp(entry) {
  return entry.count > 0;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ a: 1, b: 1 }],
  sequentialRenders: [
    { a: 1, b: 1 },
    { a: 1, b: 2 },
    { a: 1, b: 3 },
    { a: 2, b: 3 },
  ],
};

```
      
### Eval output
(kind: ok) <div>{"x":{"count":2}}</div>
<div>{"x":{"count":3}}</div>
<div>{"x":{"count":4}}</div>
<div>{"x":{"count":5}}</div>