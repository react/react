
## Input

```javascript
import {Stringify} from 'shared-runtime';

function Component({a, b, c}) {
  const items = [a, b, c];
  const sorted = items.sort((x, y) => x - y);
  sorted.reverse();
  return <Stringify items={items} first={sorted[0]} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{a: 2, b: 3, c: 1}],
  sequentialRenders: [
    {a: 2, b: 3, c: 1},
    {a: 2, b: 3, c: 1},
    {a: 9, b: 3, c: 1},
    {a: 2, b: 3, c: 1},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { Stringify } from "shared-runtime";

function Component(t0) {
  const $ = _c(8);
  const { a, b, c } = t0;
  let items;
  let sorted;
  if ($[0] !== a || $[1] !== b || $[2] !== c) {
    items = [a, b, c];
    sorted = items.sort(_temp);
    sorted.reverse();
    $[0] = a;
    $[1] = b;
    $[2] = c;
    $[3] = items;
    $[4] = sorted;
  } else {
    items = $[3];
    sorted = $[4];
  }
  let t1;
  if ($[5] !== items || $[6] !== sorted[0]) {
    t1 = <Stringify items={items} first={sorted[0]} />;
    $[5] = items;
    $[6] = sorted[0];
    $[7] = t1;
  } else {
    t1 = $[7];
  }
  return t1;
}
function _temp(x, y) {
  return x - y;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ a: 2, b: 3, c: 1 }],
  sequentialRenders: [
    { a: 2, b: 3, c: 1 },
    { a: 2, b: 3, c: 1 },
    { a: 9, b: 3, c: 1 },
    { a: 2, b: 3, c: 1 },
  ],
};

```
      
### Eval output
(kind: ok) <div>{"items":[3,2,1],"first":3}</div>
<div>{"items":[3,2,1],"first":3}</div>
<div>{"items":[9,3,1],"first":9}</div>
<div>{"items":[3,2,1],"first":3}</div>