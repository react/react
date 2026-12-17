/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Transition Tracing reports the lifecycle of named transitions to a root's
// `transitionCallbacks` (RFC reactjs/rfcs#238).
//
// Named transitions that update a root on the same lane share a batch stored
// in that lane's storage under the root. Suspended Suspense boundaries already
// hold the lane storage of the render that suspended them, so passive effects
// can read directly from held storage to track which batches wait on each
// boundary.
//
// Commit and passive-effect updates accumulate in a per-root report and flush
// once the commit has painted and its passive effects have run. Commits that
// paint together share one report, and every callback timestamp is that paint
// time.

import type {
  Fiber,
  FiberRoot,
  TransitionTracingPending,
  TransitionTracingDeletion,
} from './ReactInternalTypes';
import type {Lane, Lanes} from './ReactFiberLane';
import type {
  OffscreenInstance,
  OffscreenState,
} from './ReactFiberOffscreenComponent';
import type {Transition} from 'react/src/ReactStartTransition';
import type {SuspenseProps} from 'shared/ReactTypes';

import {
  NoLanes,
  pickArbitraryLaneIndex,
  getLaneStorage,
  peekLaneStorage,
} from './ReactFiberLane';
import {
  getCommittingRoot,
  hasPendingCommitEffects,
  getRootWithPendingPassiveEffects,
} from './ReactFiberWorkLoop';
import {OffscreenComponent} from './ReactWorkTags';
import {requestPostPaintCallback} from './ReactFiberConfig';
import {requestCurrentTransition} from './ReactFiberTransition';
import {scheduleCallback, IdlePriority, now} from './Scheduler';

const Pending = 0;
const Incomplete = 1;
const Complete = 2;
type TraceStatus = 0 | 1 | 2;

// Once a pending Suspense boundary is deleted, the trace becomes Incomplete
// and never completes, though it keeps reporting progress for remaining
// boundaries.
type TransitionTrace = {
  status: TraceStatus,
  // Suspense boundaries this batch is waiting on, in suspension order.
  +pending: Map<OffscreenInstance, TransitionTracingPending>,
  pendingChanged: boolean,
  deletions: Array<TransitionTracingDeletion> | null,
  +transitions: Array<Transition>,
  // Number of transitions that have already reported onTransitionStart.
  started: number,
  // Earlier incomplete batches on this lane that still have pending boundaries.
  prev: TransitionTrace | null,
};

type Report = {
  // Paint timestamp from requestPostPaintCallback, or -1 until paint fires.
  time: number,
  +transitions: Set<TransitionTrace>,
};

// Pending per-root reports waiting on paint or passive effects.
const reports: Map<FiberRoot, Report> = new Map();

function prunePrevTraces(head: TransitionTrace): void {
  let prev = head;
  let curr = head.prev;
  while (curr !== null) {
    if (curr.pending.size === 0) {
      prev.prev = curr.prev;
    } else {
      prev = curr;
    }
    curr = curr.prev;
  }
}

export function traceTransition(root: FiberRoot, lane: Lane): void {
  const transition = requestCurrentTransition();
  if (transition === null || transition.name == null) {
    return;
  }
  if (transition.startTime === -1) {
    transition.startTime = now();
  }
  if (root.transitionCallbacks === null) {
    return;
  }
  // Once a batch has completed or become incomplete, a later transition
  // reusing this lane starts a fresh batch. Keep any earlier incomplete batch
  // with remaining pending boundaries on `prev` so they still report.
  const storage = getLaneStorage(pickArbitraryLaneIndex(lane));
  const trace: TransitionTrace | void = storage.get(root);
  if (trace === undefined || trace.status !== Pending) {
    let prev = null;
    if (trace !== undefined) {
      prunePrevTraces(trace);
      prev =
        trace.status === Incomplete && trace.pending.size > 0
          ? trace
          : trace.prev;
    }
    storage.set(root, {
      status: Pending,
      pending: new Map(),
      pendingChanged: false,
      deletions: null,
      transitions: [transition],
      started: 0,
      prev,
    });
  } else if (trace.transitions.indexOf(transition) === -1) {
    trace.transitions.push(transition);
  }
}

function getReport(root: FiberRoot): Report {
  let report = reports.get(root);
  if (report === undefined) {
    report = {time: -1, transitions: new Set()};
    reports.set(root, report);
  }
  return report;
}

// Called while committed lanes are still held. Allocates a report for every
// commit since passive effects may still record boundary changes or deletions.
export function startTracingCommit(root: FiberRoot, lanes: Lanes): void {
  if (root.transitionCallbacks === null) {
    return;
  }
  const report = getReport(root);
  let remaining = lanes;
  while (remaining !== NoLanes) {
    const index = pickArbitraryLaneIndex(remaining);
    remaining &= ~(1 << index);
    const storage = peekLaneStorage(index);
    const trace: TransitionTrace | void =
      storage !== null ? storage.get(root) : undefined;
    if (trace !== undefined) {
      // Triggers onTransitionStart, and onTransitionComplete if nothing is pending.
      report.transitions.add(trace);
    }
  }
}

// Called after a commit and any synchronous work it spawned have finished.
export function finishTracingCommit(root: FiberRoot): void {
  const report = reports.get(root);
  if (report === undefined) {
    return;
  }
  requestPostPaintCallback(time => {
    if (
      report.time !== -1 ||
      // Deferred commits (such as a View Transition) aren't applied yet and
      // will schedule their own post-paint callback once applied.
      (getCommittingRoot() === root && hasPendingCommitEffects())
    ) {
      return;
    }
    report.time = time;
    if (getRootWithPendingPassiveEffects() !== root) {
      flushReport(root, report);
    }
  });
}

export function finishTracingPassiveEffects(root: FiberRoot): void {
  const report = reports.get(root);
  if (report !== undefined && report.time !== -1) {
    flushReport(root, report);
  }
}

function updatePending(
  trace: TransitionTrace,
  boundary: OffscreenInstance,
  entry: TransitionTracingPending | null,
): boolean {
  if (entry !== null) {
    if (trace.pending.has(boundary)) {
      return false;
    }
    trace.pending.set(boundary, entry);
  } else if (!trace.pending.delete(boundary)) {
    return false;
  }
  trace.pendingChanged = true;
  return true;
}

function getPrimaryChild(boundary: Fiber): Fiber | null {
  const primary = boundary.child;
  return primary !== null && primary.tag === OffscreenComponent
    ? primary
    : null;
}

// Tracks a Suspense boundary while it shows a fallback for the batches that
// suspended it, and clears it once the primary content commits.
export function commitSuspenseBoundaryTraces(
  root: FiberRoot,
  boundary: Fiber,
): void {
  const primary = getPrimaryChild(boundary);
  if (root.transitionCallbacks === null || primary === null) {
    return;
  }
  // Read previous state from the primary Offscreen fiber directly because the
  // Suspense fiber's alternate may already have detached its children.
  const current = primary.alternate;
  const prevState: OffscreenState | null =
    current !== null ? current.memoizedState : null;
  const nextState: OffscreenState | null = primary.memoizedState;
  let held;
  let entry;
  if (prevState === null && nextState !== null) {
    const props: SuspenseProps = boundary.memoizedProps;
    held = nextState.laneStorage;
    entry = {name: props.name ?? null};
    if (__DEV__) {
      Object.freeze(entry);
    }
  } else if (prevState !== null && nextState === null) {
    held = prevState.laneStorage;
    entry = null;
  } else {
    return;
  }
  const report = getReport(root);
  const instance: OffscreenInstance = primary.stateNode;
  for (let node = held; node !== null; node = node.next) {
    const head: TransitionTrace | void = node.storage.get(root);
    if (head === undefined) {
      continue;
    }
    let transition: TransitionTrace | null = head;
    while (transition !== null) {
      if (
        transition.status !== Complete &&
        updatePending(transition, instance, entry)
      ) {
        report.transitions.add(transition);
      }
      if (entry !== null) {
        break;
      }
      transition = transition.prev;
    }
    if (entry === null) {
      prunePrevTraces(head);
    }
  }
}

function abortTrace(
  trace: TransitionTrace,
  deletion: TransitionTracingDeletion,
): void {
  trace.status = Incomplete;
  if (trace.deletions === null) {
    trace.deletions = [deletion];
  } else {
    trace.deletions.push(deletion);
  }
}

export function abortSuspenseBoundaryTraces(
  root: FiberRoot,
  boundary: Fiber,
): void {
  const primary = getPrimaryChild(boundary);
  const state: OffscreenState | null =
    primary !== null ? primary.memoizedState : null;
  if (root.transitionCallbacks === null || primary === null || state === null) {
    return;
  }
  const instance: OffscreenInstance = primary.stateNode;
  for (let node = state.laneStorage; node !== null; node = node.next) {
    const head: TransitionTrace | void = node.storage.get(root);
    if (head === undefined) {
      continue;
    }
    let transition: TransitionTrace | null = head;
    while (transition !== null) {
      const entry = transition.pending.get(instance);
      if (entry !== undefined) {
        // Report the deletion via onTransitionIncomplete rather than progress.
        transition.pending.delete(instance);
        abortTrace(transition, {
          type: 'suspense',
          name: entry.name,
          endTime: -1,
        });
        getReport(root).transitions.add(transition);
      }
      transition = transition.prev;
    }
    prunePrevTraces(head);
  }
}

// Snapshot callback arguments before scheduling the idle task so later commits
// or transitions joining the batch don't mutate what this report emits.
function flushReport(root: FiberRoot, report: Report): void {
  reports.delete(root);
  const callbacks = root.transitionCallbacks;
  if (callbacks === null) {
    return;
  }
  const time = report.time;
  const calls: Array<() => void> = [];
  const {
    onTransitionStart,
    onTransitionProgress,
    onTransitionIncomplete,
    onTransitionComplete,
  } = callbacks;

  report.transitions.forEach(trace => {
    const started = trace.transitions.slice(trace.started);
    trace.started = trace.transitions.length;
    if (onTransitionStart != null) {
      started.forEach(transition =>
        calls.push(() =>
          onTransitionStart(transition.name as any, transition.startTime),
        ),
      );
    }
  });

  report.transitions.forEach(trace => {
    if (trace.pendingChanged) {
      trace.pendingChanged = false;
      const pending = Array.from(trace.pending.values());
      if (__DEV__) {
        Object.freeze(pending);
      }
      if (onTransitionProgress != null) {
        trace.transitions.forEach(transition =>
          calls.push(() =>
            onTransitionProgress(
              transition.name as any,
              transition.startTime,
              time,
              pending,
            ),
          ),
        );
      }
    }
    const deletions = trace.deletions;
    if (deletions !== null) {
      trace.deletions = null;
      deletions.forEach(deletion => {
        deletion.endTime = time;
        if (__DEV__) {
          Object.freeze(deletion);
        }
      });
      if (__DEV__) {
        Object.freeze(deletions);
      }
      if (onTransitionIncomplete != null) {
        trace.transitions.forEach(transition =>
          calls.push(() =>
            onTransitionIncomplete(
              transition.name as any,
              transition.startTime,
              time,
              deletions,
            ),
          ),
        );
      }
    } else if (trace.status === Pending && trace.pending.size === 0) {
      trace.status = Complete;
      if (onTransitionComplete != null) {
        trace.transitions.forEach(transition =>
          calls.push(() =>
            onTransitionComplete(
              transition.name as any,
              transition.startTime,
              time,
            ),
          ),
        );
      }
    }
  });

  if (calls.length > 0) {
    scheduleCallback(IdlePriority, () => {
      calls.forEach(call => call());
      return null;
    });
  }
}
