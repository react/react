/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {FiberVersions} from './ReactFiberVersions';
import type {Lanes} from './ReactFiberLane';

import {enableResumingInterruptedRenders} from 'shared/ReactFeatureFlags';

import {getLiveFiber} from './ReactFiberVersions';
import {DidPropagateContext, PerformedWork, NoFlags} from './ReactFiberFlags';
import {
  NoLanes,
  includesBlockingLane,
  includesSomeLane,
  isGestureRender,
  isSubsetOfLanes,
} from './ReactFiberLane';
import {
  ClassComponent,
  ContextProvider,
  ForwardRef,
  Fragment,
  FunctionComponent,
  HostComponent,
  HostRoot,
  MemoComponent,
  Mode,
  SimpleMemoComponent,
} from './ReactWorkTags';

// When an update interrupts a render, the unfinished tree is kept, and the
// render continues from it later. There can be any number of paused trees.
//
// Two questions have to be answered for that:
//
// 1. Which fibers can a render write to? Usually a node has two: the current
//    one and its alternate. A paused tree owns the ones it's made of. If a
//    render needs an alternate that a paused tree owns, it creates another one.
//
// 2. What in a paused tree is still valid? Every change gets a number. A node
//    remembers the number of the last change to it, and to anything below it.
//    What a paused tree rendered before a change is outdated, and what's above
//    it has to be gone through to get there. Everything else is kept without
//    looking at it.
//
// Both are only tracked while something is paused.

export type PausedRender = {
  id: number,
  root: Fiber,
  // The lanes that were rendered, and those including entangled ones.
  lanes: Lanes,
  entangledLanes: Lanes,
  skippedLanes: Lanes,
  // The number of the last change when the tree was first paused.
  startedAt: number,
  // Nodes that rendered again after that, and the last change at that time.
  renderedAt: Map<Fiber, number>,
  // Nodes that began but didn't complete, and those after them, which didn't
  // begin.
  incomplete: Set<Fiber>,
  notStarted: Set<Fiber>,
};

let lastChange: number = 0;
let lastRenderId: number = 0;

// The render in progress.
export let currentRenderId: number = 0;
let currentRoot: FiberRoot | null = null;
let resumedRender: PausedRender | null = null;
// The nodes of a resumed tree that are kept, but that we haven't come to yet.
const keptFibers: Set<Fiber> = new Set();

function canContinueInside(fiber: Fiber): boolean {
  switch (fiber.tag) {
    case HostRoot:
    case HostComponent:
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent:
    case MemoComponent:
    case ClassComponent:
    case ContextProvider:
    case Fragment:
    case Mode:
      return true;
    default:
      return false;
  }
}

function trackVersions(fiber: Fiber): FiberVersions {
  let versions = fiber.versions;
  if (versions === null) {
    versions = {live: null, lastChange: 0, lastChangeBelow: 0};
    fiber.versions = versions;
  }
  const alternate = fiber.alternate;
  if (alternate !== null) {
    alternate.versions = versions;
  }
  return versions;
}

// Returns the alternate of a current fiber, if the render in progress can write
// to it.
export function getWritableAlternate(current: Fiber): Fiber | null {
  const alternate = current.alternate;
  if (
    enableResumingInterruptedRenders &&
    alternate !== null &&
    currentRoot !== null
  ) {
    const pausedRenders = currentRoot.pausedRenders;
    if (pausedRenders !== null) {
      for (let i = 0; i < pausedRenders.length; i++) {
        if (pausedRenders[i].id === alternate.renderId) {
          trackVersions(current).live = current;
          return null;
        }
      }
    }
  }
  return alternate;
}

export function markFiberOwner(current: Fiber, workInProgress: Fiber): void {
  if (enableResumingInterruptedRenders) {
    workInProgress.renderId = currentRenderId;
    const versions = current.versions;
    workInProgress.versions = versions;
    if (versions !== null && versions.live !== null) {
      versions.live = current;
    }
  }
}

function markChanged(fiber: Fiber): void {
  const change = ++lastChange;
  const live = getLiveFiber(fiber);
  trackVersions(live).lastChange = change;
  let parent = live.return;
  while (parent !== null) {
    const liveParent = getLiveFiber(parent);
    trackVersions(liveParent).lastChangeBelow = change;
    parent = liveParent.return;
  }
}

// Called when an update was added to the queue of a node.
export function markUpdatedWhilePaused(root: FiberRoot, fiber: Fiber): void {
  if (
    enableResumingInterruptedRenders &&
    (root.pausedRenders !== null ||
      // Not paused anymore, but we haven't looked at it yet.
      (resumedRender !== null && currentRoot === root))
  ) {
    markChanged(fiber);
  }
}

// Called when a render works on a class component. Its instance is shared by
// all fibers of the node.
export function markClassInstanceUsed(workInProgress: Fiber): void {
  if (
    enableResumingInterruptedRenders &&
    currentRoot !== null &&
    currentRoot.pausedRenders !== null
  ) {
    markChanged(workInProgress);
  }
}

function didChange(previous: Fiber, finished: Fiber): boolean {
  return (
    (finished.flags & PerformedWork) !== NoFlags ||
    finished.memoizedProps !== previous.memoizedProps ||
    finished.memoizedState !== previous.memoizedState ||
    finished.updateQueue !== previous.updateQueue ||
    finished.ref !== previous.ref ||
    finished.type !== previous.type
  );
}

// Called when a tree is about to commit.
export function commitVersions(root: FiberRoot, finishedWork: Fiber): void {
  if (!enableResumingInterruptedRenders || root.pausedRenders === null) {
    return;
  }
  const change = ++lastChange;
  const nodes = [finishedWork];
  while (nodes.length > 0) {
    const finished: Fiber = nodes.pop() as any;
    const previous = finished.alternate;
    if (previous === null) {
      // It was mounted, and so was everything below it.
      continue;
    }
    const versions = trackVersions(finished);
    if (versions.live !== null) {
      versions.live = finished;
    }
    if (didChange(previous, finished)) {
      versions.lastChange = change;
      if (
        finished.tag === HostRoot ||
        (finished.tag === ContextProvider &&
          finished.memoizedProps.value !== previous.memoizedProps.value)
      ) {
        // Anything in the paused trees may depend on this.
        root.pausedRenders = null;
        // Continue, so that nodes with more than two fibers find the live ones.
      }
    }
    if (finished.child !== previous.child) {
      versions.lastChangeBelow = change;
      let child = finished.child;
      while (child !== null) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

// Called when a render is interrupted, before its stack is reset. `next` is the
// node that it would have worked on next.
export function pauseRender(
  root: FiberRoot,
  rootWorkInProgress: Fiber,
  next: Fiber,
  lanes: Lanes,
  entangledLanes: Lanes,
  skippedLanes: Lanes,
): void {
  if (
    !enableResumingInterruptedRenders ||
    lanes === NoLanes ||
    includesBlockingLane(entangledLanes) ||
    isGestureRender(lanes)
  ) {
    return;
  }
  let parent = next.return;
  while (parent !== null) {
    if (!canContinueInside(parent)) {
      return;
    }
    parent = parent.return;
  }
  // If this render was itself continuing a paused one, it may not have come to
  // everything that was kept. Those nodes are still in the same state.
  const paused: PausedRender =
    resumedRender !== null
      ? resumedRender
      : {
          id: currentRenderId,
          root: rootWorkInProgress,
          lanes,
          entangledLanes,
          skippedLanes,
          startedAt: lastChange,
          renderedAt: new Map(),
          incomplete: new Set(),
          notStarted: new Set(),
        };
  paused.skippedLanes = skippedLanes;
  let node: Fiber | null = next;
  while (node !== null) {
    let sibling: Fiber | null = node;
    if (node !== next) {
      paused.incomplete.add(node);
      sibling = node.sibling;
    }
    while (sibling !== null) {
      if (!keptFibers.has(sibling)) {
        paused.notStarted.add(sibling);
      }
      sibling = sibling.sibling;
    }
    node = node.return;
  }
  if (root.pausedRenders === null) {
    root.pausedRenders = [paused];
  } else {
    root.pausedRenders.push(paused);
  }
}

export function discardPausedRenders(root: FiberRoot): void {
  if (enableResumingInterruptedRenders) {
    root.pausedRenders = null;
  }
}

// Called when a render starts. If it continues a paused one, returns that.
export function startRender(
  root: FiberRoot,
  entangledLanes: Lanes,
): PausedRender | null {
  if (!enableResumingInterruptedRenders) {
    return null;
  }
  currentRoot = root;
  currentRenderId = ++lastRenderId;
  resumedRender = null;
  keptFibers.clear();

  const pausedRenders = root.pausedRenders;
  if (pausedRenders === null) {
    return null;
  }
  const remaining = [];
  for (let i = 0; i < pausedRenders.length; i++) {
    const paused = pausedRenders[i];
    if (paused.entangledLanes === entangledLanes) {
      resumedRender = paused;
    } else if (!includesSomeLane(paused.entangledLanes, entangledLanes)) {
      remaining.push(paused);
    }
  }
  root.pausedRenders = remaining.length > 0 ? remaining : null;
  if (resumedRender !== null) {
    currentRenderId = resumedRender.id;
    keptFibers.add(resumedRender.root);
    connectToCurrent(resumedRender.root);
  }
  return resumedRender;
}

export function didResumePausedRender(root: FiberRoot): boolean {
  return (
    enableResumingInterruptedRenders &&
    resumedRender !== null &&
    currentRoot === root
  );
}

// Called when a render commits, after its lanes were marked as finished.
export function releasePausedRendersOnCommit(root: FiberRoot): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  if (currentRoot === root) {
    resumedRender = null;
    keptFibers.clear();
  }
  const pausedRenders = root.pausedRenders;
  if (pausedRenders !== null) {
    const remaining = pausedRenders.filter(paused =>
      isSubsetOfLanes(root.pendingLanes, paused.lanes),
    );
    root.pausedRenders = remaining.length > 0 ? remaining : null;
  }
}

// Makes a fiber of a paused tree the alternate of the current one, which may be
// a different one than when it was cloned.
function connectToCurrent(workInProgress: Fiber): Fiber | null {
  const base = workInProgress.alternate;
  if (base === null) {
    return null;
  }
  const versions = base.versions;
  const current =
    versions !== null && versions.live !== null ? versions.live : base;
  workInProgress.versions = versions;
  workInProgress.alternate = current;
  current.alternate = workInProgress;
  return current;
}

export const RenderNormally = 0;
export const AlreadyComplete = 1;
export const ContinueWithChildren = 2;
export const RenderFromCurrent = 3;

// Called for each unit of work.
export function getResumedWorkStatus(workInProgress: Fiber): 0 | 1 | 2 | 3 {
  if (resumedRender === null || !keptFibers.delete(workInProgress)) {
    return RenderNormally;
  }
  const {incomplete, notStarted, renderedAt, startedAt} = resumedRender;
  const current = connectToCurrent(workInProgress);
  const versions = workInProgress.versions;
  const isIncomplete = incomplete.delete(workInProgress);
  const isNotStarted = notStarted.delete(workInProgress);
  const lastRendered = renderedAt.get(workInProgress);
  const since = lastRendered !== undefined ? lastRendered : startedAt;

  if (isNotStarted && current === null) {
    return RenderNormally;
  }
  if (isNotStarted || (versions !== null && versions.lastChange > since)) {
    renderedAt.set(workInProgress, lastChange);
    return RenderFromCurrent;
  }
  if (
    !isIncomplete &&
    (versions === null || versions.lastChangeBelow <= since)
  ) {
    return AlreadyComplete;
  }
  let child = workInProgress.child;
  if (
    !canContinueInside(workInProgress) ||
    // It bailed out, so it shares its children with what was current then.
    (child !== null && child.renderId !== workInProgress.renderId)
  ) {
    renderedAt.set(workInProgress, lastChange);
    return RenderFromCurrent;
  }

  // The lanes that this marked in the current tree may be gone.
  workInProgress.flags &= ~DidPropagateContext;
  const deletions = workInProgress.deletions;
  if (deletions !== null) {
    for (let i = 0; i < deletions.length; i++) {
      deletions[i] = getLiveFiber(deletions[i]);
    }
  }
  while (child !== null) {
    keptFibers.add(child);
    if (lastRendered !== undefined && !renderedAt.has(child)) {
      renderedAt.set(child, lastRendered);
    }
    child = child.sibling;
  }
  return ContinueWithChildren;
}
