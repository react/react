function unrelated() {
  const undefined = 'local-undef';
  const NaN = 'local-nan';
  const Infinity = 'local-inf';
  return [undefined, NaN, Infinity];
}

function Component({obj, cond}) {
  if (cond) {
    return;
  }
  const a = 0 / 0;
  const b = 1 / 0;
  const c = -1 / 0;
  return [
    Number.isNaN(a),
    b === Number.POSITIVE_INFINITY,
    c === Number.NEGATIVE_INFINITY,
    obj[0 / 0],
    obj[1 / 0],
    obj[-1 / 0],
  ];
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{obj: {NaN: 'n', Infinity: 'i', '-Infinity': 'ni'}, cond: false}],
  sequentialRenders: [
    {obj: {NaN: 'n', Infinity: 'i', '-Infinity': 'ni'}, cond: false},
    {obj: {NaN: 'n', Infinity: 'i', '-Infinity': 'ni'}, cond: true},
  ],
};
