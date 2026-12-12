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

function updateStore<T, A>(this: ReactStore<T, A>, action: A): void {
  if (__DEV__) {
    // using a reference to `arguments` bails out of GCC optimizations which affect function arity
    const args = arguments;
    if (typeof args[1] === 'function') {
      console.error(
        "store.update() doesn't support a second callback argument. " +
          'To execute a side effect after rendering, declare it in the ' +
          'component body with useEffect().',
      );
    }
  }
  if (enableGestureTransition) {
    // Check this before changing anything, so the store is unchanged if it
    // throws.
    const transition = ReactSharedInternals.T;
    if (transition !== null && transition.gesture) {
      throw new Error(
        'Cannot update a store inside a startGestureTransition. ' +
          'Gestures can only update the useOptimistic() hook. There should be no ' +
          'side-effects associated with starting a Gesture until its Action is ' +
          'invoked. Move side-effects to the Action instead.',
      );
    }
  }
  const reducer = this._reducer;
  let value;
  if (reducer === null) {
    // Without a reducer the action type is the value type, including functions.
    value = action as any;
  } else {
    const dispatcher = ReactSharedInternals.H;
    ReactSharedInternals.H = null;
    try {
      value = reducer(this._transition, action);
    } finally {
      ReactSharedInternals.H = dispatcher;
    }
  }
  if (this._notify === null) {
    const onStoreWrite = ReactSharedInternals.onStoreWrite;
    if (onStoreWrite !== undefined) onStoreWrite(this);
    this._committed = this._transition = value;
  } else {
    this._notify(this, value, action);
  }
}

export const createStore: {
  <T>(initialValue: T, reducer?: void): ReactStore<T>,
  <T, A>(initialValue: T, reducer: (T, A) => T): ReactStore<T, A>,
  ...
} = function createStore<T, A>(
  initialValue: T,
  reducer?: (T, A) => T,
): ReactStore<T, A> {
  if (!enableStore) {
    throw new Error('Not implemented.');
  }

  const store: ReactStore<T, A> = {
    $$typeof: REACT_STORE_TYPE,
    _reducer: reducer === undefined ? null : reducer,
    _committed: initialValue,
    // The value with every update applied in the order it was dispatched.
    _transition: initialValue,
    // The value the store was created with. This is what the server renders,
    // so it's also what the client hydrates with.
    _initial: initialValue,
    _owner: null,
    _notify: null,
    _readers: null,
    update: null as any,
  };
  store.update = updateStore.bind(store);

  return store;
};
