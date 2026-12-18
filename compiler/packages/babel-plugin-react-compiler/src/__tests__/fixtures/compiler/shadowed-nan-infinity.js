function Component({NaN, Infinity, x}) {
  const a = 0 / 0;
  const b = 1 / 0;
  const c = -1 / 0;
  const d = x / b;
  const e = x * c;
  return [
    Number.isNaN(a),
    b === Number.POSITIVE_INFINITY,
    c === Number.NEGATIVE_INFINITY,
    d,
    e,
    NaN,
    Infinity,
  ];
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{NaN: 123, Infinity: 456, x: 2}],
  sequentialRenders: [
    {NaN: 123, Infinity: 456, x: 2},
    {NaN: 789, Infinity: 101, x: -3},
  ],
};
