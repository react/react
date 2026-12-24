
## Input

```javascript
// @outputMode:"ssr"
import {useCallback} from 'react';

function Component() {
  const onDone = useCallback(showToast, []);
  // Constant propagation makes the declaration below unreachable
  const done = true;
  if (done) {
    return <div>{onDone()}</div>;
  }

  function showToast() {
    return 'done';
  }
  return null;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```


## Error

```
Found 1 error:

Todo: Support functions with unreachable code that may contain hoisted declarations

error.todo-hoisted-function-after-constant-folded-return.ts:12:2
  10 |   }
  11 |
> 12 |   function showToast() {
     |   ^^^^^^^^^^^^^^^^^^^^^^
> 13 |     return 'done';
     | ^^^^^^^^^^^^^^^^^^
> 14 |   }
     | ^^^^ Support functions with unreachable code that may contain hoisted declarations
  15 |   return null;
  16 | }
  17 |
```
          
      