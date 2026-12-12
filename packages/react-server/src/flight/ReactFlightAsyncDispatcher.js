/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {AsyncDispatcher} from 'react-reconciler/src/ReactInternalTypes';

import {enableFlightLedgers} from 'shared/ReactFeatureFlags';

import type {CacheRoot} from 'shared/ReactCacheNode';
import {
  getCacheNode,
  cacheValue,
  ERRORED,
  readCacheEntry,
  UNTERMINATED,
} from 'shared/ReactCacheNode';
import {supportsRequestStorage} from '../ReactFlightServerConfig';
import {
  resolveRequest,
  getCache,
  addToLedger,
  recordCacheHit,
  runWithCacheUnit,
} from '../ReactFlightServer';
import {resolveOwner} from './ReactFlightCurrentOwner';

function getCacheForType<T>(resourceType: () => T): T {
  const request = resolveRequest();
  if (request === null) {
    return resourceType();
  }
  const cache = getCache(request);
  let entry: T | void = cache.get(resourceType) as any;
  if (entry === undefined) {
    entry = resourceType();
    cache.set(resourceType, entry);
  }
  return entry;
}

function createCacheRoot(): CacheRoot {
  return new WeakMap();
}

export const DefaultAsyncDispatcher: AsyncDispatcher = {
  cache(fn: Function, args: $ReadOnlyArray<mixed>): mixed {
    const node = getCacheNode(getCacheForType(createCacheRoot), fn, args);
    if (node.s !== UNTERMINATED) {
      if (enableFlightLedgers && node.u !== null) {
        recordCacheHit(node.u);
      }
      return readCacheEntry(node);
    }
    try {
      // $FlowFixMe[constant-condition]
      if (enableFlightLedgers && supportsRequestStorage) {
        return cacheValue(node, runWithCacheUnit(node, fn, args));
      }
      return cacheValue(node, fn.apply(null, args));
    } catch (error) {
      node.s = ERRORED;
      node.v = error;
      throw error;
    }
  },
  getCacheForType,
  cacheSignal(): null | AbortSignal {
    const request = resolveRequest();
    if (request) {
      return request.cacheController.signal;
    }
    return null;
  },
} as any;

if (enableFlightLedgers) {
  DefaultAsyncDispatcher.addToLedger = addToLedger;
}

if (__DEV__) {
  DefaultAsyncDispatcher.getOwner = resolveOwner;
}
