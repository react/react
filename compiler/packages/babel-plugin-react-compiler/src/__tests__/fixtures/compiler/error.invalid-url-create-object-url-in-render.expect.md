
## Input

```javascript
// @validateNoImpureFunctionsInRender
import {useMemo} from 'react';

function Component({file}) {
  const url = URL.createObjectURL(file);
  const memoUrl = useMemo(() => URL.createObjectURL(file), [file]);
  return <Foo url={url} memoUrl={memoUrl} />;
}

```


## Error

```
Found 2 errors:

Error: Cannot call impure function during render

`URL.createObjectURL` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

error.invalid-url-create-object-url-in-render.ts:5:14
  3 |
  4 | function Component({file}) {
> 5 |   const url = URL.createObjectURL(file);
    |               ^^^^^^^^^^^^^^^^^^^^^^^^^ Cannot call impure function
  6 |   const memoUrl = useMemo(() => URL.createObjectURL(file), [file]);
  7 |   return <Foo url={url} memoUrl={memoUrl} />;
  8 | }

Error: Cannot call impure function during render

`URL.createObjectURL` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

error.invalid-url-create-object-url-in-render.ts:6:32
  4 | function Component({file}) {
  5 |   const url = URL.createObjectURL(file);
> 6 |   const memoUrl = useMemo(() => URL.createObjectURL(file), [file]);
    |                                 ^^^^^^^^^^^^^^^^^^^^^^^^^ Cannot call impure function
  7 |   return <Foo url={url} memoUrl={memoUrl} />;
  8 | }
  9 |
```
          
      