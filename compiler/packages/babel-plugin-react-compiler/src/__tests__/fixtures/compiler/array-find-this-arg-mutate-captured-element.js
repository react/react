import {Stringify} from 'shared-runtime';

function Component({a, b}) {
  const x = {count: a};
  const items = [x];
  const item = items.find(entry => entry.count > 0, null);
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
