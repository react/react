function Component({result}) {
  try {
    const reason = result?.['reason'];
    return <span>{reason ?? 'none'}</span>;
  } catch {
    return <span>error</span>;
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{result: {reason: 'ok'}}],
  sequentialRenders: [
    {result: {reason: 'ok'}},
    {result: {reason: 'failed'}},
    {result: {}},
    {result: null},
  ],
};
