import {Stringify} from 'shared-runtime';

function Component({kind}) {
  // `showToast` is hoisted, but every case returns, so its declaration is unreachable
  const onDone = showToast;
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
