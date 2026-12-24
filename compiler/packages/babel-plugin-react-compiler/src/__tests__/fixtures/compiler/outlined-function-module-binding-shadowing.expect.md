
## Input

```javascript
const index_0 = {
  format(item, index) {
    return `${index}: ${item}`;
  },
};

function Component({index, items}) {
  return (
    <div>
      {index}
      {items.map((item, index) => (
        <span key={item}>{index_0.format(item, index)}</span>
      ))}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{index: 2, items: ['a', 'b']}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
const index_0 = {
  format(item, index) {
    return `${index}: ${item}`;
  },
};

function Component(t0) {
  const $ = _c(5);
  const { index, items } = t0;
  let t1;
  if ($[0] !== items) {
    t1 = items.map(_temp);
    $[0] = items;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  let t2;
  if ($[2] !== index || $[3] !== t1) {
    t2 = (
      <div>
        {index}
        {t1}
      </div>
    );
    $[2] = index;
    $[3] = t1;
    $[4] = t2;
  } else {
    t2 = $[4];
  }
  return t2;
}
function _temp(item, index_1) {
  return <span key={item}>{index_0.format(item, index_1)}</span>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ index: 2, items: ["a", "b"] }],
};

```
      
### Eval output
(kind: ok) <div>2<span>0: a</span><span>1: b</span></div>