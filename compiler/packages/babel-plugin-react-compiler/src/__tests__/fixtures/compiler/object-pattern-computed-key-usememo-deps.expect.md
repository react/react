
## Input

```javascript
import {useMemo} from 'react';
import {Stringify} from 'shared-runtime';

function Component({obj, propKey}) {
  const value = useMemo(() => {
    const {[propKey]: v} = obj;
    return [v];
  }, [obj, propKey]);
  return <Stringify value={value} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{obj: {a: 1}, propKey: 'a'}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { useMemo } from "react";
import { Stringify } from "shared-runtime";

function Component(t0) {
  const $ = _c(4);
  const { obj, propKey } = t0;

  const { [propKey]: v } = obj;
  let t1;
  if ($[0] !== v) {
    t1 = [v];
    $[0] = v;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  const value = t1;
  let t2;
  if ($[2] !== value) {
    t2 = <Stringify value={value} />;
    $[2] = value;
    $[3] = t2;
  } else {
    t2 = $[3];
  }
  return t2;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ obj: { a: 1 }, propKey: "a" }],
};

```
      
### Eval output
(kind: ok) <div>{"value":[1]}</div>