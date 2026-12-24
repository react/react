
## Input

```javascript
import {Stringify} from 'shared-runtime';

function Component({kind}) {
  // `showToast` is hoisted, but every case returns, so its declaration is unreachable
  const onDone = showToast;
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

error.todo-hoisted-function-declaration-after-exhaustive-switch.ts:13:2
  11 |   }
  12 |
> 13 |   function showToast() {
     |   ^^^^^^^^^^^^^^^^^^^^^^
> 14 |     console.log('done');
     | ^^^^^^^^^^^^^^^^^^^^^^^^
> 15 |   }
     | ^^^^ Support functions with unreachable code that may contain hoisted declarations
  16 | }
  17 |
  18 | export const FIXTURE_ENTRYPOINT = {
```
          
      