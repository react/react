function Component({a, b}) {
  let x = a;
  const items = [x, (x = b)];
  return <div>{items.join(', ')}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{a: 1, b: 2}],
  sequentialRenders: [
    {a: 1, b: 2},
    {a: 3, b: 2},
    {a: 3, b: 4},
  ],
};
