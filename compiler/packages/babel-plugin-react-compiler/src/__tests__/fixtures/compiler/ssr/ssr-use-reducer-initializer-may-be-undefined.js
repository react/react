// @outputMode:"ssr"
import {useReducer} from 'react';

function Component({init}) {
  // React skips an undefined initializer, so the hook is kept
  const [count] = useReducer((state, action) => action, 42, init);
  return <div>{count}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
