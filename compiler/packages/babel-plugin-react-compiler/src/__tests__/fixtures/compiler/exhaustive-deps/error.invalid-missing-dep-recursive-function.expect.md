
## Input

```javascript
// @validateExhaustiveMemoizationDependencies
import {useMemo} from 'react';

function Component({n, base}) {
  // `base` is missing. `sum` is local to the callback and must not be reported.
  const total = useMemo(() => {
    function sum(k) {
      return k === 0 ? base : k + sum(k - 1);
    }
    return sum(n);
  }, [n]);
  return <div>{total}</div>;
}

```


## Error

```
Found 1 error:

Error: Found missing memoization dependencies

Missing dependencies can cause a value to update less often than it should, resulting in stale UI.

error.invalid-missing-dep-recursive-function.ts:8:23
   6 |   const total = useMemo(() => {
   7 |     function sum(k) {
>  8 |       return k === 0 ? base : k + sum(k - 1);
     |                        ^^^^ Missing dependency `base`
   9 |     }
  10 |     return sum(n);
  11 |   }, [n]);

Inferred dependencies: `[base, n]`
```
          
      