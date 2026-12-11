import {Stringify} from 'shared-runtime';

function Component({a, b, c}) {
  const items = [a, b, c];
  const sorted = items.sort((x, y) => x - y);
  sorted.reverse();
  return <Stringify items={items} first={sorted[0]} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{a: 2, b: 3, c: 1}],
  sequentialRenders: [
    {a: 2, b: 3, c: 1},
    {a: 2, b: 3, c: 1},
    {a: 9, b: 3, c: 1},
    {a: 2, b: 3, c: 1},
  ],
};
