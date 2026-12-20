
## Input

```javascript
import {useState} from 'react';
import {Stringify} from 'shared-runtime';

// Not React's `useMemoCache`. Calls to it must not be replaced.
function useMemoCache(key) {
  const [cache] = useState({a: 'first', b: 'second'});
  return cache[key];
}

function Component({id}) {
  const value = useMemoCache(id);
  return <Stringify value={value} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{id: 'a'}],
  sequentialRenders: [{id: 'a'}, {id: 'a'}, {id: 'b'}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { useState } from "react";
import { Stringify } from "shared-runtime";

// Not React's `useMemoCache`. Calls to it must not be replaced.
function useMemoCache(key) {
  const $ = _c(1);
  let t0;
  if ($[0] === Symbol.for("react.memo_cache_sentinel")) {
    t0 = { a: "first", b: "second" };
    $[0] = t0;
  } else {
    t0 = $[0];
  }
  const [cache] = useState(t0);
  return cache[key];
}

function Component(t0) {
  const $ = _c(2);
  const { id } = t0;
  const value = useMemoCache(id);
  let t1;
  if ($[0] !== value) {
    t1 = <Stringify value={value} />;
    $[0] = value;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  return t1;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ id: "a" }],
  sequentialRenders: [{ id: "a" }, { id: "a" }, { id: "b" }],
};

```
      
### Eval output
(kind: ok) <div>{"value":"first"}</div>
<div>{"value":"first"}</div>
<div>{"value":"second"}</div>