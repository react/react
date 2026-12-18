function Component(props) {
  const x = [props.a, props.b];
  <div>{x}</div>;
  x.reverse();
  return x;
}
