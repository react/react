
## Input

```javascript
import {Stringify} from 'shared-runtime';

function Component({obj, propKey}) {
  const {[propKey]: value, ...rest} = obj;
  return <Stringify value={value} rest={rest} />;
}

const obj = {a: 1, b: 2};

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{obj, propKey: 'a'}],
  sequentialRenders: [
    {obj, propKey: 'a'},
    {obj, propKey: 'a'},
    {obj, propKey: 'b'},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { Stringify } from "shared-runtime";

function Component(t0) {
  const $ = _c(7);
  const { obj, propKey } = t0;
  let rest;
  let value;
  if ($[0] !== obj || $[1] !== propKey) {
    ({ [propKey]: value, ...rest } = obj);
    $[0] = obj;
    $[1] = propKey;
    $[2] = rest;
    $[3] = value;
  } else {
    rest = $[2];
    value = $[3];
  }
  let t1;
  if ($[4] !== rest || $[5] !== value) {
    t1 = <Stringify value={value} rest={rest} />;
    $[4] = rest;
    $[5] = value;
    $[6] = t1;
  } else {
    t1 = $[6];
  }
  return t1;
}

const obj = { a: 1, b: 2 };

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ obj, propKey: "a" }],
  sequentialRenders: [
    { obj, propKey: "a" },
    { obj, propKey: "a" },
    { obj, propKey: "b" },
  ],
};

```
      
### Eval output
(kind: ok) <div>{"value":1,"rest":{"b":2}}</div>
<div>{"value":1,"rest":{"b":2}}</div>
<div>{"value":2,"rest":{"a":1}}</div>