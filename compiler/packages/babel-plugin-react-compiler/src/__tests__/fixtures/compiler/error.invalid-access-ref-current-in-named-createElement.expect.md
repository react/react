
## Input

```javascript
// @validateRefAccessDuringRender
import {createElement, useRef} from 'react';

function Component() {
  const ref = useRef(null);
  return createElement('canvas', {ref: ref.current});
}

```


## Error

```
Found 2 errors:

Error: Cannot access refs during render

React refs are values that are not needed for rendering. Refs should only be accessed outside of render, such as in event handlers or effects. Accessing a ref value (the `current` property) during render can cause your component not to update as expected (https://react.dev/reference/react/useRef).

error.invalid-access-ref-current-in-named-createElement.ts:6:39
  4 | function Component() {
  5 |   const ref = useRef(null);
> 6 |   return createElement('canvas', {ref: ref.current});
    |                                        ^^^^^^^^^^^ Cannot access ref value during render
  7 | }
  8 |

Error: Cannot access refs during render

React refs are values that are not needed for rendering. Refs should only be accessed outside of render, such as in event handlers or effects. Accessing a ref value (the `current` property) during render can cause your component not to update as expected (https://react.dev/reference/react/useRef).

error.invalid-access-ref-current-in-named-createElement.ts:6:39
  4 | function Component() {
  5 |   const ref = useRef(null);
> 6 |   return createElement('canvas', {ref: ref.current});
    |                                        ^^^^^^^^^^^ Cannot access ref value during render
  7 | }
  8 |
```
          
      