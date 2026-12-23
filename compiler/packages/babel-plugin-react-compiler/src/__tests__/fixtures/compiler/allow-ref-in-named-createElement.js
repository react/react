// @validateRefAccessDuringRender
import {createElement, useRef} from 'react';

function Component() {
  const ref = useRef(null);
  return createElement('canvas', {ref});
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [],
};
