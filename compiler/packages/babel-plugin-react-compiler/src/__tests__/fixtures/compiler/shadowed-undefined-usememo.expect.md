
## Input

```javascript
import {useMemo} from 'react';

function Component({undefined, cond}) {
  const x = useMemo(() => {
    if (cond) {
      return;
    }
    return 1;
  }, [cond]);
  return [x === void 0, x, undefined];
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{undefined: 'shadowed', cond: true}],
  sequentialRenders: [
    {undefined: 'shadowed', cond: true},
    {undefined: 'shadowed', cond: false},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { useMemo } from "react";

function Component(t0) {
  const $ = _c(4);
  const { undefined, cond } = t0;
  let t1;
  bb0: {
    if (cond) {
      t1 = void 0;
      break bb0;
    }

    t1 = 1;
  }
  const x = t1;

  const t2 = x === void 0;
  let t3;
  if ($[0] !== t2 || $[1] !== undefined || $[2] !== x) {
    t3 = [t2, x, undefined];
    $[0] = t2;
    $[1] = undefined;
    $[2] = x;
    $[3] = t3;
  } else {
    t3 = $[3];
  }
  return t3;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ undefined: "shadowed", cond: true }],
  sequentialRenders: [
    { undefined: "shadowed", cond: true },
    { undefined: "shadowed", cond: false },
  ],
};

```
      
### Eval output
(kind: ok) [true,null,"shadowed"]
[false,1,"shadowed"]