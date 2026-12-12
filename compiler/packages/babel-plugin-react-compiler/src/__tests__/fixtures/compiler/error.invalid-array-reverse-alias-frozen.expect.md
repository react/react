
## Input

```javascript
function Component(props) {
  const x = [props.a, props.b];
  const y = x.reverse();
  <div>{y}</div>;
  x.push(props.c);
  return x;
}

```


## Error

```
Found 1 error:

Error: This value cannot be modified

Modifying a value used previously in JSX is not allowed. Consider moving the modification before the JSX.

error.invalid-array-reverse-alias-frozen.ts:5:2
  3 |   const y = x.reverse();
  4 |   <div>{y}</div>;
> 5 |   x.push(props.c);
    |   ^ value cannot be modified
  6 |   return x;
  7 | }
  8 |
```
          
      