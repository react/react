function Component({value}) {
  try {
    return value?.['reason'];
  } catch {
    return null;
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{value: {reason: 'ok'}}],
  sequentialRenders: [
    {value: {reason: 'ok'}},
    {value: {reason: 'ok'}},
    {value: {reason: 'changed'}},
    {value: {}},
    {value: null},
  ],
};
