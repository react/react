function Component(props) {
  const x = [props.a, props.b];
  <div>{x}</div>;
  x.splice(0, 1);
  x.shift();
  x.unshift(props.c);
  x.fill(props.d);
  x.copyWithin(0, 1);
  return x;
}
