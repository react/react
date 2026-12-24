
## Input

```javascript
function Component(props) {
  const x = [props.a, props.b];
  <div>{x}</div>;
  x.reverse();
  return x;
}

```


## Error

```
Found 1 error:

Error: This value cannot be modified

Modifying a value used previously in JSX is not allowed. Consider moving the modification before the JSX.

error.invalid-array-reverse-frozen.ts:4:2
  2 |   const x = [props.a, props.b];
  3 |   <div>{x}</div>;
> 4 |   x.reverse();
    |   ^ value cannot be modified
  5 |   return x;
  6 | }
  7 |
```
          
      