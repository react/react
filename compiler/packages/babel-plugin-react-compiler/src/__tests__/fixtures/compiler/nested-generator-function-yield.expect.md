
## Input

```javascript
function Component({onCreated, label}) {
  const handleSubmit = () =>
    run(function* () {
      const id = yield createClient(label);
      onCreated(id);
      return id;
    });
  return <button onClick={handleSubmit}>{label}</button>;
}

function run(gen) {
  return gen;
}

function createClient(label) {
  return label;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{onCreated: () => {}, label: 'Create'}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(t0) {
  const $ = _c(6);
  const { onCreated, label } = t0;
  let t1;
  if ($[0] !== label || $[1] !== onCreated) {
    t1 = () =>
      run(function* () {
        const id = yield createClient(label);
        onCreated(id);
        return id;
      });
    $[0] = label;
    $[1] = onCreated;
    $[2] = t1;
  } else {
    t1 = $[2];
  }
  const handleSubmit = t1;
  let t2;
  if ($[3] !== handleSubmit || $[4] !== label) {
    t2 = <button onClick={handleSubmit}>{label}</button>;
    $[3] = handleSubmit;
    $[4] = label;
    $[5] = t2;
  } else {
    t2 = $[5];
  }
  return t2;
}

function run(gen) {
  return gen;
}

function createClient(label) {
  return label;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ onCreated: () => {}, label: "Create" }],
};

```
      
### Eval output
(kind: ok) <button>Create</button>
