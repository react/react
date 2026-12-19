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
import {enableStore, enableSchedulingProfiler} from 'shared/ReactFeatureFlags';
import ReactSharedInternals from 'shared/ReactSharedInternals';
import is from 'shared/objectIs';
import {
  NoLanes,
  includesOnlyTransitions,
  isTransitionLane,
  holdLanes,
  releaseLanes,
  markRootEntangled,
  pickArbitraryLane,
  pickArbitraryLaneIndex,
} from './ReactFiberLane';
import {getLaneStorage, peekLaneStorage} from './ReactFiberLaneStorage';
import {
  peekEntangledActionLane,
  peekEntangledActionThenable,
} from './ReactFiberAsyncAction';
import {
  requestTransitionLane,
  ensureScheduleIsScheduled,
} from './ReactFiberRootScheduler';
import {
  getWorkInProgressRoot,
  workInProgressRootEntangledRenderLanes,
  renderDidSuspendDelayIfPossible,
  isStoreRenderPhaseUpdate,
  markStoreRenderPhaseUpdate,
  scheduleUpdateOnFiber,
  interruptStoreRender,
  checkForStoreUpdateLoop,
} from './ReactFiberWorkLoop';
import {enqueueConcurrentStoreUpdate} from './ReactFiberConcurrentUpdates';
import {markStateUpdateScheduled} from './ReactFiberDevToolsHook';
import {DehydratedFragment} from './ReactWorkTags';
import {scheduleContextWorkOnParentPath} from './ReactFiberNewContext';

type Store = ReactStore<any>;
type PendingStoreUpdate = {committed: any, lanes: Lanes};
// A suspended root can be linked to arbitrarily many short-lived stores.
// Keep one weak index per root lane. All lanes for a store on this root
// point at the same pending value. Releasing a lane drops its entire index,
// even if the store stays alive or another root still holds the same bit.
type PendingLane = {
  lane: Lane,
  owner: RootStores | null,
  values: WeakMap<Store, PendingStoreUpdate> | null,
};
type RootStores = {
  pending: Map<Lane, PendingLane>,
  entangle: Set<Lanes> | null,
};
const storeLanes = new WeakMap<Store, Set<PendingLane>>();
const roots = new WeakMap<FiberRoot, RootStores>();

function getRootStores(root: FiberRoot): RootStores {
  let state = roots.get(root);
  if (state === undefined) {
    state = {pending: new Map(), entangle: null};
    roots.set(root, state);
  }
  return state;
}

// A released entry has no path to any root, store, or previous value.
// Prune these handles on access because weak keys cannot be enumerated.
function getPendingLanes(store: Store): Set<PendingLane> | void {
  const entries = storeLanes.get(store);
  if (entries !== undefined) {
    entries.forEach(entry => {
      if (entry.owner === null) entries.delete(entry);
    });
    if (entries.size !== 0) return entries;
    storeLanes.delete(store);
  }
}

function addPendingWrite(
  state: RootStores,
  store: Store,
  committed: any,
  lanes: Lanes,
): void {
  const previous = getPendingWrite(state, store);
  const pending = previous === undefined ? {committed, lanes} : previous;
  if (previous !== undefined) lanes &= ~previous.lanes;
  let entries = storeLanes.get(store);
  if (entries === undefined) {
    entries = new Set();
    storeLanes.set(store, entries);
  }
  while (lanes !== NoLanes) {
    const lane = pickArbitraryLane(lanes);
    lanes &= ~lane;
    let entry = state.pending.get(lane);
    if (entry === undefined || entry.values === null) {
      const values = new WeakMap<Store, PendingStoreUpdate>();
      values.set(store, pending);
      entry = {lane, owner: state, values};
      state.pending.set(lane, entry);
    } else {
      entry.values.set(store, pending);
    }
    entries.add(entry);
  }
}

// A state update can precede the first store write. Record participation
// even when this event reuses a bit the root already holds.
type StoreEvent = {
  lane: Lane,
  roots: Map<RootStores, Lanes>,
  writes: Map<Store, any>,
};
let currentEvent: StoreEvent | null = null;

function getEvent(lane: Lane): StoreEvent {
  if (currentEvent === null) {
    currentEvent = {lane, roots: new Map(), writes: new Map()};
  }
  return currentEvent;
}

export function trackStoreEventRoot(root: FiberRoot, lane: Lane): void {
  if (isTransitionLane(lane)) {
    getEvent(lane).roots.set(getRootStores(root), lane);
  }
}

// Schedule the fibers that actually read the store. Until the first
// subscriber commits, a retry of the observing lanes can unblock a mount.
type Subscription = {
  readers: Set<Fiber>,
  observing: Lanes,
};
const subscriptions = new WeakMap<Store, Map<FiberRoot, Subscription>>();

function getSubscription(store: Store, root: FiberRoot): Subscription {
  let byRoot = subscriptions.get(store);
  if (byRoot === undefined) {
    byRoot = new Map();
    subscriptions.set(store, byRoot);
  }
  let sub = byRoot.get(root);
  if (sub === undefined) {
    sub = {readers: new Set(), observing: NoLanes};
    byRoot.set(root, sub);
  }
  return sub;
}

function scheduleReaders(root: FiberRoot, sub: Subscription, lane: Lane): void {
  let source = root.current;
  sub.readers.forEach(fiber => {
    source = fiber;
    enqueueConcurrentStoreUpdate(root, fiber, lane);
    if (enableSchedulingProfiler) markStateUpdateScheduled(fiber, lane);
  });
  // The render-phase warning names the component doing the write. Avoid
  // also reporting a setState warning for one of its subscribers.
  const duringRender = isStoreRenderPhaseUpdate(lane);
  scheduleUpdateOnFiber(root, duringRender ? root.current : source, lane);
  // If this attempt suspends, retry it with the write it scheduled. The
  // in-progress tree keeps reading its original values until then.
  if (
    root === getWorkInProgressRoot() &&
    duringRender &&
    includesOnlyTransitions(workInProgressRootEntangledRenderLanes)
  ) {
    queueEntanglement(
      getRootStores(root),
      workInProgressRootEntangledRenderLanes | lane,
    );
  }
  if (sub.observing !== NoLanes) {
    let observing = sub.observing;
    while (observing !== NoLanes) {
      const bit = pickArbitraryLane(observing);
      observing &= ~bit;
      if (isTransitionLane(bit)) markRootEntangled(root, bit | lane);
    }
  }
}

if (enableStore) {
  const previous = ReactSharedInternals.onStoreWrite;
  ReactSharedInternals.onStoreWrite = (store, next) => {
    if (previous !== undefined) previous(store, next);
    const before = store._latest;
    const entries = getPendingLanes(store);
    // An equal replacement can still connect two pending transitions.
    if (is(before, next) && entries === undefined) return;
    checkForStoreUpdateLoop();
    const lane = requestTransitionLane(ReactSharedInternals.T);
    markStoreRenderPhaseUpdate(lane);
    const event = getEvent(lane);
    if (event.writes.size === 0) {
      holdLanes(lane);
    }
    ensureScheduleIsScheduled();
    if (!event.writes.has(store)) event.writes.set(store, before);
    const subscribers = subscriptions.get(store);
    if (subscribers !== undefined) {
      subscribers.forEach((sub, root) => scheduleReaders(root, sub, lane));
    }
  };
}

export function finishStoreEvent(): void {
  const event = currentEvent;
  if (event === null) return;
  const {writes, lane, roots: participants} = event;
  if (peekEntangledActionLane() !== NoLanes) {
    // A render that started before the Action must also suspend on it.
    const rendering = getWorkInProgressRoot();
    if (rendering === null) return;
    const state = roots.get(rendering);
    if (state === undefined || state.pending.size === 0) return;
    writes.forEach((before, store) => {
      const pending = getPendingWrite(state, store);
      if (pending !== undefined) interruptStoreRender(rendering, pending.lanes);
    });
    return;
  }
  if (writes.size === 0) {
    currentEvent = null;
    return;
  }
  // A first reader may have skipped an open event and suspended before
  // committing. Wake it before assigning the rest of this event's writes.
  writes.forEach((before, store) => {
    const subscribers = subscriptions.get(store);
    if (subscribers !== undefined) {
      subscribers.forEach((sub, root) => {
        if (
          sub.observing !== NoLanes &&
          !participants.has(getRootStores(root))
        ) {
          scheduleReaders(root, sub, lane);
        }
      });
    }
  });
  // Check before merging older lanes. The event could reuse a lane.
  const root = getWorkInProgressRoot();
  let scheduled = false;
  if (root !== null && participants.size !== 0) {
    const state = roots.get(root);
    scheduled = state !== undefined && participants.has(state);
  }
  // Discover all overlaps first. A write to an unread store can associate
  // every other write in the event with older work on one particular root.
  writes.forEach((before, store) => {
    const entries = storeLanes.get(store);
    if (entries === undefined) return;
    entries.forEach(entry => {
      const state = entry.owner;
      if (state !== null) {
        participants.set(
          state,
          (participants.get(state) || NoLanes) | entry.lane,
        );
      }
    });
  });
  currentEvent = null;
  participants.forEach((lanes, state) => {
    writes.forEach((before, store) => {
      addPendingWrite(state, store, before, lanes);
    });
    if ((lanes & (lanes - 1)) !== NoLanes) {
      queueEntanglement(state, lanes);
    }
  });
  releaseLanes(lane);
  if (root !== null) {
    const state = roots.get(root);
    if (state !== undefined) {
      const lanes = participants.get(state) || NoLanes;
      // If the event only replaced unread values in the current lanes,
      // let the first reader pick them up. Restarting could starve it.
      if (
        scheduled ||
        (lanes & ~workInProgressRootEntangledRenderLanes) !== NoLanes
      ) {
        interruptStoreRender(root, lanes);
      }
    }
  }
}

function queueEntanglement(state: RootStores, lanes: Lanes): void {
  if (state.entangle === null) state.entangle = new Set();
  state.entangle.add(lanes);
}

// Resolve the root handle when the root starts work, before React computes
// the effective render lanes. No root reference survives in the event.
export function entangleStoreUpdates(root: FiberRoot): void {
  const state = roots.get(root);
  if (state !== undefined && state.entangle !== null) {
    state.entangle.forEach(lanes =>
      markRootEntangled(root, lanes & root.pendingLanes),
    );
    state.entangle = null;
  }
}

// Runs before markRootFinished releases this root's lane storage. Another
// root can still be using the same bit and must keep its own subscriptions.
export function finishStoreLanes(root: FiberRoot, remaining: Lanes): void {
  let released = root.pendingLanes & ~remaining;
  const state = roots.get(root);
  if (state !== undefined) {
    if (currentEvent !== null && (currentEvent.lane & released) !== NoLanes) {
      currentEvent.roots.delete(state);
    }
    state.pending.forEach((entry, lane) => {
      if ((lane & remaining) === NoLanes) {
        state.pending.delete(lane);
        entry.owner = null;
        entry.values = null;
      }
    });
  }
  while (released !== NoLanes) {
    const index = pickArbitraryLaneIndex(released);
    const lane = 1 << index;
    released &= ~lane;
    const storage = peekLaneStorage(index);
    if (storage === null) continue;
    const observed: Array<Store> | void = storage.get(root);
    if (observed !== undefined) {
      storage.delete(root);
      for (let i = 0; i < observed.length; i++) {
        const byRoot = subscriptions.get(observed[i]);
        const sub = byRoot && byRoot.get(root);
        if (byRoot !== undefined && sub !== undefined) {
          sub.observing &= ~lane;
          if (sub.observing === NoLanes && sub.readers.size === 0)
            byRoot.delete(root);
        }
      }
    }
  }
}

// An offscreen tree can defer an update in its base lanes. Until a store
// write on that lane commits on the root, the companion update must wait too.
export function getStoreBaseLanes(baseLanes: Lanes): Lanes {
  const root = getWorkInProgressRoot();
  if (root === null) return baseLanes;
  const state = roots.get(root);
  if (state !== undefined) {
    state.pending.forEach(pending => {
      baseLanes &= ~pending.lane;
    });
  }
  return baseLanes;
}

// A hidden reader may be deferred without ever calling use. Wait before
// processing its lane so the root cannot retire an unfinished action.
export function suspendIfStoreActionPending(): void {
  const event = currentEvent;
  if (event === null || event.writes.size === 0) return;
  const action = peekEntangledActionThenable();
  if (action === null) return;
  const root = getWorkInProgressRoot();
  if (root === null) return;
  const state = roots.get(root);
  if (state === undefined) return;
  const lanes = workInProgressRootEntangledRenderLanes;
  if (((event.roots.get(state) || NoLanes) & lanes) !== NoLanes) throw action;
  event.writes.forEach((value, store) => {
    const pending = getPendingWrite(state, store);
    if (pending !== undefined && (pending.lanes & lanes) !== NoLanes) {
      throw action;
    }
  });
}

const waitForEntangledWork = {then() {}};

export function readStore<T>(
  store: ReactStore<T>,
  root: FiberRoot,
  hydrating: boolean,
): T {
  const lanes = workInProgressRootEntangledRenderLanes;
  const sub = getSubscription(store, root);
  if (sub.readers.size === 0) {
    let observing = lanes & root.pendingLanes & ~sub.observing;
    sub.observing |= observing;
    while (observing !== NoLanes) {
      const index = pickArbitraryLaneIndex(observing);
      observing &= ~(1 << index);
      const storage = getLaneStorage(index);
      let list = storage.get(root);
      if (list === undefined) storage.set(root, (list = []));
      list.push(store);
    }
  }
  if (hydrating) return store._initial;
  const pending = getPendingWrite(roots.get(root), store);
  const event = currentEvent;
  const open = event !== null && event.writes.has(store) ? event : null;
  const includesOpenWrite =
    open !== null &&
    (open.lane & lanes) !== NoLanes &&
    !isStoreRenderPhaseUpdate(open.lane);
  const writes = pending === undefined ? NoLanes : pending.lanes;
  if (includesOpenWrite) {
    const action = peekEntangledActionThenable();
    if (action !== null) throw action;
  }
  if ((writes & lanes) !== NoLanes) {
    if ((writes & ~lanes) !== NoLanes) {
      // Only the first and last values exist. The pending lanes have
      // already been entangled, so retry as part of that work.
      renderDidSuspendDelayIfPossible();
      throw waitForEntangledWork;
    }
  } else if (
    dehydrated.has(root) &&
    (open === null ||
      !includesOpenWrite ||
      !open.roots.has(getRootStores(root)))
  ) {
    // The visible HTML may predate even the value the write replaced.
    return store._initial;
  } else if (pending !== undefined) {
    return pending.committed;
  }
  if (open !== null && !includesOpenWrite) {
    return open.writes.get(store) as any;
  }
  return store._latest;
}

// Recompute the mask from this root's live entries. A released bit can be
// reused for unrelated work before this store is read again.
function getPendingWrite(
  state: RootStores | void,
  store: Store,
): PendingStoreUpdate | void {
  if (state === undefined || state.pending.size === 0) return;
  const entries = storeLanes.get(store);
  if (entries === undefined) return;
  let lanes = NoLanes;
  let pending;
  entries.forEach(entry => {
    if (entry.owner === state && entry.values !== null) {
      lanes |= entry.lane;
      if (pending === undefined) pending = entry.values.get(store);
    }
  });
  if (pending !== undefined) pending.lanes = lanes;
  return pending;
}

type Reads = Set<ReactStore<any>> | Array<any>;

export function getStoreReads(fiber: Fiber | null): Reads | null {
  if (fiber === null) return null;
  const state: any = fiber.updateQueue;
  return state === null ? null : state.storeReads || null;
}

function includesStore(reads: Reads | null, store: Store): boolean {
  if (reads === null) return false;
  if (!Array.isArray(reads)) return reads.has(store);
  for (let i = 0; i < reads.length; i += 2) if (reads[i] === store) return true;
  return false;
}

function dropReader(
  root: FiberRoot,
  fiber: Fiber,
  store: Store,
  next: Reads | null,
): void {
  if (includesStore(next, store)) return;
  const byRoot = subscriptions.get(store);
  const sub = byRoot && byRoot.get(root);
  if (byRoot !== undefined && sub !== undefined) {
    sub.readers.delete(fiber);
    if (fiber.alternate !== null) sub.readers.delete(fiber.alternate);
    if (sub.readers.size === 0 && sub.observing === NoLanes)
      byRoot.delete(root);
  }
}

function subscribe(
  root: FiberRoot,
  fiber: Fiber,
  store: Store,
  prev: Reads | null,
): void {
  if (!includesStore(prev, store)) {
    getSubscription(store, root).readers.add(fiber);
  }
}

export function commitStoreReads(
  root: FiberRoot,
  current: Fiber | null,
  finished: Fiber | null,
): void {
  const prev = getStoreReads(current);
  const next = getStoreReads(finished);
  if (prev === next) return;
  if (current !== null && prev !== null) {
    if (Array.isArray(prev)) {
      for (let i = 0; i < prev.length; i += 2) {
        if (!Array.isArray(next) || next[i] !== prev[i]) {
          dropReader(root, current, prev[i], next);
        }
      }
    } else {
      prev.forEach(store => dropReader(root, current, store, next));
    }
  }
  if (finished === null || next === null) return;
  if (!Array.isArray(next)) {
    next.forEach(store => subscribe(root, finished, store, prev));
    return;
  }
  for (let i = 0; i < next.length; i += 2) {
    const store = next[i];
    const value = next[i + 1];
    if (!Array.isArray(prev) || prev[i] !== store) {
      subscribe(root, finished, store, prev);
    }
    if (!is(value, store._latest)) {
      // A skipped write or a write between render and mutation. The next
      // urgent reader must see what actually made it onto the screen.
      const pending = getPendingWrite(roots.get(root), store);
      const event = currentEvent;
      if (pending !== undefined) {
        pending.committed = value;
        if ((pending.lanes & finished.lanes) === NoLanes) {
          enqueueConcurrentStoreUpdate(
            root,
            finished,
            pickArbitraryLane(pending.lanes),
          );
        }
      } else if (
        event !== null &&
        event.writes.has(store) &&
        event.roots.has(getRootStores(root)) &&
        (event.lane & root.pendingLanes) !== NoLanes
      ) {
        enqueueConcurrentStoreUpdate(root, finished, event.lane);
      } else {
        const lane = requestTransitionLane(ReactSharedInternals.T);
        addPendingWrite(getRootStores(root), store, value, lane);
        enqueueConcurrentStoreUpdate(root, finished, lane);
        scheduleUpdateOnFiber(root, finished, lane);
      }
    }
  }
}
export function mergeStoreReads(
  target: Set<ReactStore<any>>,
  reads: Set<ReactStore<any>>,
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
  stores: Set<ReactStore<any>> | null,
): Set<ReactStore<any>> | null {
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

// Fizz cannot transfer the identity of arbitrary stores. While hydrating,
// treat each remaining boundary as a potential consumer of a store update.
const dehydrated = new WeakMap<FiberRoot, Set<Fiber>>();

export function deleteStoreBoundary(root: FiberRoot, fragment: Fiber): void {
  const boundaries = dehydrated.get(root);
  if (boundaries !== undefined) {
    boundaries.delete(fragment);
    if (boundaries.size === 0) dehydrated.delete(root);
  }
}

export function commitStoreBoundary(
  root: FiberRoot,
  current: Fiber | null,
  finished: Fiber,
): void {
  if (current === null) {
    const fragment = finished.child;
    if (fragment !== null && fragment.tag === DehydratedFragment) {
      let boundaries = dehydrated.get(root);
      if (boundaries === undefined)
        dehydrated.set(root, (boundaries = new Set()));
      boundaries.add(fragment);
    }
  } else if (
    current.child !== null &&
    current.child.tag === DehydratedFragment &&
    current.child !== finished.child
  ) {
    deleteStoreBoundary(root, current.child);
  }
}

export function prepareStoreHydration(root: FiberRoot, lanes: Lanes): void {
  const boundaries = dehydrated.get(root);
  if (boundaries === undefined) return;
  const state = roots.get(root);
  if (state === undefined) return;
  let writes = NoLanes;
  // A mount effect's transition can render before finishStoreEvent
  // moves its writes into state.pending.
  const event = currentEvent;
  if (event !== null && event.writes.size !== 0) {
    writes |= (event.roots.get(state) || NoLanes) & lanes;
  }
  state.pending.forEach(pending => {
    writes |= pending.lane & lanes;
  });
  if (writes === NoLanes) return;
  boundaries.forEach(fragment => {
    const boundary = fragment.return;
    if (boundary !== null) {
      boundary.lanes |= writes;
      if (boundary.alternate !== null) boundary.alternate.lanes |= writes;
      scheduleContextWorkOnParentPath(boundary, writes, null);
    }
  });
}
