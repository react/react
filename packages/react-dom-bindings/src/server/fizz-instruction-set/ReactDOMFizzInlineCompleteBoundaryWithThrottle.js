/* eslint-disable dot-notation */
import {
  createThrottledCompleteBoundary,
  revealThrottledBoundaries,
} from './ReactDOMFizzInstructionSetShared';

window['$RV'] = revealThrottledBoundaries;
window['$RC'] = createThrottledCompleteBoundary();
