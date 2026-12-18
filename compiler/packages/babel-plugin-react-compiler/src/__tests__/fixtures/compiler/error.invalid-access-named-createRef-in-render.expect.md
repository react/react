
## Input

```javascript
// @validateRefAccessDuringRender
import {createRef} from 'react';

function Component() {
  const box = createRef();
  return box.current;
}

```


## Error

```
Found 1 error:

Error: Cannot access refs during render

React refs are values that are not needed for rendering. Refs should only be accessed outside of render, such as in event handlers or effects. Accessing a ref value (the `current` property) during render can cause your component not to update as expected (https://react.dev/reference/react/useRef).

error.invalid-access-named-createRef-in-render.ts:6:9
  4 | function Component() {
  5 |   const box = createRef();
> 6 |   return box.current;
    |          ^^^^^^^^^^^ Cannot access ref value during render
  7 | }
  8 |
```
          
      