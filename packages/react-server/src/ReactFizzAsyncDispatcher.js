/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {AsyncDispatcher} from 'react-reconciler/src/ReactInternalTypes';
import type {ComponentStackNode} from './ReactFizzComponentStack';

import {disableClientCache} from 'shared/ReactFeatureFlags';
import {resolveRequestCache} from './ReactFizzServer';
import {
  getCacheNode,
  readCacheEntry,
  cacheValue,
  cacheError,
  UNTERMINATED,
} from 'shared/ReactCacheNode';
import {currentTaskInDEV} from './ReactFizzCurrentTask';

export const DefaultAsyncDispatcher: AsyncDispatcher = {} as any;

if (!disableClientCache) {
  DefaultAsyncDispatcher.cache = (fn, args) => {
    const cache = resolveRequestCache();
    if (cache === null) {
      return fn.apply(null, args);
    }
    const node = getCacheNode(cache, fn, args);
    if (node.s !== UNTERMINATED) {
      return readCacheEntry(node);
    }
    try {
      return cacheValue(node, fn.apply(null, args));
    } catch (error) {
      cacheError(node, error);
      throw error;
    }
  };
}

if (__DEV__) {
  DefaultAsyncDispatcher.getOwner = (): ComponentStackNode | null => {
    if (currentTaskInDEV === null) {
      return null;
    }
    return currentTaskInDEV.componentStack;
  };
}
