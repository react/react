
## Input

```javascript
/**
 * A computed `['__proto__']` key creates an own property named "__proto__".
 * A non-computed `__proto__` key sets the prototype instead, so the compiled
 * output has to keep the key computed.
 */
function Component(props) {
  const object = {['__proto__']: props.value};
  return (
    <div>
      {JSON.stringify([
        Object.keys(object),
        Object.getPrototypeOf(object) === Object.prototype,
        object.inherited,
      ])}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{value: {inherited: 1}}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; /**
 * A computed `['__proto__']` key creates an own property named "__proto__".
 * A non-computed `__proto__` key sets the prototype instead, so the compiled
 * output has to keep the key computed.
 */
function Component(props) {
  const $ = _c(4);
  let t0;
  if ($[0] !== props.value) {
    const object = { ["__proto__"]: props.value };
    t0 = JSON.stringify([
      Object.keys(object),
      Object.getPrototypeOf(object) === Object.prototype,
      object.inherited,
    ]);
    $[0] = props.value;
    $[1] = t0;
  } else {
    t0 = $[1];
  }
  let t1;
  if ($[2] !== t0) {
    t1 = <div>{t0}</div>;
    $[2] = t0;
    $[3] = t1;
  } else {
    t1 = $[3];
  }
  return t1;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ value: { inherited: 1 } }],
};

```
      
### Eval output
(kind: ok) <div>[["__proto__"],true,null]</div>