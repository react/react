
## Input

```javascript
import {useIdentity} from 'shared-runtime';

function Component(props) {
  const items = [props.a, props.b, props.c];
  useIdentity(items);
  items.sort((a, b) => a - b);
  return items;
}

```


## Error

```
Found 1 error:

Error: This value cannot be modified

Modifying a value previously passed as an argument to a hook is not allowed. Consider moving the modification before calling the hook.

error.invalid-array-sort-after-hook.ts:6:2
  4 |   const items = [props.a, props.b, props.c];
  5 |   useIdentity(items);
> 6 |   items.sort((a, b) => a - b);
    |   ^^^^^ value cannot be modified
  7 |   return items;
  8 | }
  9 |
```
          
      