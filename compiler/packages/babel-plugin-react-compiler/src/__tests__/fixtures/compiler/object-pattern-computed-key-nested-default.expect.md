
## Input

```javascript
import {Stringify} from 'shared-runtime';

function Component({obj, outer, inner}) {
  const {
    [outer]: {[inner]: value = 'default'},
  } = obj;
  let other;
  ({[inner + '2']: other} = obj[outer]);
  return <Stringify value={value} other={other} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{obj: {x: {y: 'y', y2: 'y2'}}, outer: 'x', inner: 'y'}],
  sequentialRenders: [
    {obj: {x: {y: 'y', y2: 'y2'}}, outer: 'x', inner: 'y'},
    {obj: {x: {y: 'y', y2: 'y2'}}, outer: 'x', inner: 'z'},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { Stringify } from "shared-runtime";

function Component(t0) {
  const $ = _c(3);
  const { obj, outer, inner } = t0;
  const { [outer]: t1 } = obj;
  const { [inner]: t2 } = t1;
  const value = t2 === undefined ? "default" : t2;
  let other;
  ({ [inner + "2"]: other } = obj[outer]);
  let t3;
  if ($[0] !== other || $[1] !== value) {
    t3 = <Stringify value={value} other={other} />;
    $[0] = other;
    $[1] = value;
    $[2] = t3;
  } else {
    t3 = $[2];
  }
  return t3;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ obj: { x: { y: "y", y2: "y2" } }, outer: "x", inner: "y" }],
  sequentialRenders: [
    { obj: { x: { y: "y", y2: "y2" } }, outer: "x", inner: "y" },
    { obj: { x: { y: "y", y2: "y2" } }, outer: "x", inner: "z" },
  ],
};

```
      
### Eval output
(kind: ok) <div>{"value":"y","other":"y2"}</div>
<div>{"value":"default"}</div>