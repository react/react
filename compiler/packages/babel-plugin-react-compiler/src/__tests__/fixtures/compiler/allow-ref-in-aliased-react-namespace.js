// @validateRefAccessDuringRender
import * as R from 'react';

function Component() {
  const ref = R.useRef(null);
  return R.createElement('canvas', {ref});
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [],
};
