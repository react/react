
## Input

```javascript
// These globals have the names that the compiler would choose for the cache import
// and for the first outlined function.
globalThis._c = value => `user ${value}`;
globalThis._temp = ({children}) => <i>{children}</i>;

const title = _c('title');

function Label({text}) {
  return <b onClick={() => {}}>{text}</b>;
}

function Component({text}) {
  return (
    <div title={title}>
      <Label text={text} />
      <_temp>{_c(text)}</_temp>
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{text: 'hi'}],
};

```

## Code

```javascript
import { c as _c2 } from "react/compiler-runtime"; // These globals have the names that the compiler would choose for the cache import
// and for the first outlined function.
globalThis._c = (value) => {
  return `user ${value}`;
};
globalThis._temp = (t0) => {
  const $ = _c2(2);
  const { children } = t0;
  let t1;
  if ($[0] !== children) {
    t1 = <i>{children}</i>;
    $[0] = children;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  return t1;
};

const title = _c("title");

function Label(t0) {
  const $ = _c2(2);
  const { text } = t0;
  let t1;
  if ($[0] !== text) {
    t1 = <b onClick={_temp2}>{text}</b>;
    $[0] = text;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  return t1;
}
function _temp2() {}

function Component(t0) {
  const $ = _c2(9);
  const { text } = t0;
  let t1;
  if ($[0] !== text) {
    t1 = <Label text={text} />;
    $[0] = text;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  let t2;
  if ($[2] !== text) {
    t2 = _c(text);
    $[2] = text;
    $[3] = t2;
  } else {
    t2 = $[3];
  }
  let t3;
  if ($[4] !== t2) {
    t3 = <_temp>{t2}</_temp>;
    $[4] = t2;
    $[5] = t3;
  } else {
    t3 = $[5];
  }
  let t4;
  if ($[6] !== t1 || $[7] !== t3) {
    t4 = (
      <div title={title}>
        {t1}
        {t3}
      </div>
    );
    $[6] = t1;
    $[7] = t3;
    $[8] = t4;
  } else {
    t4 = $[8];
  }
  return t4;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ text: "hi" }],
};

```
      
### Eval output
(kind: ok) <div title="user title"><b>hi</b><i>user hi</i></div>