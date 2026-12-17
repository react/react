/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Per-lane WeakMap storage shared by all roots with pending work on a lane.
// Entries stay alive until the last root finishes committing that lane (or an
// event / async action ends for calls outside a render).
//
// Suspended boundaries and lists, dehydrated boundaries, and hidden Activity
// trees also hold references on their memoizedState so later retries,
// hydration, or reveals can pick up where the earlier render left off.

import type {Fiber, LaneStorage} from './ReactInternalTypes';
import type {Lane, Lanes} from './ReactFiberLane';
import type {StackCursor} from './ReactFiberStack';
import type {OffscreenState} from './ReactFiberOffscreenComponent';
import type {
  SuspenseState,
  SuspenseListRenderState,
} from './ReactFiberSuspenseComponent';
import type {ActivityState} from './ReactFiberActivityComponent';

import {enableLegacyHidden} from 'shared/ReactFeatureFlags';
import {
  disableLaneStorage,
  NoLanes,
  RetryLanes,
  OffscreenLane,
  HydrationLanes,
  getLaneStorage,
  holdLanes,
  releaseLanes,
  pickArbitraryLaneIndex,
} from './ReactFiberLane';
import {createCursor, push, pop} from './ReactFiberStack';
import {
  ActivityComponent,
  LegacyHiddenComponent,
  OffscreenComponent,
} from './ReactWorkTags';
import {ensureScheduleIsScheduled} from './ReactFiberRootScheduler';
import {
  getWorkInProgressRootRenderLanes,
  getWorkInProgressRoot,
  peekLaneOutsideRender,
} from './ReactFiberWorkLoop';

// Nearest-first list of held storages. Shared between boundary state and the
// render stack so nested boundaries can share a common outer tail.
export type HeldLaneStorage = {
  +storage: LaneStorage,
  +next: HeldLaneStorage | null,
};

export {
  getLaneStorage,
  peekLaneStorage,
  getLanesWithStorage,
} from './ReactFiberLane';

let lanesHeldByCurrentEvent: Lanes = NoLanes;

// Hold the lane until the end of the event so a later update can use it.
export function getOwnLaneOutsideRender(): Lane {
  const lane = peekLaneOutsideRender();
  if ((lanesHeldByCurrentEvent & lane) === NoLanes) {
    holdLanes(lane);
    lanesHeldByCurrentEvent |= lane;
    ensureScheduleIsScheduled();
  }
  return lane;
}

export function endLaneStorageEvent(): void {
  releaseLanes(lanesHeldByCurrentEvent);
  lanesHeldByCurrentEvent = NoLanes;
}

// Pushed and popped alongside the Suspense handler.
const heldStorageCursor: StackCursor<HeldLaneStorage | null> =
  createCursor(null);

// Prepends `held` onto `outer`, reusing the common tail to avoid allocating
// when a holder is entered in the same context that captured it.
function joinHeldLaneStorage(
  held: HeldLaneStorage | null,
  outer: HeldLaneStorage | null,
): HeldLaneStorage | null {
  if (outer === null) {
    return held;
  }
  if (held === null || held === outer) {
    return outer;
  }
  const rest = joinHeldLaneStorage(held.next, outer);
  return rest === held.next ? held : {storage: held.storage, next: rest};
}

export function pushHeldLaneStorage(fiber: Fiber): void {
  if (disableLaneStorage) {
    return;
  }
  let current = fiber.alternate;
  if (current === null && fiber.tag === OffscreenComponent) {
    // When a dehydrated Activity switches to client rendering, it pops its
    // own handler before mounting a new Offscreen child. Read the held
    // storage from the parent Activity's previous state.
    const parent = fiber.return;
    if (
      parent !== null &&
      parent.tag === ActivityComponent &&
      parent.memoizedState === null
    ) {
      current = parent.alternate;
    }
  }
  const state:
    | SuspenseState
    | SuspenseListRenderState
    | ActivityState
    | OffscreenState
    | null = current !== null ? current.memoizedState : null;
  push(
    heldStorageCursor,
    joinHeldLaneStorage(
      state !== null ? state.laneStorage : null,
      heldStorageCursor.current,
    ),
    fiber,
  );
}

// Replaces enclosing held storage so hidden Activity writes stay isolated.
export function pushHiddenOffscreenLaneStorage(offscreenFiber: Fiber): void {
  if (disableLaneStorage) {
    return;
  }
  const state: OffscreenState = offscreenFiber.memoizedState;
  push(heldStorageCursor, state.laneStorage, offscreenFiber);
}

export function reuseHeldLaneStorageOnStack(fiber: Fiber): void {
  if (disableLaneStorage) {
    return;
  }
  push(heldStorageCursor, heldStorageCursor.current, fiber);
}

export function popHeldLaneStorage(fiber: Fiber): void {
  if (disableLaneStorage) {
    return;
  }
  pop(heldStorageCursor, fiber);
}

// Inside a holder, these lanes continue earlier work rather than starting a
// fresh update, so they don't get lane storage of their own.
const LanesOfWaitingWork: Lanes = RetryLanes | OffscreenLane | HydrationLanes;

export function getOwnLanesInRender(): Lanes {
  // A synchronous flush can include an extra lane just to indicate priority.
  // Only lanes pending on this root are held by it.
  const root = getWorkInProgressRoot();
  const lanes =
    root === null
      ? NoLanes
      : getWorkInProgressRootRenderLanes() & root.pendingLanes;
  return heldStorageCursor.current !== null
    ? lanes & ~LanesOfWaitingWork
    : lanes;
}

export function getHeldLaneStorageInRender(): HeldLaneStorage | null {
  return heldStorageCursor.current;
}

// Eagerly allocates own lanes' storage so sibling boundaries share the same
// WeakMap even if nothing was written before they suspended.
export function getLaneStorageOfPosition(): HeldLaneStorage | null {
  if (disableLaneStorage) {
    return null;
  }
  let list = heldStorageCursor.current;
  let remaining = getOwnLanesInRender();
  while (remaining !== NoLanes) {
    const index = pickArbitraryLaneIndex(remaining);
    remaining &= ~(1 << index);
    list = {storage: getLaneStorage(index), next: list};
  }
  return list;
}

export function getHiddenLaneStorage(
  offscreenFiber: Fiber,
): HeldLaneStorage | null {
  if (
    disableLaneStorage ||
    (enableLegacyHidden && offscreenFiber.tag === LegacyHiddenComponent)
  ) {
    return null;
  }
  const state: OffscreenState | null = offscreenFiber.memoizedState;
  if (state !== null && state.laneStorage !== null) {
    return state.laneStorage;
  }
  return {storage: new WeakMap(), next: null};
}
