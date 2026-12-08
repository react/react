
## Input

```javascript
// @validateNoImpureFunctionsInRender @enableNewMutationAliasingModel

import {useMemo} from 'react';

function Component() {
  const id = crypto.randomUUID();
  const memoizedId = useMemo(() => crypto.randomUUID(), []);
  return <div id={id}>{memoizedId}</div>;
}

```


## Error

```
Found 2 errors:

Error: Cannot call impure function during render

`crypto.randomUUID` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

error.invalid-crypto-randomuuid-in-render.ts:6:13
  4 |
  5 | function Component() {
> 6 |   const id = crypto.randomUUID();
    |              ^^^^^^^^^^^^^^^^^^^ Cannot call impure function
  7 |   const memoizedId = useMemo(() => crypto.randomUUID(), []);
  8 |   return <div id={id}>{memoizedId}</div>;
  9 | }

Error: Cannot call impure function during render

`crypto.randomUUID` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

error.invalid-crypto-randomuuid-in-render.ts:7:35
   5 | function Component() {
   6 |   const id = crypto.randomUUID();
>  7 |   const memoizedId = useMemo(() => crypto.randomUUID(), []);
     |                                    ^^^^^^^^^^^^^^^^^^^ Cannot call impure function
   8 |   return <div id={id}>{memoizedId}</div>;
   9 | }
  10 |
```
          
      