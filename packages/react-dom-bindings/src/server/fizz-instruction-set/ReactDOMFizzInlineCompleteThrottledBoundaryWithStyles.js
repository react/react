/* eslint-disable dot-notation */
import {
  completeBoundaryWithStyles,
  createThrottledBoundaryWithStyles,
} from './ReactDOMFizzInstructionSetShared';

window['$RM'] = new Map();
window['$RR'] = createThrottledBoundaryWithStyles(completeBoundaryWithStyles);
