import {useMemo} from 'react';

function Component({value}) {
  const items = useMemo(() => {
    const Symbol = [value];
    return Symbol;
  }, [value]);
  return (
    <div>
      <span>static</span>
      {items}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{value: 'a'}],
};
