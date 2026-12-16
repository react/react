function Component({undefined, cond, value}) {
  const items = [];
  if (cond === 'early') {
    items.push(value);
    return;
  }
  if (cond === 'shadowed') {
    return undefined;
  }
  items.push(value);
  return [items, undefined];
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{undefined: 'shadowed', cond: 'early', value: 1}],
  sequentialRenders: [
    {undefined: 'shadowed', cond: 'early', value: 1},
    {undefined: 'shadowed', cond: 'shadowed', value: 1},
    {undefined: 'shadowed', cond: 'both', value: 2},
  ],
};
