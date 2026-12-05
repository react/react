
## Input

```javascript
function component(a, b) {
  // we don't handle generators at all so this test isn't
  // useful for now, but adding this test in case we do
  // add support for generators in the future.
  let x = useMemo(function* () {
    yield a;
  }, []);
  return x;
}

```


## Error

```
Found 2 errors:

Error: useMemo() callbacks may not be async or generator functions

useMemo() callbacks are called once and must synchronously return a value.

error.useMemo-callback-generator.ts:5:18
   3 |   // useful for now, but adding this test in case we do
   4 |   // add support for generators in the future.
>  5 |   let x = useMemo(function* () {
     |                   ^^^^^^^^^^^^^^
>  6 |     yield a;
     | ^^^^^^^^^^^^
>  7 |   }, []);
     | ^^^^ Async and generator functions are not supported
   8 |   return x;
   9 | }
  10 |

Error: Found missing memoization dependencies

Missing dependencies can cause a value to update less often than it should, resulting in stale UI.

error.useMemo-callback-generator.ts:6:10
  4 |   // add support for generators in the future.
  5 |   let x = useMemo(function* () {
> 6 |     yield a;
    |           ^ Missing dependency `a`
  7 |   }, []);
  8 |   return x;
  9 | }

Inferred dependencies: `[a]`
```
          
      
