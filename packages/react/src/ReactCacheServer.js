/**
 * Copyright (c) Meta Platforms, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import ReactSharedInternals from 'shared/ReactSharedInternals';

export function cache<A: Iterable<mixed>, T>(fn: (...A) => T): (...A) => T {
  return function () {
    const dispatcher = ReactSharedInternals.A;
    if (dispatcher === null || dispatcher.cache === undefined) {
      // $FlowFixMe[incompatible-type]: We don't want to use rest arguments since we transpile the code.
      return fn.apply(null, arguments);
    }
    return dispatcher.cache(fn, arguments) as any;
  };
}

export function cacheSignal(): null | AbortSignal {
  const dispatcher = ReactSharedInternals.A;
  return dispatcher === null || dispatcher.cacheSignal === undefined
    ? null
    : dispatcher.cacheSignal();
}
