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

import type {Lane, Lanes} from './ReactFiberLane';

import {NoLanes, holdLanes, releaseLanes} from './ReactFiberLane';
import {ensureScheduleIsScheduled} from './ReactFiberRootScheduler';
import {peekLaneOutsideRender} from './ReactFiberWorkLoop';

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
