import {useMemo} from 'react';
import {Stringify} from 'shared-runtime';

function Component({obj, propKey}) {
  const value = useMemo(() => {
    const {[propKey]: v} = obj;
    return [v];
  }, [obj, propKey]);
  return <Stringify value={value} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{obj: {a: 1}, propKey: 'a'}],
};
