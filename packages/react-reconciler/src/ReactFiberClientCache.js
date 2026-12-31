/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Client-side `cache()` backed by lane storage (see ReactFiberLaneStorage).
//
// Lookups check own lanes, then enclosing held storage (nearest-first), then
// any other lane with storage so pending work can share entries. Hits are
// copied into own lanes, and into held storage only when no holder already had
// an entry (to avoid leaking entries between unrelated holders).

import type {CacheCall} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';
import type {HeldLaneStorage} from './ReactFiberLaneStorage';
import type {CacheNode, CacheRoot} from 'shared/ReactCacheNode';

import {disableClientCache} from 'shared/ReactFeatureFlags';
import {canUseDOM} from 'shared/ExecutionEnvironment';
import ReactSharedInternals from 'shared/ReactSharedInternals';
import {
  findCacheEntry,
  getCacheNode,
  cacheValue,
  cacheError,
  readCacheEntry,
  UNTERMINATED,
  ERRORED,
} from 'shared/ReactCacheNode';
import {NoLanes, pickArbitraryLaneIndex} from './ReactFiberLane';
import {
  peekLaneStorage,
  getLaneStorage,
  getLanesWithStorage,
  getOwnLanesInRender,
  getOwnLaneOutsideRender,
  getHeldLaneStorageInRender,
} from './ReactFiberLaneStorage';

type Args = $ReadOnlyArray<mixed>;

function findCacheEntryInLanes(
  lanes: Lanes,
  fn: Function,
  args: Args,
): CacheNode | void {
  let remaining = lanes;
  while (remaining !== NoLanes) {
    const index = pickArbitraryLaneIndex(remaining);
    remaining &= ~(1 << index);
    const storage = peekLaneStorage(index);
    if (storage !== null) {
      const entry = findCacheEntry(storage, fn, args);
      if (entry !== undefined) {
        return entry;
      }
    }
  }
  return undefined;
}

function findCacheEntryInHeld(
  held: HeldLaneStorage | null,
  fn: Function,
  args: Args,
): CacheNode | void {
  for (let node = held; node !== null; node = node.next) {
    const entry = findCacheEntry(node.storage, fn, args);
    if (entry !== undefined) {
      return entry;
    }
  }
  return undefined;
}

function lookupCacheEntry(
  ownLanes: Lanes,
  held: HeldLaneStorage | null,
  fn: Function,
  args: Args,
): CacheNode | void {
  const ownEntry = findCacheEntryInLanes(ownLanes, fn, args);
  const isOneLane = (ownLanes & (ownLanes - 1)) === NoLanes;
  if (ownEntry !== undefined && isOneLane && held === null) {
    // Fast path: single lane outside any holder, already populated.
    return ownEntry;
  }
  const heldEntry = findCacheEntryInHeld(held, fn, args);
  let entry = ownEntry !== undefined ? ownEntry : heldEntry;
  if (entry === undefined) {
    // Check other pending lanes in case another root already computed this.
    entry = findCacheEntryInLanes(getLanesWithStorage() & ~ownLanes, fn, args);
    if (entry === undefined) {
      return undefined;
    }
  }
  storeCacheEntry(
    ownLanes,
    heldEntry === undefined ? held : null,
    fn,
    args,
    entry.s === ERRORED,
    entry.v,
  );
  return entry;
}

function storeCacheEntryIfAbsent(
  storage: CacheRoot,
  fn: Function,
  args: Args,
  didThrow: boolean,
  value: mixed,
): void {
  const node = getCacheNode(storage, fn, args);
  if (node.s === UNTERMINATED) {
    if (didThrow) {
      cacheError(node, value);
    } else {
      cacheValue(node, value);
    }
  }
}

function storeCacheEntry(
  ownLanes: Lanes,
  held: HeldLaneStorage | null,
  fn: Function,
  args: Args,
  didThrow: boolean,
  value: mixed,
): void {
  let remaining = ownLanes;
  while (remaining !== NoLanes) {
    const index = pickArbitraryLaneIndex(remaining);
    remaining &= ~(1 << index);
    storeCacheEntryIfAbsent(getLaneStorage(index), fn, args, didThrow, value);
  }
  for (let node = held; node !== null; node = node.next) {
    storeCacheEntryIfAbsent(node.storage, fn, args, didThrow, value);
  }
}

export type OutsideRenderCacheCall = (
  fn: Function,
  args: Args,
  hit?: CacheNode,
) => mixed;

function callCached(
  lanes: Lanes,
  held: HeldLaneStorage | null,
  fn: Function,
  args: Args,
  previous: OutsideRenderCacheCall | null,
  hit?: CacheNode,
): mixed {
  if (hit === undefined) {
    hit = lookupCacheEntry(lanes, held, fn, args);
  } else {
    storeCacheEntry(lanes, held, fn, args, hit.s === ERRORED, hit.v);
  }
  if (hit !== undefined) {
    return previous === null ? readCacheEntry(hit) : previous(fn, args, hit);
  }
  let value;
  try {
    value = previous !== null ? previous(fn, args) : fn.apply(null, args);
  } catch (error) {
    storeCacheEntry(lanes, held, fn, args, true, error);
    throw error;
  }
  storeCacheEntry(lanes, held, fn, args, false, value);
  return value;
}

export const callClientCache: CacheCall = (fn, args) =>
  callCached(
    getOwnLanesInRender(),
    getHeldLaneStorageInRender(),
    fn,
    args,
    null,
  );

// Only register a fallback in the browser. Importing a client renderer on
// the server must not install a cache shared by unrelated requests.
if (!disableClientCache && canUseDOM) {
  // A preload can be followed by an update in any renderer. Forward a hit
  // to the remaining renderers, and store a miss on the way back.
  const previous = ReactSharedInternals.C;
  ReactSharedInternals.C = (fn, args, hit) =>
    callCached(getOwnLaneOutsideRender(), null, fn, args, previous, hit);
}
