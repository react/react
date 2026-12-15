/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactStore} from 'shared/ReactTypes';
import {REACT_STORE_TYPE} from 'shared/ReactSymbols';
import {enableStore, enableGestureTransition} from 'shared/ReactFeatureFlags';
import ReactSharedInternals from 'shared/ReactSharedInternals';

export function createStore<T>(initial: T): ReactStore<T> {
  if (!enableStore) {
    throw new Error('Not implemented.');
  }
  const store: ReactStore<T> = {
    $$typeof: REACT_STORE_TYPE,
    _initial: initial,
    _latest: initial,
    set(next: T) {
      const transition = ReactSharedInternals.T;
      if (
        enableGestureTransition &&
        transition !== null &&
        transition.gesture
      ) {
        throw new Error(
          'Cannot update a store inside a startGestureTransition.',
        );
      }
      const notify = ReactSharedInternals.onStoreWrite;
      if (notify !== undefined) notify(store, next);
      store._latest = next;
    },
  };
  return store;
}
