
## Input

```javascript
function Component({label, items}) {
  if (!label) {
    label = 'default';
  }
  return (
    <ul>
      {items.map(item => (
        <li key={item}>
          {label}: {item}
        </li>
      ))}
    </ul>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{label: '', items: [1, 2]}],
  sequentialRenders: [
    {label: '', items: [1, 2]},
    {label: 'custom', items: [1, 2]},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(t0) {
  const $ = _c(10);
  let items;
  let label;
  if ($[0] !== t0) {
    const { label: t1, items: t2 } = t0;
    items = t2;
    label = t1;
    if (!label) {
      label = "default";
    }
    $[0] = t0;
    $[1] = items;
    $[2] = label;
  } else {
    items = $[1];
    label = $[2];
  }
  let t1;
  if ($[3] !== items || $[4] !== label) {
    let t2;
    if ($[6] !== label) {
      t2 = (item) => (
        <li key={item}>
          {label}: {item}
        </li>
      );
      $[6] = label;
      $[7] = t2;
    } else {
      t2 = $[7];
    }
    t1 = items.map(t2);
    $[3] = items;
    $[4] = label;
    $[5] = t1;
  } else {
    t1 = $[5];
  }
  let t2;
  if ($[8] !== t1) {
    t2 = <ul>{t1}</ul>;
    $[8] = t1;
    $[9] = t2;
  } else {
    t2 = $[9];
  }
  return t2;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ label: "", items: [1, 2] }],
  sequentialRenders: [
    { label: "", items: [1, 2] },
    { label: "custom", items: [1, 2] },
  ],
};

```
      
### Eval output
(kind: ok) <ul><li>default: 1</li><li>default: 2</li></ul>
<ul><li>custom: 1</li><li>custom: 2</li></ul>