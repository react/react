// @outputMode:"ssr"
import {useState, useReducer} from 'react';

function init(compute) {
  return compute();
}
function Component() {
  const [ready, setReady] = useState(false);
  function compute() {
    if (!ready) setReady(true);
    return 'initial';
  }
  // React calls `init(compute)` on mount, so `compute` runs during render
  useReducer(x => x, compute, init);
  return <span>{ready ? 'ready' : 'waiting'}</span>;
}
export const FIXTURE_ENTRYPOINT = {fn: Component, params: [{}]};
