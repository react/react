
## Input

```javascript
// @enableResetCacheOnSourceFileChanges
import {Stringify} from 'shared-runtime';

const Symbol = '<symbol>';

function Component({cond, text}) {
  const items = [];
  if (cond) {
    items.push(text);
    return <Stringify items={items} />;
  }
  return (
    <div>
      <span>static</span>
      {Symbol + text}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{cond: true, text: 'a'}],
  sequentialRenders: [
    {cond: true, text: 'a'},
    {cond: true, text: 'a'},
    {cond: false, text: 'a'},
    {cond: false, text: 'b'},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // @enableResetCacheOnSourceFileChanges
import { Stringify } from "shared-runtime";

const Symbol = "<symbol>";

function Component(t0) {
  const $ = _c(9);
  if (
    $[0] !== "60f30ce05f21461411d1321ca122e96208a5b5fa3122ff13122c11fb61861c38"
  ) {
    for (let $i = 0; $i < 9; $i += 1) {
      $[$i] = globalThis.Symbol.for("react.memo_cache_sentinel");
    }
    $[0] = "60f30ce05f21461411d1321ca122e96208a5b5fa3122ff13122c11fb61861c38";
  }
  const { cond, text } = t0;
  let t1;
  if ($[1] !== cond || $[2] !== text) {
    t1 = globalThis.Symbol.for("react.early_return_sentinel");
    bb0: {
      const items = [];
      if (cond) {
        items.push(text);
        let t2;
        if ($[4] !== items) {
          t2 = <Stringify items={items} />;
          $[4] = items;
          $[5] = t2;
        } else {
          t2 = $[5];
        }
        t1 = t2;
        break bb0;
      }
    }
    $[1] = cond;
    $[2] = text;
    $[3] = t1;
  } else {
    t1 = $[3];
  }
  if (t1 !== globalThis.Symbol.for("react.early_return_sentinel")) {
    return t1;
  }
  let t2;
  if ($[6] === globalThis.Symbol.for("react.memo_cache_sentinel")) {
    t2 = <span>static</span>;
    $[6] = t2;
  } else {
    t2 = $[6];
  }
  const t3 = Symbol + text;
  let t4;
  if ($[7] !== t3) {
    t4 = (
      <div>
        {t2}
        {t3}
      </div>
    );
    $[7] = t3;
    $[8] = t4;
  } else {
    t4 = $[8];
  }
  return t4;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ cond: true, text: "a" }],
  sequentialRenders: [
    { cond: true, text: "a" },
    { cond: true, text: "a" },
    { cond: false, text: "a" },
    { cond: false, text: "b" },
  ],
};

```
      
### Eval output
(kind: ok) <div>{"items":["a"]}</div>
<div>{"items":["a"]}</div>
<div><span>static</span>&lt;symbol&gt;a</div>
<div><span>static</span>&lt;symbol&gt;b</div>