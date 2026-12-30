
## Input

```javascript
import {Stringify} from 'shared-runtime';

function Component({name, value}) {
  const object = {
    [`get-${name}`]() {
      return value;
    },
  };
  return (
    <Stringify keys={Object.keys(object)} result={object[`get-${name}`]()} />
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{name: 'first', value: 1}],
  sequentialRenders: [
    {name: 'first', value: 1},
    {name: 'second', value: 1},
    {name: 'second', value: 2},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { Stringify } from "shared-runtime";

function Component(t0) {
  const $ = _c(3);
  const { name, value } = t0;
  let t1;
  if ($[0] !== name || $[1] !== value) {
    const object = {
      [`get-${name}`]() {
        return value;
      },
    };
    t1 = (
      <Stringify keys={Object.keys(object)} result={object[`get-${name}`]()} />
    );
    $[0] = name;
    $[1] = value;
    $[2] = t1;
  } else {
    t1 = $[2];
  }
  return t1;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ name: "first", value: 1 }],
  sequentialRenders: [
    { name: "first", value: 1 },
    { name: "second", value: 1 },
    { name: "second", value: 2 },
  ],
};

```
      
### Eval output
(kind: ok) <div>{"keys":["get-first"],"result":1}</div>
<div>{"keys":["get-second"],"result":1}</div>
<div>{"keys":["get-second"],"result":2}</div>