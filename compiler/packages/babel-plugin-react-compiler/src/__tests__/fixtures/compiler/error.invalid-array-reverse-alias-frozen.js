function Component(props) {
  const x = [props.a, props.b];
  const y = x.reverse();
  <div>{y}</div>;
  x.push(props.c);
  return x;
}
