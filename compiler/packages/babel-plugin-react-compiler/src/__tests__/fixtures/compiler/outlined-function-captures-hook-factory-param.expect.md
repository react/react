
## Input

```javascript
// @compilationMode:"infer"
import {Stringify} from 'shared-runtime';

// Shadowed by the factory's parameter: outlining the callbacks below would
// silently read this binding instead of throwing a ReferenceError.
const config = 'module';

function createHook(config) {
  return function useInternalHook(items) {
    'use memo';
    const direct = items.map(item => [item, config]);
    const nested = items.map(item => [item].map(x => [x, config]));
    return {direct, nested};
  };
}

const useCreatedHook = createHook('factory');

function Component({items}) {
  return <Stringify result={useCreatedHook(items)} moduleConfig={config} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: [1, 2]}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // @compilationMode:"infer"
import { Stringify } from "shared-runtime";

// Shadowed by the factory's parameter: outlining the callbacks below would
// silently read this binding instead of throwing a ReferenceError.
const config = "module";

function createHook(config) {
  return function useInternalHook(items) {
    "use memo";
    const $ = _c(9);
    let t0;
    if ($[0] !== items) {
      let t1;
      if ($[2] === Symbol.for("react.memo_cache_sentinel")) {
        t1 = (item) => [item, config];
        $[2] = t1;
      } else {
        t1 = $[2];
      }
      t0 = items.map(t1);
      $[0] = items;
      $[1] = t0;
    } else {
      t0 = $[1];
    }
    const direct = t0;
    let t1;
    if ($[3] !== items) {
      let t2;
      if ($[5] === Symbol.for("react.memo_cache_sentinel")) {
        t2 = (item_0) => [item_0].map((x) => [x, config]);
        $[5] = t2;
      } else {
        t2 = $[5];
      }
      t1 = items.map(t2);
      $[3] = items;
      $[4] = t1;
    } else {
      t1 = $[4];
    }
    const nested = t1;
    let t2;
    if ($[6] !== direct || $[7] !== nested) {
      t2 = { direct, nested };
      $[6] = direct;
      $[7] = nested;
      $[8] = t2;
    } else {
      t2 = $[8];
    }
    return t2;
  };
}

const useCreatedHook = createHook("factory");

function Component(t0) {
  const $ = _c(2);
  const { items } = t0;
  const t1 = useCreatedHook(items);
  let t2;
  if ($[0] !== t1) {
    t2 = <Stringify result={t1} moduleConfig={config} />;
    $[0] = t1;
    $[1] = t2;
  } else {
    t2 = $[1];
  }
  return t2;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ items: [1, 2] }],
};

```
      
### Eval output
(kind: ok) <div>{"result":{"direct":[[1,"factory"],[2,"factory"]],"nested":[[[1,"factory"]],[[2,"factory"]]]},"moduleConfig":"module"}</div>