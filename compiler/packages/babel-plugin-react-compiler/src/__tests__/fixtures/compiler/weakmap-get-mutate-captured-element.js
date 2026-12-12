import {Stringify} from 'shared-runtime';

function Component({a, b}) {
  const x = {count: a};
  const key = {};
  const items = new WeakMap();
  items.set(key, x);
  const item = items.get(key);
  item.count += b;
  return <Stringify x={x} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{a: 1, b: 1}],
  sequentialRenders: [
    {a: 1, b: 1},
    {a: 1, b: 2},
    {a: 1, b: 3},
    {a: 2, b: 3},
  ],
};
