/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {CacheCall} from 'react-reconciler/src/ReactInternalTypes';
import {disableClientCache} from 'shared/ReactFeatureFlags';
import ReactSharedInternals from 'shared/ReactSharedInternals';
import {setIsCallingCachedFunctionInDEV} from './ReactHooks';

function noopCache<A: Iterable<mixed>, T>(fn: (...A) => T): (...A) => T {
  // When `disableClientCache` is enabled, `cache` does no caching on the client.
  // We just return a wrapper that calls the function as-is.
  //
  // The rest of the behavior is the same as the server implementation — it
  // returns a new reference, extra properties like `displayName` are not
  // preserved, the length of the new function is 0, etc. That way apps can't
  // accidentally depend on those details.
  return function () {
    // $FlowFixMe[incompatible-type]: We don't want to use rest arguments since we transpile the code.
    return fn.apply(null, arguments);
  };
}

function resolveCacheCall(): CacheCall | void {
  let dispatcher = ReactSharedInternals.A;
  if (dispatcher === null && ReactSharedInternals.asyncContext !== null) {
    dispatcher = ReactSharedInternals.asyncContext.getDispatcher();
  }
  return dispatcher === null
    ? (ReactSharedInternals.C ?? undefined)
    : dispatcher.cache;
}

function clientCache<A: Iterable<mixed>, T>(fn: (...A) => T): (...A) => T {
  return function () {
    const call = resolveCacheCall();
    if (call === undefined) {
      // $FlowFixMe[incompatible-type]: We don't want to use rest arguments since we transpile the code.
      return fn.apply(null, arguments);
    }
    // Hooks can't run inside a cached function because a cache hit skips the
    // body. Clearing `H` fails the same way as calling a hook outside render,
    // with a more specific DEV error.
    const prevDispatcher = ReactSharedInternals.H;
    ReactSharedInternals.H = null;
    let prevIsCallingInDEV = false;
    if (__DEV__) {
      prevIsCallingInDEV = setIsCallingCachedFunctionInDEV(true);
    }
    try {
      return call(fn, arguments) as any;
    } finally {
      ReactSharedInternals.H = prevDispatcher;
      if (__DEV__) {
        setIsCallingCachedFunctionInDEV(prevIsCallingInDEV);
      }
    }
  };
}

export const cache: typeof noopCache = disableClientCache
  ? noopCache
  : clientCache;

// Client caches aren't tied to an abortable render lifetime.
export function cacheSignal(): null | AbortSignal {
  return null;
}
