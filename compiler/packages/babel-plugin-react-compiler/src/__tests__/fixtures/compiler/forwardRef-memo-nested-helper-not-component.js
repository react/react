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
