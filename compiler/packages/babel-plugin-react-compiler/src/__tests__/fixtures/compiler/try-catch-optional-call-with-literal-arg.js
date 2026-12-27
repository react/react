function Component({value}) {
  try {
    return value.history?.at(-1);
  } catch {
    return null;
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{value: {history: ['first', 'last']}}],
  sequentialRenders: [
    {value: {history: ['first', 'last']}},
    {value: {history: ['first', 'last']}},
    {value: {history: ['only']}},
    {value: {history: []}},
    {value: {history: null}},
    {value: null},
  ],
};
