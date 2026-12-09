/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactStore} from 'shared/ReactTypes';

export const createStore: {
  <T>(initialValue: T, reducer?: void): ReactStore<T>,
  <T, A>(initialValue: T, reducer: (T, A) => T): ReactStore<T, A>,
  ...
} = function createStore<T, A>(
  initialValue: T,
  reducer?: (T, A) => T,
): ReactStore<T, A> {
  throw new Error('Not implemented.');
};
