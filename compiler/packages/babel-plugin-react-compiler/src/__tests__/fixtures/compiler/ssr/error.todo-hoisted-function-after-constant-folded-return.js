// @outputMode:"ssr"
import {useCallback} from 'react';

function Component() {
  const onDone = useCallback(showToast, []);
  // Constant propagation makes the declaration below unreachable
  const done = true;
  if (done) {
    return <div>{onDone()}</div>;
  }

  function showToast() {
    return 'done';
  }
  return null;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
