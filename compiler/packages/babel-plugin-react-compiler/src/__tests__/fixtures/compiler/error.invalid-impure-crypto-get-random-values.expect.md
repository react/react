
## Input

```javascript
// @validateNoImpureFunctionsInRender

function Component() {
  const values = crypto.getRandomValues(new Uint32Array(1));
  return <Foo values={values} />;
}

```


## Error

```
Found 1 error:

Error: Cannot call impure function during render

`crypto.getRandomValues` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

error.invalid-impure-crypto-get-random-values.ts:4:17
  2 |
  3 | function Component() {
> 4 |   const values = crypto.getRandomValues(new Uint32Array(1));
    |                  ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ Cannot call impure function
  5 |   return <Foo values={values} />;
  6 | }
  7 |
```
          
      