/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {FiberRoot} from './ReactInternalTypes';
import type {TransitionTypes} from 'react/src/ReactTransitionType';
import type {Lane, Lanes} from './ReactFiberLane';

import {
  enableViewTransition,
  enableOptimisticTransitions,
} from 'shared/ReactFeatureFlags';
import {
  NoLane,
  NoLanes,
  createLaneMap,
  includesTransitionLane,
  laneToIndex,
  pickArbitraryLaneIndex,
} from './ReactFiberLane';

export function queueTransitionTypes(
  root: FiberRoot,
  transitionTypes: TransitionTypes,
  // The lane the Transition's updates were assigned, if any.
  lane: Lane,
): void {
  if (enableViewTransition) {
    if (enableOptimisticTransitions) {
      // The optimistic version of a Transition commits separately from the
      // Transition itself, and other Transitions can commit in between. So the
      // types are stored per lane, and each commit gets the types of the
      // Transitions it includes.
      if (lane === NoLane || (root.pendingLanes & lane) === NoLanes) {
        // This Transition didn't schedule any work on this root.
        return;
      }
      let transitionTypesByLane = root.transitionTypesByLane;
      if (transitionTypesByLane === null) {
        transitionTypesByLane = root.transitionTypesByLane =
          createLaneMap(null);
      }
      const index = laneToIndex(lane);
      let queued = transitionTypesByLane[index];
      if (queued === null) {
        queued = transitionTypesByLane[index] = [];
      }
      for (let i = 0; i < transitionTypes.length; i++) {
        const transitionType = transitionTypes[i];
        if (queued.indexOf(transitionType) === -1) {
          queued.push(transitionType);
        }
      }
      return;
    }
    // TODO: We should really store transitionTypes per lane in a LaneMap on
    // the root. Then merge it when we commit. We currently assume that all
    // Transitions are entangled.
    if (includesTransitionLane(root.pendingLanes)) {
      let queued = root.transitionTypes;
      if (queued === null) {
        queued = root.transitionTypes = [];
      }
      for (let i = 0; i < transitionTypes.length; i++) {
        const transitionType = transitionTypes[i];
        if (queued.indexOf(transitionType) === -1) {
          queued.push(transitionType);
        }
      }
    }
  }
}

// Store all types while we're entangled with an async Transition.
export let entangledTransitionTypes: null | TransitionTypes = null;

export function entangleAsyncTransitionTypes(
  transitionTypes: TransitionTypes,
): void {
  if (enableViewTransition) {
    let queued = entangledTransitionTypes;
    if (queued === null) {
      queued = entangledTransitionTypes = [];
    }
    for (let i = 0; i < transitionTypes.length; i++) {
      const transitionType = transitionTypes[i];
      if (queued.indexOf(transitionType) === -1) {
        queued.push(transitionType);
      }
    }
  }
}

export function clearEntangledAsyncTransitionTypes() {
  // Called when all Async Actions are done.
  entangledTransitionTypes = null;
}

// Collects the types queued for these lanes into a new array. If `claim` is
// true, they're also removed from the queue.
function collectTransitionTypesByLane(
  root: FiberRoot,
  lanes: Lanes,
  claim: boolean,
): null | TransitionTypes {
  const transitionTypesByLane = root.transitionTypesByLane;
  if (transitionTypesByLane === null) {
    return null;
  }
  let collected: null | TransitionTypes = null;
  let remainingLanes = lanes;
  while (remainingLanes !== NoLanes) {
    const index = pickArbitraryLaneIndex(remainingLanes);
    remainingLanes &= ~(1 << index);
    const queued = transitionTypesByLane[index];
    if (queued === null) {
      continue;
    }
    if (claim) {
      transitionTypesByLane[index] = null;
    }
    if (collected === null) {
      collected = [];
    }
    for (let i = 0; i < queued.length; i++) {
      const transitionType = queued[i];
      if (collected.indexOf(transitionType) === -1) {
        collected.push(transitionType);
      }
    }
  }
  return collected;
}

// Returns the types of the Transitions on these lanes, without removing them
// from the queue. Used by the commit of a Transition's optimistic version: the
// Transition itself gets the same types when it commits.
export function peekQueuedTransitionTypes(
  root: FiberRoot,
  lanes: Lanes,
): null | TransitionTypes {
  if (enableOptimisticTransitions) {
    return collectTransitionTypesByLane(root, lanes, false);
  }
  return null;
}

export function claimQueuedTransitionTypes(
  root: FiberRoot,
  lanes: Lanes,
): null | TransitionTypes {
  if (enableOptimisticTransitions) {
    return collectTransitionTypesByLane(root, lanes, true);
  }
  const claimed = root.transitionTypes;
  root.transitionTypes = null;
  return claimed;
}
