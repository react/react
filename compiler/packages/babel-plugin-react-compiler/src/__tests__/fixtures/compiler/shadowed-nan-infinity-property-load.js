function Component({obj, NaN, Infinity}) {
  const values = [obj[0 / 0], obj[1 / 0], obj[-1 / 0]];
  return [values, NaN, Infinity];
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [
    {
      obj: {
        NaN: 'nan',
        Infinity: 'inf',
        '-Infinity': 'neginf',
        123: 'wrong-nan',
        456: 'wrong-inf',
      },
      NaN: 123,
      Infinity: 456,
    },
  ],
  sequentialRenders: [
    {
      obj: {
        NaN: 'nan',
        Infinity: 'inf',
        '-Infinity': 'neginf',
        123: 'wrong-nan',
        456: 'wrong-inf',
      },
      NaN: 123,
      Infinity: 456,
    },
    {
      obj: {
        NaN: 'nan-2',
        Infinity: 'inf-2',
        '-Infinity': 'neginf-2',
        123: 'wrong-nan',
        456: 'wrong-inf',
      },
      NaN: 123,
      Infinity: 456,
    },
  ],
};
