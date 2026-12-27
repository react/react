
## Input

```javascript
function Component({value}) {
  try {
    return value.history?.at(-1);
  } catch {
    return null;
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{value: {history: ['first', 'last']}}],
  sequentialRenders: [
    {value: {history: ['first', 'last']}},
    {value: {history: ['first', 'last']}},
    {value: {history: ['only']}},
    {value: {history: []}},
    {value: {history: null}},
    {value: null},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(t0) {
  const $ = _c(2);
  const { value } = t0;
  try {
    let t1;
    if ($[0] !== value) {
      t1 = value.history?.at(-1);
      $[0] = value;
      $[1] = t1;
    } else {
      t1 = $[1];
    }
    return t1;
  } catch {
    return null;
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ value: { history: ["first", "last"] } }],
  sequentialRenders: [
    { value: { history: ["first", "last"] } },
    { value: { history: ["first", "last"] } },
    { value: { history: ["only"] } },
    { value: { history: [] } },
    { value: { history: null } },
    { value: null },
  ],
};

```
      
### Eval output
(kind: ok) "last"
"last"
"only"


null