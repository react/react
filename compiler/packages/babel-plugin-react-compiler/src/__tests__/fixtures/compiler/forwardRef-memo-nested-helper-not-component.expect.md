
## Input

```javascript
// @compilationMode:"infer"
import * as React from 'react';

// Helpers nested inside a forwardRef/memo callback are not components
export const ForwardRefWithHelper = React.forwardRef((props, ref) => {
  const render = () => <div ref={ref}>{props.label}</div>;
  return render();
});

export const MemoWithHelper = React.memo(props => {
  const render = () => <div>{props.label}</div>;
  return render();
});

export const MemoWithOutlinableHelper = React.memo(props => {
  const items = props.items;
  const renderItem = i => <li key={i}>{i}</li>;
  const render = () => <ul>{items.map(i => renderItem(i))}</ul>;
  return render();
});

// Callbacks passed directly to forwardRef/memo are still compiled
export const ForwardRefDirect = React.forwardRef((props, ref) => {
  return <div ref={ref}>{props.label}</div>;
});

export const MemoDirect = React.memo(props => {
  return <div>{props.label}</div>;
});

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // @compilationMode:"infer"
import * as React from "react";

// Helpers nested inside a forwardRef/memo callback are not components
export const ForwardRefWithHelper = React.forwardRef((props, ref) => {
  const render = () => <div ref={ref}>{props.label}</div>;
  return render();
});

export const MemoWithHelper = React.memo((props) => {
  const render = () => <div>{props.label}</div>;
  return render();
});

export const MemoWithOutlinableHelper = React.memo((props) => {
  const items = props.items;
  const renderItem = (i) => <li key={i}>{i}</li>;
  const render = () => <ul>{items.map((i) => renderItem(i))}</ul>;
  return render();
});

// Callbacks passed directly to forwardRef/memo are still compiled
export const ForwardRefDirect = React.forwardRef((props, ref) => {
  const $ = _c(3);
  let t0;
  if ($[0] !== props.label || $[1] !== ref) {
    t0 = <div ref={ref}>{props.label}</div>;
    $[0] = props.label;
    $[1] = ref;
    $[2] = t0;
  } else {
    t0 = $[2];
  }
  return t0;
});

export const MemoDirect = React.memo((props) => {
  const $ = _c(2);
  let t0;
  if ($[0] !== props.label) {
    t0 = <div>{props.label}</div>;
    $[0] = props.label;
    $[1] = t0;
  } else {
    t0 = $[1];
  }
  return t0;
});

```
      
### Eval output
(kind: exception) Fixture not implemented