
## Input

```javascript
function Component(props) {
  const x = [props.a, props.b];
  <div>{x}</div>;
  x.splice(0, 1);
  x.shift();
  x.unshift(props.c);
  x.fill(props.d);
  x.copyWithin(0, 1);
  return x;
}

```


## Error

```
Found 5 errors:

Error: This value cannot be modified

Modifying a value used previously in JSX is not allowed. Consider moving the modification before the JSX.

error.invalid-array-in-place-mutators-frozen.ts:4:2
  2 |   const x = [props.a, props.b];
  3 |   <div>{x}</div>;
> 4 |   x.splice(0, 1);
    |   ^ value cannot be modified
  5 |   x.shift();
  6 |   x.unshift(props.c);
  7 |   x.fill(props.d);

Error: This value cannot be modified

Modifying a value used previously in JSX is not allowed. Consider moving the modification before the JSX.

error.invalid-array-in-place-mutators-frozen.ts:5:2
  3 |   <div>{x}</div>;
  4 |   x.splice(0, 1);
> 5 |   x.shift();
    |   ^ value cannot be modified
  6 |   x.unshift(props.c);
  7 |   x.fill(props.d);
  8 |   x.copyWithin(0, 1);

Error: This value cannot be modified

Modifying a value used previously in JSX is not allowed. Consider moving the modification before the JSX.

error.invalid-array-in-place-mutators-frozen.ts:6:2
  4 |   x.splice(0, 1);
  5 |   x.shift();
> 6 |   x.unshift(props.c);
    |   ^ value cannot be modified
  7 |   x.fill(props.d);
  8 |   x.copyWithin(0, 1);
  9 |   return x;

Error: This value cannot be modified

Modifying a value used previously in JSX is not allowed. Consider moving the modification before the JSX.

error.invalid-array-in-place-mutators-frozen.ts:7:2
   5 |   x.shift();
   6 |   x.unshift(props.c);
>  7 |   x.fill(props.d);
     |   ^ value cannot be modified
   8 |   x.copyWithin(0, 1);
   9 |   return x;
  10 | }

Error: This value cannot be modified

Modifying a value used previously in JSX is not allowed. Consider moving the modification before the JSX.

error.invalid-array-in-place-mutators-frozen.ts:8:2
   6 |   x.unshift(props.c);
   7 |   x.fill(props.d);
>  8 |   x.copyWithin(0, 1);
     |   ^ value cannot be modified
   9 |   return x;
  10 | }
  11 |
```
          
      