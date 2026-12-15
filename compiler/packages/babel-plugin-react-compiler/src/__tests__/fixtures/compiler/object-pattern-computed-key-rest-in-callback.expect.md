
## Input

```javascript
import {useState} from 'react';
import {Stringify} from 'shared-runtime';

function useObjectState() {
  const [state, setState] = useState({a: 1});
  const set = (key, value) => setState(old => ({...old, [key]: value}));
  const remove = key =>
    setState(old => {
      const {[key]: _removed, ...rest} = old;
      return rest;
    });
  return {state, set, remove};
}

function Component() {
  const {state, set, remove} = useObjectState();
  return <Stringify state={state} set={set} remove={remove} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { useState } from "react";
import { Stringify } from "shared-runtime";

function useObjectState() {
  const $ = _c(5);
  let t0;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    t0 = { a: 1 };
    $[0] = t0;
  } else {
    t0 = $[0];
  }
  const [state, setState] = useState(t0);
  let t1;
  if ($[1] === Symbol.for("react.memo_cache_sentinel")) {
    t1 = (key, value) => setState((old) => ({ ...old, [key]: value }));
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  const set = t1;
  let t2;
  if ($[2] === Symbol.for("react.memo_cache_sentinel")) {
    t2 = (key_0) =>
      setState((old_0) => {
        const { [key_0]: _removed, ...rest } = old_0;
        return rest;
      });
    $[2] = t2;
  } else {
    t2 = $[2];
  }
  const remove = t2;
  let t3;
  if ($[3] !== state) {
    t3 = { state, set, remove };
    $[3] = state;
    $[4] = t3;
  } else {
    t3 = $[4];
  }
  return t3;
}

function Component() {
  const $ = _c(4);
  const { state, set, remove } = useObjectState();
  let t0;
  if ($[0] !== remove || $[1] !== set || $[2] !== state) {
    t0 = <Stringify state={state} set={set} remove={remove} />;
    $[0] = remove;
    $[1] = set;
    $[2] = state;
    $[3] = t0;
  } else {
    t0 = $[3];
  }
  return t0;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>{"state":{"a":1},"set":"[[ function params=2 ]]","remove":"[[ function params=1 ]]"}</div>