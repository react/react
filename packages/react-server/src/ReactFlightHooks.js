/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {CacheNode} from 'shared/ReactCacheNode';
import {cacheError, cacheValue} from 'shared/ReactCacheNode';
import type {Dispatcher} from 'react-reconciler/src/ReactInternalTypes';
import type {Request} from './ReactFlightServer';
import type {Thenable, Usable, ReactComponentInfo} from 'shared/ReactTypes';
import type {ThenableState} from './ReactFlightThenable';
import {
  REACT_MEMO_CACHE_SENTINEL,
  REACT_CONTEXT_TYPE,
  REACT_STORE_TYPE,
} from 'shared/ReactSymbols';
import {
  createThenableState,
  trackUsedThenable,
  SuspenseException,
  peekSuspendedThenable,
} from './ReactFlightThenable';
import {enableStore} from 'shared/ReactFeatureFlags';
import {isClientReference} from './ReactFlightServerConfig';

let currentRequest: null | Request = null;
let thenableIndexCounter = 0;
let thenableState = null;
let currentComponentDebugInfo = null;

export function switchHooksRequest(request: null | Request): null | Request {
  const previousRequest = currentRequest;
  currentRequest = request;
  return previousRequest;
}

export function prepareToUseHooksForComponent(
  prevThenableState: ThenableState | null,
  componentDebugInfo: null | ReactComponentInfo,
) {
  thenableIndexCounter = 0;
  thenableState = prevThenableState;
  if (__DEV__) {
    currentComponentDebugInfo = componentDebugInfo;
  }
}

// A cache miss runs use() just like an ordinary function call. If the same
// call hits on replay, skip the thenables its body already read. The end
// index belongs to this component, not to the request-wide cache entry.
export function replayCachedThenables(entry: CacheNode): void {
  const state = thenableState;
  if (state !== null && state._cacheEnds !== undefined) {
    const end = state._cacheEnds.get(entry);
    // The same entry can be read again later in the component.
    if (end !== undefined && end > thenableIndexCounter) {
      thenableIndexCounter = end;
    }
  }
}

export function runWithCacheEntry(
  entry: CacheNode,
  callback: () => mixed,
): mixed {
  const start = thenableIndexCounter;
  try {
    return cacheValue(entry, callback());
  } catch (error) {
    cacheError(
      entry,
      error === SuspenseException ? peekSuspendedThenable() : error,
    );
    throw error;
  } finally {
    const state = thenableState;
    if (state !== null && thenableIndexCounter > start) {
      // Record suspended calls too. Another task can fill the entry before
      // this component retries.
      const ends = state._cacheEnds || (state._cacheEnds = new WeakMap());
      ends.set(entry, thenableIndexCounter);
    }
  }
}

export function getThenableStateAfterSuspending(): ThenableState {
  // If you use() to Suspend this should always exist but if you throw a Promise instead,
  // which is not really supported anymore, it will be empty. We use the empty set as a
  // marker to know if this was a replay of the same component or first attempt.
  const state = thenableState || createThenableState();
  if (__DEV__) {
    // This is a hack but we stash the debug info here so that we don't need a completely
    // different data structure just for this in DEV. Not too happy about it.
    (state as any)._componentDebugInfo = currentComponentDebugInfo;
    currentComponentDebugInfo = null;
  }
  thenableState = null;
  return state;
}

export function getTrackedThenablesAfterRendering(): null | Array<
  Thenable<any>,
> {
  return thenableState;
}

export const HooksDispatcher: Dispatcher = {
  readContext: unsupportedContext as any,

  use,
  useCallback<T>(callback: T): T {
    return callback;
  },
  useContext: unsupportedContext as any,
  useEffect: unsupportedHook as any,
  useImperativeHandle: unsupportedHook as any,
  useLayoutEffect: unsupportedHook as any,
  useInsertionEffect: unsupportedHook as any,
  useMemo<T>(nextCreate: () => T): T {
    return nextCreate();
  },
  useReducer: unsupportedHook as any,
  useRef: unsupportedHook as any,
  useState: unsupportedHook as any,
  useDebugValue(): void {},
  useDeferredValue: unsupportedHook as any,
  useTransition: unsupportedHook as any,
  useSyncExternalStore: unsupportedHook as any,
  useId,
  useHostTransitionStatus: unsupportedHook as any,
  useFormState: unsupportedHook as any,
  useActionState: unsupportedHook as any,
  useOptimistic: unsupportedHook as any,
  useMemoCache(size: number): Array<any> {
    const data = new Array<any>(size);
    for (let i = 0; i < size; i++) {
      data[i] = REACT_MEMO_CACHE_SENTINEL;
    }
    return data;
  },
  useEffectEvent: unsupportedHook as any,
};

function unsupportedHook(): void {
  throw new Error('This Hook is not supported in Server Components.');
}

function unsupportedContext(): void {
  throw new Error('Cannot read a Client Context from a Server Component.');
}

function unsupportedStore(): void {
  throw new Error('Cannot read a store from a Server Component.');
}

function useId(): string {
  if (currentRequest === null) {
    throw new Error('useId can only be used while React is rendering');
  }
  const id = currentRequest.identifierCount++;
  // use 'S' for Flight components to distinguish from 'R' and 'r' in Fizz/Client
  return '_' + currentRequest.identifierPrefix + 'S_' + id.toString(32) + '_';
}

function use<T>(usable: Usable<T>): T {
  if (
    // $FlowFixMe[invalid-compare]
    (usable !== null && typeof usable === 'object') ||
    typeof usable === 'function'
  ) {
    // $FlowFixMe[method-unbinding]
    if (typeof usable.then === 'function') {
      // This is a thenable.
      const thenable: Thenable<T> = usable as any;

      // Track the position of the thenable within this fiber.
      const index = thenableIndexCounter;
      thenableIndexCounter += 1;

      if (thenableState === null) {
        thenableState = createThenableState();
      }
      return trackUsedThenable(thenableState, thenable, index);
    } else if (usable.$$typeof === REACT_CONTEXT_TYPE) {
      unsupportedContext();
    } else if (enableStore && usable.$$typeof === REACT_STORE_TYPE) {
      unsupportedStore();
    }
  }

  if (isClientReference(usable)) {
    const clientReference: any = usable;
    if (
      clientReference.value != null &&
      clientReference.value.$$typeof === REACT_CONTEXT_TYPE
    ) {
      // Show a more specific message since it's a common mistake.
      throw new Error('Cannot read a Client Context from a Server Component.');
    } else if (
      enableStore &&
      clientReference.value != null &&
      clientReference.value.$$typeof === REACT_STORE_TYPE
    ) {
      throw new Error('Cannot read a store from a Server Component.');
    } else {
      throw new Error('Cannot use() an already resolved Client Reference.');
    }
  } else {
    throw new Error(
      // eslint-disable-next-line react-internal/safe-string-coercion
      'An unsupported type was passed to use(): ' + String(usable),
    );
  }
}
