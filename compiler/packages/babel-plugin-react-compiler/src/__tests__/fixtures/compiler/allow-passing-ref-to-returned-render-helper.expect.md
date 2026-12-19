
## Input

```javascript
// @validateRefAccessDuringRender
import * as React from 'react';

const PolymorphicComponent = React.forwardRef(function PolymorphicComponent(
  {as, render, ...rest},
  ref
) {
  if (render) {
    const rendered = render({ref, ...rest});
    if (rendered) {
      return rendered;
    }
  }
  const Element = as || 'div';
  return <Element ref={ref} {...rest} />;
});

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // @validateRefAccessDuringRender
import * as React from "react";

const PolymorphicComponent = React.forwardRef(
  function PolymorphicComponent(t0, ref) {
    const $ = _c(9);
    let as;
    let rest;
    let t1;
    if ($[0] !== ref || $[1] !== t0) {
      t1 = Symbol.for("react.early_return_sentinel");
      bb0: {
        const { as: t2, render, ...t3 } = t0;
        as = t2;
        rest = t3;
        if (render) {
          const rendered = render({ ref, ...rest });
          if (rendered) {
            t1 = rendered;
            break bb0;
          }
        }
      }
      $[0] = ref;
      $[1] = t0;
      $[2] = as;
      $[3] = rest;
      $[4] = t1;
    } else {
      as = $[2];
      rest = $[3];
      t1 = $[4];
    }
    if (t1 !== Symbol.for("react.early_return_sentinel")) {
      return t1;
    }

    const Element = as || "div";
    let t2;
    if ($[5] !== Element || $[6] !== ref || $[7] !== rest) {
      t2 = <Element ref={ref} {...rest} />;
      $[5] = Element;
      $[6] = ref;
      $[7] = rest;
      $[8] = t2;
    } else {
      t2 = $[8];
    }
    return t2;
  },
);

```
      
### Eval output
(kind: exception) Fixture not implemented