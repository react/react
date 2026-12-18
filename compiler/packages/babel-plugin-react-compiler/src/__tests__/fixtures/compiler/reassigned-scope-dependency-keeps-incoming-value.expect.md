
## Input

```javascript
function Component({start}) {
  let i = start;
  const labels = [];
  labels.push(`item ${i}`);
  i = i + 1;
  labels.push(`item ${i}`);
  return <div>{labels.join(', ')}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{start: 1}],
  sequentialRenders: [{start: 1}, {start: 2}, {start: 3}, {start: 1}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(t0) {
  const $ = _c(5);
  const { start } = t0;
  let i = start;
  let labels;
  if ($[0] !== i) {
    const $0 = i;
    labels = [];
    labels.push(`item ${i}`);
    i = i + 1;
    labels.push(`item ${i}`);
    $[0] = $0;
    $[1] = labels;
    $[2] = i;
  } else {
    labels = $[1];
    i = $[2];
  }
  const t1 = labels.join(", ");
  let t2;
  if ($[3] !== t1) {
    t2 = <div>{t1}</div>;
    $[3] = t1;
    $[4] = t2;
  } else {
    t2 = $[4];
  }
  return t2;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ start: 1 }],
  sequentialRenders: [{ start: 1 }, { start: 2 }, { start: 3 }, { start: 1 }],
};

```
      
### Eval output
(kind: ok) <div>item 1, item 2</div>
<div>item 2, item 3</div>
<div>item 3, item 4</div>
<div>item 1, item 2</div>