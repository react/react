/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactStore} from 'shared/ReactTypes';
import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Lane, Lanes} from './ReactFiberLane';

import {
  enableSchedulingProfiler,
  enableStore,
  enableUpdaterTracking,
} from 'shared/ReactFeatureFlags';
import {
  getLanesWithPendingRoots,
  holdLanes,
  releaseLanes,
  pickArbitraryLaneIndex,
  NoLanes,
  SyncLane,
  includesTransitionLane,
  includesOnlyTransitions,
  pickArbitraryLane,
  getEntangledLanes,
  markRootEntangled,
  markRootStoreRetry,
} from './ReactFiberLane';
import {enqueueConcurrentStoreUpdate} from './ReactFiberConcurrentUpdates';
import {
  scheduleUpdateOnFiber,
  workInProgressRootEntangledRenderLanes as currentStoreLanes,
  markSkippedUpdateLanes,
  isStoreUpdateDuringRender,
  warnAboutStoreUpdateInRenderDEV,
  checkForStoreUpdateLoop,
} from './ReactFiberWorkLoop';
import {
  peekEntangledActionLane,
  peekEntangledActionThenable,
} from './ReactFiberAsyncAction';
import {markStateUpdateScheduled} from './ReactFiberDevToolsHook';
import {scheduleContextWorkOnParentPath} from './ReactFiberNewContext';
import {getIsHydrating} from './ReactFiberHydrationContext';
import {DehydratedFragment} from './ReactWorkTags';
import {noTimeout} from './ReactFiberConfig';
import {StrictLegacyMode} from './ReactTypeOfMode';
import is from 'shared/objectIs';
import ReactSharedInternals from 'shared/ReactSharedInternals';
import {getLaneStorage} from './ReactFiberLaneStorage';
import {
  peekTransitionLane,
  requestTransitionLane,
  ensureScheduleIsScheduled,
} from './ReactFiberRootScheduler';

// An unread store has no renderer yet. Each renderer remembers the previous
// value alongside the event's other work, without retaining the store.
type UnreadGroup = {
  lanes: Lanes,
  rank: number,
  // Only needed if a root commits while another keeps this group pending.
  partial: WeakMap<Object, number> | null,
  bases: WeakMap<Object, any> | null,
};
// A store points to its group, and a merged group points to its parent.
// The parent weakly keys the child map by the group so it can be collected
// when the last store in that group is collected.
const owners = new WeakMap<Object, UnreadGroup>();
let unreadLanes: Lanes = NoLanes;
let interleavedUnreadLanes: Lanes = NoLanes;
let partialCommits = 0;

function getGroup(lanes: Lanes): UnreadGroup {
  const storage = getLaneStorage(pickArbitraryLaneIndex(lanes));
  return storage.get(ReactSharedInternals) as any;
}

function findGroup(key: Object): UnreadGroup | void {
  let group = owners.get(key);
  // A merged group gave its map to its parent. A finished group has
  // neither a map nor a parent.
  while (group !== undefined && group.bases === null) group = owners.get(group);
  return group;
}

function join(group: UnreadGroup, key: Object, base: mixed): void {
  owners.set(key, group);
  (group.bases as any).set(key, base);
  if (group.partial !== null) group.partial.set(key, partialCommits);
}

function saveUnreadStore(store: ReactStore<any, any>, lanes: Lanes): void {
  const previous = findGroup(store);
  let group = previous;
  let rest = lanes & unreadLanes;
  if (group !== undefined) rest &= ~group.lanes;
  while (rest !== NoLanes) {
    let other = getGroup(rest);
    rest &= ~other.lanes;
    if (group === undefined) {
      group = other;
    } else {
      // Union by rank keeps lookups shallow even when lane numbers cycle.
      if (group.rank < other.rank) {
        const swap = group;
        group = other;
        other = swap;
      } else if (group.rank === other.rank) {
        group.rank++;
      }
      lanes |= other.lanes;
      join(group, other, other.bases);
      other.bases = null;
    }
  }
  if (group === undefined) {
    group = {lanes: NoLanes, rank: 0, partial: null, bases: new WeakMap()};
  }
  if (previous === undefined) join(group, store, store._committed);
  rest = lanes & ~group.lanes;
  group.lanes |= lanes;
  // Merging groups can move a lane that already has a hold.
  holdLanes(lanes & ~unreadLanes);
  unreadLanes |= lanes;
  while (rest !== NoLanes) {
    const index = pickArbitraryLaneIndex(rest);
    rest &= ~(1 << index);
    getLaneStorage(index).set(ReactSharedInternals, group);
  }
}

function getStoreLane(peek: boolean): Lane {
  const transition = ReactSharedInternals.T;
  // An explicit startTransition inside flushSync still wins.
  return transition === null && ReactSharedInternals.isFlushingSync
    ? SyncLane
    : peek
      ? peekTransitionLane()
      : requestTransitionLane(transition);
}

if (enableStore) {
  const previous = ReactSharedInternals.onStoreWrite;
  ReactSharedInternals.onStoreWrite = store => {
    if (previous !== undefined) previous(store);
    const lane = getStoreLane(false);
    interleavedUnreadLanes |= lane;
    saveUnreadStore(store, lane);
    ensureScheduleIsScheduled();
  };
}

export function retireStoreGroups(lanes: Lanes, root?: FiberRoot): void {
  let finished = unreadLanes & lanes & ~peekEntangledActionLane();
  if (!finished) return;
  finished &= ~getLanesWithPendingRoots(finished);
  if (root !== undefined) {
    // Another root can keep the group alive through a different lane
    // even if the lane we just committed is finished. A first read on
    // this root must not use a value from before this commit.
    let partial = lanes & unreadLanes & ~root.pendingLanes;
    while (partial !== NoLanes) {
      const group = getGroup(partial);
      partial &= ~group.lanes;
      if ((group.lanes & ~finished) === NoLanes) continue;
      if (group.partial === null) group.partial = new WeakMap();
      group.partial.set(root, ++partialCommits);
    }
  }
  unreadLanes &= ~finished;
  let remaining = finished;
  while (remaining !== NoLanes) {
    const index = pickArbitraryLaneIndex(remaining);
    remaining &= ~(1 << index);
    const group = getGroup(1 << index);
    group.lanes &= ~(1 << index);
    // Release all previous values, even if the stores are still alive.
    if (group.lanes === NoLanes) {
      group.bases = null;
      group.partial = null;
    }
    getLaneStorage(index).delete(ReactSharedInternals);
  }
  releaseLanes(finished);
}

// The owning root committed part of an unread group. Until this store
// publishes or loses that owner, the old base cannot match its screen.
const needsLatest = new WeakSet<ReactStore<any, any>>();

function observeStore<T, A>(
  store: ReactStore<T, A>,
  root: FiberRoot,
): StoreWork {
  if (store._owner !== null) {
    throw new Error(
      'A store can only be read by one React root at a time. Create a separate store for each root.',
    );
  }
  // The first read claims the store, even if the component later suspends.
  store._owner = root;
  store._notify = updateObservedStore;
  const work = trackStore(root, store);
  renderWork = work;
  const group = findGroup(store);
  if (group !== undefined) {
    const lanes = group.lanes;
    // A root commit only matters if the member had already joined.
    let stale = false;
    const read = (key: Object): any => {
      const owner: UnreadGroup = owners.get(key) as any;
      const partial = owner.partial;
      if (
        partial !== null &&
        (partial.get(root) || 0) > (partial.get(key) || 0)
      ) {
        stale = true;
      }
      const values = owner.bases === null ? read(owner) : owner.bases;
      const base = values.get(key);
      if (key === store) values.delete(key);
      return base;
    };
    const base = read(store);
    owners.delete(store);
    if (stale) {
      // This root already committed part of the group. The old base
      // is stale and only the latest value is available.
      if (lanes & (root.pendingLanes | peekEntangledActionLane())) {
        needsLatest.add(store);
      }
    } else {
      // An earlier unread write may already have advanced this base.
      // Hydration still needs the value in the server HTML.
      store._committed = getIsHydrating() ? store._initial : base;
    }
    // The parent may have already processed this lane before the write.
    // Retry with the store known to the root so both see the same work.
    if (
      (lanes & currentStoreLanes) !== NoLanes &&
      (lanes & (interleavedUnreadLanes | peekEntangledActionLane())) !== NoLanes
    ) {
      work.invalidated |= currentStoreLanes;
    }
    if ((lanes & (lanes - 1)) !== NoLanes) markRootEntangled(root, lanes);
    work.stores.set(store, lanes);
    const skipped = lanes & ~currentStoreLanes;
    work.skipped |= skipped;
    markSkippedUpdateLanes(skipped);
    return work;
  }
  owners.delete(store);
  if (getIsHydrating() && !is(store._committed, store._initial)) {
    // The store was updated before hydration. The server value is still
    // on screen, so treat the newer value as a pending transition.
    store._committed = store._initial;
    const lane = requestTransitionLane(null);
    work.stores.set(store, lane);
    work.skipped |= lane;
    markSkippedUpdateLanes(lane);
  }
  return work;
}

// One entry per store needing attention. NoLanes tracks a first read
// or last unsubscribe until the root finishes installing subscriptions.
type StoreWork = {
  stores: Map<ReactStore<any, any>, Lanes>,
  // Reset on each attempt. A write to a selected slot can invalidate a
  // partial tree even when Fiber would otherwise finish interleaved work.
  invalidated: Lanes,
  // Hidden work may apply a companion update outside the root's lanes.
  // Retry if it consumed a lane whose store value this attempt skipped.
  skipped: Lanes,
  consumed: Lanes,
  // A server boundary can contain a reader even before its first client
  // render. We know the fragment, but not which store(s) it depends on.
  dehydrated: null | Set<Fiber>,
  hydrationLanes: Lanes,
};
const storeWork = new WeakMap<FiberRoot, StoreWork>();

function getStoreWork(root: FiberRoot): StoreWork {
  let work = storeWork.get(root);
  if (work === undefined) {
    work = {
      stores: new Map(),
      invalidated: NoLanes,
      skipped: NoLanes,
      consumed: NoLanes,
      dehydrated: null,
      hydrationLanes: NoLanes,
    };
    storeWork.set(root, work);
  }
  return work;
}

export function deleteStoreBoundary(root: FiberRoot, fragment: Fiber): void {
  const work = storeWork.get(root);
  if (work !== undefined && work.dehydrated !== null) {
    const readers = work.dehydrated;
    readers.delete(fragment);
    if (readers.size === 0) {
      work.dehydrated = null;
      work.hydrationLanes = NoLanes;
    }
  }
}

export function commitStoreBoundary(
  root: FiberRoot,
  current: Fiber | null,
  finished: Fiber,
): void {
  if (current === null) {
    // Fizz's marker schedules an Update effect on the dehydrated mount.
    const fragment = finished.child;
    if (fragment !== null && fragment.tag === DehydratedFragment) {
      const work = getStoreWork(root);
      if (work.dehydrated === null) work.dehydrated = new Set();
      work.dehydrated.add(fragment);
    }
  } else if (
    current.child !== null &&
    current.child.tag === DehydratedFragment &&
    current.child !== finished.child
  ) {
    deleteStoreBoundary(root, current.child);
  }
}

function trackStore(root: FiberRoot, store: ReactStore<any, any>): StoreWork {
  const work = getStoreWork(root);
  if (!work.stores.has(store)) work.stores.set(store, NoLanes);
  return work;
}

function getReaders(store: ReactStore<any, any>): Set<Fiber> {
  if (store._readers === null) store._readers = new Set();
  return store._readers;
}

// Unread writes have no root to entangle at dispatch. Follow their
// connections and Fiber's entanglements, visiting only newly added lanes.
export function includeStoreLanes(root: FiberRoot, lanes: Lanes): Lanes {
  if (!(lanes & SyncLane) && !includesTransitionLane(lanes)) return lanes;
  if (!(lanes & unreadLanes)) {
    const work = storeWork.get(root);
    if (work === undefined || work.stores.size === 0) return lanes;
  }
  let added = lanes;
  do {
    const previous = lanes;
    lanes |= getEntangledLanes(root, added);
    let rest = added & unreadLanes;
    while (rest !== NoLanes) {
      const group = getGroup(rest);
      rest &= ~group.lanes;
      lanes |= root.pendingLanes & group.lanes;
    }
    added = lanes & ~previous;
  } while (added !== NoLanes);
  return lanes;
}

// A first read can suspend the shell before subscriptions are installed.
// Its skipped write needs to retry that mount, even without another update.
export function retryFirstStoreReads(root: FiberRoot, lanes: Lanes): void {
  const work = storeWork.get(root);
  if (work !== undefined) markRootStoreRetry(root, lanes, work.skipped);
}

export function isStoreRenderInvalid(
  root: FiberRoot,
  lanes: Lanes = currentStoreLanes,
): boolean {
  const work = storeWork.get(root);
  if (!work) return false;
  const missing = work.consumed & work.skipped;
  if (missing) markRootEntangled(root, lanes | missing);
  return !!missing || (work.invalidated & lanes) !== NoLanes;
}

let didReadEntangledStoreAction = false;
let renderWork: StoreWork | void;

export function hasStoreWork(): boolean {
  return renderWork !== undefined;
}

export function recordStoreCompanionLane(lane: Lanes): void {
  if (renderWork) renderWork.consumed |= lane;
}

export function prepareStoreRender(root: FiberRoot, lanes: Lanes): void {
  interleavedUnreadLanes = NoLanes;
  didReadEntangledStoreAction = false;
  const work = storeWork.get(root);
  renderWork = work;
  if (work === undefined) return;
  work.consumed = NoLanes;
  work.invalidated = NoLanes;
  const action = peekEntangledActionLane();
  let skipped = NoLanes;
  // A sibling's state update may be the only scheduled work for a write
  // whose only reader is still dehydrated.
  let changedLanes = (work.hydrationLanes | unreadLanes) & lanes;
  work.stores.forEach((writes, store) => {
    skipped |= writes & ~lanes;
    const included = lanes & writes;
    if (included === NoLanes) return;
    const changed =
      !is(store._transition, store._committed) || needsLatest.has(store);
    if (changed) changedLanes |= included;
    if ((included & action) !== NoLanes && (changed || included !== action)) {
      didReadEntangledStoreAction = true;
    }
  });
  if (work.dehydrated !== null && changedLanes !== NoLanes) {
    work.hydrationLanes |= changedLanes;
    // A higher priority hydration attempt can clear childLanes even if
    // it suspended. Reapply the dependency when we retry the update.
    work.dehydrated.forEach(fragment => {
      const boundary = fragment.return;
      if (boundary !== null) {
        boundary.lanes |= changedLanes;
        if (boundary.alternate !== null) {
          boundary.alternate.lanes |= changedLanes;
        }
        scheduleContextWorkOnParentPath(boundary, changedLanes, null);
      }
    });
  }
  work.skipped = skipped;
  markSkippedUpdateLanes(skipped);
}

// Suspend in beginWork after the root has pushed its context.
export function suspendIfStoreActionPending(): void {
  if (didReadEntangledStoreAction) {
    const action = peekEntangledActionThenable();
    if (action !== null) throw action;
    // The Action settled after the stack was prepared. Its final updates
    // may still be in the concurrent queue.
    if (renderWork) renderWork.invalidated |= currentStoreLanes;
  }
}

export function readStore<T, A>(
  store: ReactStore<T, A>,
  root: FiberRoot,
  fiber: Fiber,
): T {
  const work: StoreWork =
    store._owner === root
      ? (storeWork.get(root) as any)
      : observeStore(store, root);
  const writes = work.stores.get(store) || NoLanes;
  // As with a skipped hook update, preserve this work through an
  // intervening urgent render, including when the reader just mounted.
  fiber.lanes |= writes & ~currentStoreLanes;
  if (writes && needsLatest.has(store)) {
    // An urgent first read must retry with the companion work. Keep
    // requiring this if that attempt suspends before it can commit.
    work.consumed |= writes;
  }
  const value =
    (writes & currentStoreLanes) !== NoLanes
      ? store._transition
      : store._committed;
  // A conditional reader can discover a previously unobserved write
  // after we have already bailed out of a dehydrated sibling.
  if (
    work.dehydrated !== null &&
    (work.hydrationLanes & currentStoreLanes) === NoLanes &&
    !getIsHydrating() &&
    !is(value, store._initial)
  ) {
    work.hydrationLanes |= currentStoreLanes;
    work.invalidated |= currentStoreLanes;
  }
  return value;
}

// A resource can delay this commit while another root renders. Use the
// entangled lanes captured by completeRoot for this particular tree.
export function publishStores(root: FiberRoot, lanes: Lanes): Lanes {
  let remaining = NoLanes;
  const work = storeWork.get(root);
  if (work !== undefined) {
    if (renderWork === work) renderWork = undefined;
    work.hydrationLanes &= ~lanes;
    work.stores.forEach((writes, store) => {
      const included = writes & lanes;
      if (included !== NoLanes) {
        needsLatest.delete(store);
        store._committed = store._transition;
        work.stores.set(store, writes & ~lanes);
      }
      remaining |= writes & ~lanes;
    });
  }
  return remaining;
}

function updateObservedStore<T, A>(
  store: ReactStore<T, A>,
  nextTransition: T,
  action: A,
): void {
  const root = store._owner;
  if (root === null) return;
  const isRenderPhaseUpdate = isStoreUpdateDuringRender(root);
  if (__DEV__ && isRenderPhaseUpdate) {
    // Unlike the state of a component, a store is shared, so updating it
    // during render is a side effect.
    warnAboutStoreUpdateInRenderDEV();
  }

  if (__DEV__ && store._reducer !== null) {
    const reducer = store._reducer;
    let strict = false;
    getReaders(store).forEach(reader => {
      if ((reader.mode & StrictLegacyMode) !== 0) strict = true;
    });
    if (strict) {
      const dispatcher = ReactSharedInternals.H;
      ReactSharedInternals.H = null;
      try {
        reducer(store._transition, action);
      } finally {
        ReactSharedInternals.H = dispatcher;
      }
    }
  }
  const work: StoreWork = storeWork.get(root) as any;
  const writes = work.stores.get(store) || NoLanes;
  const activeLanes = renderWork === work ? currentStoreLanes : NoLanes;
  const renderLane =
    isRenderPhaseUpdate && includesOnlyTransitions(currentStoreLanes)
      ? pickArbitraryLane(currentStoreLanes)
      : NoLanes;
  if (is(nextTransition, store._transition)) {
    if (writes === NoLanes) return;
    // Equal writes can still tie pending work to a companion update.
    // Peeking avoids marking an event as a transition if we bail out.
    const pendingLane = renderLane || getStoreLane(true);
    if (
      (writes & pendingLane) !== NoLanes &&
      (isRenderPhaseUpdate ||
        (!(activeLanes & pendingLane) &&
          root.cancelPendingCommit === null &&
          root.timeoutHandle === noTimeout))
    ) {
      return;
    }
  }
  checkForStoreUpdateLoop(root);
  const lane = renderLane || getStoreLane(false);
  const alreadyPending = (writes & lane) !== NoLanes;

  // Restart if this attempt includes the old or new lane, even if
  // the event reused the lane while React was yielded.
  work.invalidated |= writes | lane;
  store._transition = nextTransition;
  work.stores.set(store, writes | lane);
  // Every write to this store shares a single upcoming value. Include
  // the companion updates on the earlier lanes, even for flushSync.
  if (writes !== NoLanes && !alreadyPending) {
    markRootEntangled(root, writes | lane);
  }

  const hostRoot = root.current;
  if (!alreadyPending || enableSchedulingProfiler) {
    getReaders(store).forEach(fiber => {
      enqueueConcurrentStoreUpdate(root, fiber, lane);
      if (enableSchedulingProfiler) markStateUpdateScheduled(fiber, lane);
    });
  }
  let source = hostRoot;
  if ((__DEV__ || enableUpdaterTracking) && !isRenderPhaseUpdate) {
    source = getReaders(store).values().next().value || hostRoot;
  }
  scheduleUpdateOnFiber(root, source, lane);
}

type Reads = Set<ReactStore<any, any>> | Array<any>;

export function getStoreReads(fiber: Fiber | null): Reads | null {
  if (fiber === null) return null;
  const state: any = fiber.updateQueue;
  return state === null ? null : state.storeReads || null;
}

function subscribeStore(store: ReactStore<any, any>, fiber: Fiber): void {
  getReaders(store).add(fiber);
  // A write between the first read and subscription missed this Fiber.
  const root: FiberRoot = store._owner as any;
  const work: StoreWork = storeWork.get(root) as any;
  const missed = (work.stores.get(store) || NoLanes) & ~fiber.lanes;
  if (missed !== NoLanes) {
    enqueueConcurrentStoreUpdate(root, fiber, pickArbitraryLane(missed));
  }
}

function unsubscribeStore(store: ReactStore<any, any>, fiber: Fiber): void {
  const readers = store._readers;
  if (readers !== null) {
    readers.delete(fiber);
    if (fiber.alternate !== null) readers.delete(fiber.alternate);
    if (readers.size === 0 && store._owner !== null) {
      trackStore(store._owner, store);
    }
  }
}

export function commitStoreReads(
  current: Fiber | null,
  finished: Fiber | null,
): void {
  const prev: Reads | null = getStoreReads(current);
  const next: Reads | null = getStoreReads(finished);
  if (prev === next) return;
  if (current !== null && prev !== null) {
    if (Array.isArray(prev)) {
      for (let i = 0; i < prev.length; i += 2) {
        unsubscribeStore(prev[i], current);
      }
    } else {
      prev.forEach(store => unsubscribeStore(store, current));
    }
  }
  if (finished !== null && next !== null) {
    if (!Array.isArray(next)) {
      next.forEach(store => subscribeStore(store, finished));
      return;
    }
    let stale = false;
    for (let i = 0; i < next.length; i += 2) {
      const store = next[i];
      subscribeStore(store, finished);
      // Hydration reads the creation value to match the server.
      if (!is(next[i + 1], store._committed)) stale = true;
    }
    if (stale) {
      const root = next[0]._owner;
      enqueueConcurrentStoreUpdate(root, finished, SyncLane);
      scheduleUpdateOnFiber(root, finished, SyncLane);
    }
  }
}

export function mergeStoreReads(
  target: Set<ReactStore<any, any>>,
  reads: Set<ReactStore<any, any>>,
): void {
  reads.forEach(store => target.add(store));
}

// Called when a component suspends. The primary children of the Suspense
// boundary are thrown away if the boundary shows its fallback, so they won't
// subscribe to the stores they read. Collect the stores read by the component
// that suspended and the components above it, up to the boundary: those are
// the reads that can change what it renders. A store update then retries the
// boundary, like an update to a context they read.
export function collectStoreReadsOfSuspendedTree(
  sourceFiber: Fiber | null,
  boundary: Fiber,
  stores: Set<ReactStore<any, any>> | null,
): Set<ReactStore<any, any>> | null {
  if (renderWork === undefined) return stores;
  let fiber: Fiber | null = sourceFiber;
  while (fiber !== null && fiber !== boundary) {
    const reads = getStoreReads(fiber);
    if (reads !== null) {
      if (stores === null) stores = new Set();
      if (Array.isArray(reads)) {
        for (let i = 0; i < reads.length; i += 2) {
          stores.add(reads[i]);
        }
      } else {
        // If a fallback suspends, its primary children may have read a store
        // that can unblock them before the fallback finishes loading.
        mergeStoreReads(stores, reads);
      }
    }
    fiber = fiber.return;
  }
  return stores;
}

export function commitStores(root: FiberRoot): void {
  const work = storeWork.get(root);
  if (work === undefined) return;
  work.stores.forEach((writes, store) => {
    const readers = store._readers;
    if (readers === null || readers.size === 0) {
      // A remount can race the transition that lost its last reader.
      // Keep the old base weakly, just as if the write had no reader.
      if (writes !== NoLanes) saveUnreadStore(store, writes);
      needsLatest.delete(store);
      store._owner = null;
      store._notify = null;
      store._readers = null;
      store._committed = store._transition;
    } else if (writes !== NoLanes) {
      return;
    }
    work.stores.delete(store);
  });
}
