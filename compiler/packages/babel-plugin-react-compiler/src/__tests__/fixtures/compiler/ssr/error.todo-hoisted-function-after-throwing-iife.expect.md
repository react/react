
## Input

```javascript
// @outputMode:"ssr"
import {useCallback} from 'react';

function Component() {
  const onDone = useCallback(showToast, []);
  // Inlining the IIFE makes the declaration below unreachable
  const value = (() => {
    throw new Error('expected render error');
  })();
  function showToast() {
    return 'done';
  }
  return (
    <div>
      {value} {onDone()}
    </div>
  );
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

error.todo-hoisted-function-after-throwing-iife.ts:10:2
   8 |     throw new Error('expected render error');
   9 |   })();
> 10 |   function showToast() {
     |   ^^^^^^^^^^^^^^^^^^^^^^
> 11 |     return 'done';
     | ^^^^^^^^^^^^^^^^^^
> 12 |   }
     | ^^^^ Support functions with unreachable code that may contain hoisted declarations
  13 |   return (
  14 |     <div>
  15 |       {value} {onDone()}
```
          
      