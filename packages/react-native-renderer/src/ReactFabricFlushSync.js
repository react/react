/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import {DiscreteEventPriority} from 'react-reconciler/src/ReactEventPriorities';
import {flushSyncWork} from 'react-reconciler/src/ReactFiberReconciler';

import ReactSharedInternals from 'shared/ReactSharedInternals';

import {
  getCurrentUpdatePriority,
  setCurrentUpdatePriority,
} from './ReactFiberConfigFabric';

// Same semantics as flushSync in react-dom (ReactDOMFlushSync).
declare function flushSync<R>(fn: () => R): R;
declare function flushSync(void): void;
export function flushSync<R>(fn: (() => R) | void): R | void {
  const previousTransition = ReactSharedInternals.T;
  const previousUpdatePriority = getCurrentUpdatePriority();

  try {
    ReactSharedInternals.T = null;
    setCurrentUpdatePriority(DiscreteEventPriority);
    if (fn) {
      return fn();
    } else {
      return undefined;
    }
  } finally {
    ReactSharedInternals.T = previousTransition;
    setCurrentUpdatePriority(previousUpdatePriority);
    const wasInRender = flushSyncWork();
    if (__DEV__) {
      if (wasInRender) {
        console.error(
          'flushSync was called from inside a lifecycle method. React cannot ' +
            'flush when React is already rendering. Consider moving this call to ' +
            'a scheduler task or micro task.',
        );
      }
    }
  }
}
