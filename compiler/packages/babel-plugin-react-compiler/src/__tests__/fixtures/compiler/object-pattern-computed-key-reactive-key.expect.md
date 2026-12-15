
## Input

```javascript
import {Stringify} from 'shared-runtime';

const COLORS = {primary: 'blue', secondary: 'green'};

function Component({variant}) {
  const {[variant]: color} = COLORS;
  return <Stringify color={color} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{variant: 'primary'}],
  sequentialRenders: [
    {variant: 'primary'},
    {variant: 'primary'},
    {variant: 'secondary'},
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { Stringify } from "shared-runtime";

const COLORS = { primary: "blue", secondary: "green" };

function Component(t0) {
  const $ = _c(2);
  const { variant } = t0;
  const { [variant]: color } = COLORS;
  let t1;
  if ($[0] !== color) {
    t1 = <Stringify color={color} />;
    $[0] = color;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  return t1;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ variant: "primary" }],
  sequentialRenders: [
    { variant: "primary" },
    { variant: "primary" },
    { variant: "secondary" },
  ],
};

```
      
### Eval output
(kind: ok) <div>{"color":"blue"}</div>
<div>{"color":"blue"}</div>
<div>{"color":"green"}</div>