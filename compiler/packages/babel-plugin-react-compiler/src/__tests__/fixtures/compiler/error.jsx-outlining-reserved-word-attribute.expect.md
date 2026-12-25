
## Input

```javascript
// @enableJsxOutlining
function Component({arr}) {
  const x = useX();
  return (
    <>
      {arr.map((i, id) => {
        return (
          <Bar key={id} class={x}>
            <Baz i={i} />
          </Bar>
        );
      })}
    </>
  );
}

function Bar({children}) {
  return <>{children}</>;
}

function Baz({i}) {
  return i;
}

function useX() {
  return 'x';
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{arr: ['foo', 'bar']}],
};

```


## Error

```
Found 1 error:

Error: Expected a non-reserved identifier name

`class` is a reserved word in JavaScript and cannot be used as an identifier name.
```
          
      