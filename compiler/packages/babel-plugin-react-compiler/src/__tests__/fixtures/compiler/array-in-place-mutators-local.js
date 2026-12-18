import {Stringify} from 'shared-runtime';

function Component({a, b, c}) {
  const x = [a, b, c, 4, 5];
  const removed = x.splice(1, 1);
  const first = x.shift();
  x.unshift(c);
  x.fill(0, 3);
  x.copyWithin(1, 0, 1);
  return <Stringify x={x} removed={removed} first={first} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{a: 1, b: 2, c: 3}],
  sequentialRenders: [
    {a: 1, b: 2, c: 3},
    {a: 1, b: 2, c: 3},
    {a: 7, b: 8, c: 9},
  ],
};
