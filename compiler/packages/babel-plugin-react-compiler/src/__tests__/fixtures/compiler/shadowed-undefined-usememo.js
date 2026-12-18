import {useMemo} from 'react';

function Component({undefined, cond}) {
  const x = useMemo(() => {
    if (cond) {
      return;
    }
    return 1;
  }, [cond]);
  return [x === void 0, x, undefined];
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{undefined: 'shadowed', cond: true}],
  sequentialRenders: [
    {undefined: 'shadowed', cond: true},
    {undefined: 'shadowed', cond: false},
  ],
};
