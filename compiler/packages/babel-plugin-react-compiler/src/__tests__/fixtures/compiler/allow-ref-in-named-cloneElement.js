// @validateRefAccessDuringRender
import {cloneElement, useRef} from 'react';

function Component({child}) {
  const ref = useRef(null);
  return cloneElement(child, {ref});
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{child: <div />}],
};
