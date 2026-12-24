// @outputMode:"ssr"
import {useCallback} from 'react';
import {useIdentity, Stringify} from 'shared-runtime';

function Component({kind}) {
  useIdentity(null);
  // SSR mode keeps useCallback, so it does not reject a callback that is not an inline function
  const onDone = useCallback(showToast, []);
  switch (kind) {
    case 'a':
      return <Stringify onDone={onDone} />;
    default:
      return null;
  }

  function showToast() {
    console.log('done');
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{kind: 'a'}],
};
