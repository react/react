// @validateRefAccessDuringRender
import {createRef} from 'react';

function Component() {
  const box = createRef();
  return box.current;
}
