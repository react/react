
## Input

```javascript
function Component(props) {
  const computedKey = props.key;
  const {[computedKey]: x} = props.val;

  return x;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{key: 'a', val: {a: 'hello'}}],
};

```

## Code

```javascript
function Component(props) {
  const computedKey = props.key;
  const { [computedKey]: x } = props.val;

  return x;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ key: "a", val: { a: "hello" } }],
};

```
      
### Eval output
(kind: ok) "hello"