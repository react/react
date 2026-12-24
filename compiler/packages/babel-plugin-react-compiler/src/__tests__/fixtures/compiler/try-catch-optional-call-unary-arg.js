function Component({result}) {
  try {
    const last = result.history?.at(-1);
    return <span>{last ?? 'none'}</span>;
  } catch {
    return <span>error</span>;
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{result: {history: ['a', 'b']}}],
  sequentialRenders: [
    {result: {history: ['a', 'b']}},
    {result: {history: ['x']}},
    {result: {history: null}},
    {result: {history: []}},
    {result: null},
  ],
};
