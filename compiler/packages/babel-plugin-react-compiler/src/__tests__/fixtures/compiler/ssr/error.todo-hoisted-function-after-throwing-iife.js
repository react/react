// @outputMode:"ssr"
import {useCallback} from 'react';

function Component() {
  const onDone = useCallback(showToast, []);
  // Inlining the IIFE makes the declaration below unreachable
  const value = (() => {
    throw new Error('expected render error');
  })();
  function showToast() {
    return 'done';
  }
  return (
    <div>
      {value} {onDone()}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
