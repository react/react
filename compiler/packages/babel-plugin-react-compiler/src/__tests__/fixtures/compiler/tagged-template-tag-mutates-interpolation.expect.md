
## Input

```javascript
// @compilationMode:"infer"
function tag(strings, obj, label) {
  obj.count = (obj.count ?? 0) + 1;
  return strings[0] + obj.count + strings[1] + label;
}

function Component({a, label}) {
  const obj = {a};
  const text = tag`count ${obj} ${label}`;
  return (
    <div>
      {text} {obj.count}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{a: 1, label: 'x'}],
  sequentialRenders: [
    {a: 1, label: 'x'},
    {a: 1, label: 'y'},
    {a: 1, label: 'z'},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // @compilationMode:"infer"
function tag(strings, obj, label) {
  obj.count = (obj.count ?? 0) + 1;
  return strings[0] + obj.count + strings[1] + label;
}

function Component(t0) {
  const $ = _c(7);
  const { a, label } = t0;
  let obj;
  let t1;
  if ($[0] !== a || $[1] !== label) {
    obj = { a };
    t1 = tag`count ${obj} ${label}`;
    $[0] = a;
    $[1] = label;
    $[2] = obj;
    $[3] = t1;
  } else {
    obj = $[2];
    t1 = $[3];
  }
  const text = t1;
  let t2;
  if ($[4] !== obj.count || $[5] !== text) {
    t2 = (
      <div>
        {text} {obj.count}
      </div>
    );
    $[4] = obj.count;
    $[5] = text;
    $[6] = t2;
  } else {
    t2 = $[6];
  }
  return t2;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ a: 1, label: "x" }],
  sequentialRenders: [
    { a: 1, label: "x" },
    { a: 1, label: "y" },
    { a: 1, label: "z" },
  ],
};

```
      
### Eval output
(kind: ok) <div>count 1 x 1</div>
<div>count 1 y 1</div>
<div>count 1 z 1</div>