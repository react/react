function Component({undefined, cond}) {
  if (cond) {
    return;
  }
  return undefined;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{undefined: 'shadowed', cond: false}],
  sequentialRenders: [
    {undefined: 'shadowed', cond: false},
    {undefined: 'shadowed', cond: true},
  ],
};
