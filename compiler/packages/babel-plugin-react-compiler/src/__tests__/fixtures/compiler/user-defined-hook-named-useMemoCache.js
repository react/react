import {useState} from 'react';
import {Stringify} from 'shared-runtime';

// Not React's `useMemoCache`. Calls to it must not be replaced.
function useMemoCache(key) {
  const [cache] = useState({a: 'first', b: 'second'});
  return cache[key];
}

function Component({id}) {
  const value = useMemoCache(id);
  return <Stringify value={value} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{id: 'a'}],
  sequentialRenders: [{id: 'a'}, {id: 'a'}, {id: 'b'}],
};
