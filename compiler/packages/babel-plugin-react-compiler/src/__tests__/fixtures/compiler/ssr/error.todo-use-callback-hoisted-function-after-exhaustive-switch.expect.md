
## Input

```javascript
// @outputMode:"ssr"
import {useCallback} from 'react';
import {useIdentity, Stringify} from 'shared-runtime';

function Component({kind}) {
  useIdentity(null);
  // SSR mode keeps useCallback, so it does not reject a callback that is not an inline function
  const onDone = useCallback(showToast, []);
  switch (kind) {
    case 'a':
      return <Stringify onDone={onDone} />;
    default:
      return null;
  }

  function showToast() {
    console.log('done');
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{kind: 'a'}],
};

```


## Error

```
Found 1 error:

Todo: Support functions with unreachable code that may contain hoisted declarations

error.todo-use-callback-hoisted-function-after-exhaustive-switch.ts:16:2
  14 |   }
  15 |
> 16 |   function showToast() {
     |   ^^^^^^^^^^^^^^^^^^^^^^
> 17 |     console.log('done');
     | ^^^^^^^^^^^^^^^^^^^^^^^^
> 18 |   }
     | ^^^^ Support functions with unreachable code that may contain hoisted declarations
  19 | }
  20 |
  21 | export const FIXTURE_ENTRYPOINT = {
```
          
      