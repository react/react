
## Input

```javascript
// @validateExhaustiveMemoizationDependencies:false
function Component(props) {
  if (props.cond) {
    const x = useFoo(); /* eslint-disable-line react-hooks/rules-of-hooks */
    return <div>{x}</div>;
  }
  return null;
}

```


## Error

```
Found 1 error:

Error: React Compiler has skipped optimizing this component because one or more React ESLint rules were disabled

React Compiler only works when your components follow all the rules of React, disabling them may result in unexpected or incorrect behavior. Found suppression `eslint-disable-line react-hooks/rules-of-hooks`.

error.sketchy-code-eslint-disable-line.ts:4:24
  2 | function Component(props) {
  3 |   if (props.cond) {
> 4 |     const x = useFoo(); /* eslint-disable-line react-hooks/rules-of-hooks */
    |                         ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ Found React rule suppression
  5 |     return <div>{x}</div>;
  6 |   }
```
          
      