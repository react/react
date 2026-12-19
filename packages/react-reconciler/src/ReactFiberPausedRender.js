/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Lane, Lanes} from './ReactFiberLane';

import {enableResumingInterruptedRenders} from 'shared/ReactFeatureFlags';

import {createFiber} from './ReactFiber';
import {PerformedWork, NoFlags} from './ReactFiberFlags';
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

// When an update interrupts a render, the unfinished tree is left where it is,
// and the render continues from it afterwards.
//
// There are only two fibers for each node: the current one, and the one that
// the unfinished tree is using. So a render that happens in the meantime
// borrows: it creates a temporary fiber for each node it works on. That is
// usually few of them. When it commits, the content of the temporary fibers is
// moved into the current ones. That way the two fibers of a node stay the same
// ones, and everything that points to them, including the unfinished tree,
// stays valid.
//
// What is left is to find the nodes in the unfinished tree that were rendered
// from something that has changed. Those, and only those, render again.

export type PausedRender = {
  lanes: Lanes,
  skippedLanes: Lanes,
  // The nodes that began but didn't complete.
  incomplete: Set<Fiber>,
  // The siblings after those, which didn't begin.
  notStarted: Set<Fiber>,
  // Nodes that completed, but have to render again.
  outdated: Set<Fiber>,
  // Their parents. The render has to go through these to get to them.
  outdatedParents: Set<Fiber>,
};

export type BorrowedFiber = {
  current: Fiber,
  temporary: Fiber,
  // What to give back.
  alternate: Fiber | null,
};

// The root that is rendering with temporary fibers.
let borrowingRoot: FiberRoot | null = null;

// The render that is being continued, and the nodes in it that were kept but
// that we haven't come across yet.
let resumedRender: PausedRender | null = null;
let resumedRoot: FiberRoot | null = null;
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

// Called when a render is interrupted, before its stack is reset. `next` is the
// node that it would have worked on next.
export function pauseRender(
  root: FiberRoot,
  next: Fiber,
  lanes: Lanes,
  skippedLanes: Lanes,
): void {
  if (
    !enableResumingInterruptedRenders ||
    // There is only one spare fiber for each node, and it's taken.
    root.pausedRender !== null ||
    lanes === NoLanes ||
    includesBlockingLane(lanes) ||
    isGestureRender(lanes)
  ) {
    return;
  }
  // If this render was itself continuing a paused one, it may not have come
  // across everything that was kept. Those nodes are still in the same state.
  const paused: PausedRender =
    resumedRender !== null
      ? resumedRender
      : {
          lanes,
          skippedLanes,
          incomplete: new Set(),
          notStarted: new Set(),
          outdated: new Set(),
          outdatedParents: new Set(),
        };
  paused.skippedLanes = skippedLanes;
  let node: Fiber | null = next;
  while (node !== null) {
    let sibling: Fiber | null = node;
    if (node !== next) {
      if (!canContinueInside(node)) {
        return;
      }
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
  root.pausedRender = paused;
}

export function discardPausedRender(root: FiberRoot): void {
  if (enableResumingInterruptedRenders) {
    root.pausedRender = null;
  }
}

// Called when a render starts. If it continues a paused one, returns the root
// fiber to continue from.
export function resumeRenderOrStartBorrowing(
  root: FiberRoot,
  lanes: Lanes,
): PausedRender | null {
  resumedRender = null;
  resumedRoot = null;
  keptFibers.clear();
  borrowingRoot = null;
  if (!enableResumingInterruptedRenders) {
    return null;
  }
  const paused = root.pausedRender;
  if (paused === null) {
    return null;
  }
  if (paused.lanes === lanes) {
    root.pausedRender = null;
    const workInProgress = root.current.alternate;
    if (workInProgress === null) {
      return null;
    }
    resumedRender = paused;
    resumedRoot = root;
    keptFibers.add(workInProgress);
    return paused;
  }
  if (includesSomeLane(paused.lanes, lanes)) {
    root.pausedRender = null;
    return null;
  }
  borrowingRoot = root;
  return null;
}

export function didResumePausedRender(root: FiberRoot): boolean {
  return enableResumingInterruptedRenders && resumedRoot === root;
}

export function shouldBorrowFiber(current: Fiber): boolean {
  if (borrowingRoot === null) {
    return false;
  }
  // If this render already borrowed the node, use the same fiber again.
  const alternate = current.alternate;
  const borrowed = borrowingRoot.borrowedFibers;
  return alternate === null || borrowed === null || !borrowed.has(alternate);
}

export function borrowFiber(current: Fiber, pendingProps: any): Fiber {
  const root: FiberRoot = borrowingRoot as any;
  const temporary = createFiber(
    current.tag,
    pendingProps,
    current.key,
    current.mode,
  );
  temporary.elementType = current.elementType;
  temporary.type = current.type;
  temporary.stateNode = current.stateNode;
  if (__DEV__) {
    temporary._debugOwner = current._debugOwner;
    temporary._debugStack = current._debugStack;
    temporary._debugTask = current._debugTask;
    temporary._debugHookTypes = current._debugHookTypes;
  }
  let borrowed = root.borrowedFibers;
  if (borrowed === null) {
    borrowed = root.borrowedFibers = new Map();
  }
  borrowed.set(temporary, {current, temporary, alternate: current.alternate});
  temporary.alternate = current;
  current.alternate = temporary;
  return temporary;
}

// Called before another render of the root starts. By then, all the effects of
// the last commit have run, so nothing needs the temporary fibers.
export function returnBorrowedFibers(root: FiberRoot): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  const borrowed = root.borrowedFibers;
  if (borrowed !== null) {
    root.borrowedFibers = null;
    borrowed.forEach(({current, temporary, alternate}) => {
      // If it's something else, the node was deleted.
      if (current.alternate === temporary) {
        current.alternate = alternate;
      }
    });
  }
}

// Called when an update is added to its queue.
export function markUpdateInPausedRender(
  root: FiberRoot,
  fiber: Fiber,
  lane: Lane,
): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  const workInProgressRootFiber = root.current.alternate;
  if (
    resumedRender !== null &&
    workInProgressRootFiber !== null &&
    keptFibers.has(workInProgressRootFiber)
  ) {
    // The paused render is about to continue. If the update is in its lanes, it
    // has to be shown together with what was already rendered.
    if (includesSomeLane(resumedRender.lanes, lane)) {
      markOutdated(resumedRender, fiber);
      if (fiber.alternate !== null) {
        markOutdated(resumedRender, fiber.alternate);
      }
    }
    return;
  }
  // While nodes are borrowed, the paused tree isn't connected to the current
  // one, so it has to be told about every update.
  const borrowed = root.borrowedFibers;
  const paused = root.pausedRender;
  if (borrowed === null || paused === null) {
    return;
  }
  const alternate = fiber.alternate;
  const entry =
    borrowed.get(fiber) ||
    (alternate !== null ? borrowed.get(alternate) : undefined);
  if (entry !== undefined) {
    if (entry.alternate !== null) {
      markOutdated(paused, entry.alternate);
    }
  } else {
    markParentsOutdated(paused, fiber);
    if (alternate !== null) {
      markParentsOutdated(paused, alternate);
    }
  }
}

// The fiber to use for an update to this one. Something that was created during
// a render that borrowed may still have a temporary fiber.
export function getPermanentFiber(fiber: Fiber): Fiber {
  if (enableResumingInterruptedRenders) {
    const alternate = fiber.alternate;
    if (alternate !== null && alternate.alternate !== fiber) {
      return alternate;
    }
  }
  return fiber;
}

// Called when a tree is about to commit. If it has temporary fibers, moves
// their content into the current ones, and the other way around: during the
// commit, the temporary fibers are the previous version. Returns the root fiber
// to commit.
export function settleBorrowedFibers(
  root: FiberRoot,
  finishedWork: Fiber,
): Fiber {
  if (!enableResumingInterruptedRenders) {
    return finishedWork;
  }
  const borrowed = root.borrowedFibers;
  if (borrowed === null || !borrowed.has(finishedWork)) {
    return finishedWork;
  }

  // Not everything that was borrowed is part of the finished tree.
  const settled: Array<BorrowedFiber> = [];
  const mounted: Array<Fiber> = [];
  const permanentFibers: Map<Fiber, Fiber> = new Map();
  const temporaryFibers: Map<Fiber, Fiber> = new Map();
  const stack: Array<Fiber> = [finishedWork];
  while (stack.length > 0) {
    const temporary: Fiber = stack.pop() as any;
    const entry: BorrowedFiber = borrowed.get(temporary) as any;
    settled.push(entry);
    permanentFibers.set(temporary, entry.current);
    temporaryFibers.set(entry.current, temporary);
    if (temporary.child !== entry.current.child) {
      let child = temporary.child;
      while (child !== null) {
        if (borrowed.has(child)) {
          stack.push(child);
        } else {
          mounted.push(child);
        }
        child = child.sibling;
      }
    }
  }

  const paused = root.pausedRender;
  for (let i = 0; i < settled.length; i++) {
    const {current, temporary, alternate} = settled[i];
    if (paused !== null && alternate !== null && root.pausedRender !== null) {
      if (didChange(current, temporary)) {
        if (
          current.tag === HostRoot ||
          (current.tag === ContextProvider &&
            current.memoizedProps.value !== temporary.memoizedProps.value)
        ) {
          // Anything in the paused tree may depend on this.
          root.pausedRender = null;
        } else {
          markOutdated(paused, alternate);
        }
      }
    }
    swapContent(current, temporary);
  }
  for (let i = 0; i < settled.length; i++) {
    const {current, temporary} = settled[i];
    replacePointers(current, permanentFibers);
    replacePointers(temporary, temporaryFibers);
  }
  for (let i = 0; i < mounted.length; i++) {
    const fiber = mounted[i];
    fiber.return = replaceFiber(fiber.return, permanentFibers);
    fiber.sibling = replaceFiber(fiber.sibling, permanentFibers);
  }
  return permanentFibers.get(finishedWork) as any;
}

function didChange(current: Fiber, finished: Fiber): boolean {
  return (
    (finished.flags & PerformedWork) !== NoFlags ||
    finished.memoizedProps !== current.memoizedProps ||
    finished.memoizedState !== current.memoizedState ||
    finished.ref !== current.ref ||
    finished.type !== current.type
  );
}

function markOutdated(paused: PausedRender, workInProgress: Fiber): void {
  paused.outdated.add(workInProgress);
  markParentsOutdated(paused, workInProgress);
}

function markParentsOutdated(paused: PausedRender, workInProgress: Fiber) {
  let parent = workInProgress.return;
  while (parent !== null && !paused.outdatedParents.has(parent)) {
    paused.outdatedParents.add(parent);
    parent = parent.return;
  }
}

function replaceFiber(
  fiber: Fiber | null,
  replacements: Map<Fiber, Fiber>,
): Fiber | null {
  if (fiber !== null) {
    const replacement = replacements.get(fiber);
    if (replacement !== undefined) {
      return replacement;
    }
  }
  return fiber;
}

function replacePointers(fiber: Fiber, replacements: Map<Fiber, Fiber>): void {
  fiber.return = replaceFiber(fiber.return, replacements);
  fiber.child = replaceFiber(fiber.child, replacements);
  fiber.sibling = replaceFiber(fiber.sibling, replacements);
}

function swapContent(a: Fiber, b: Fiber): void {
  const anyA: any = a;
  const anyB: any = b;
  for (const key in anyA) {
    if (key !== 'alternate' && key !== '_debugID') {
      const value = anyA[key];
      anyA[key] = anyB[key];
      anyB[key] = value;
    }
  }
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
  const {incomplete, notStarted, outdated, outdatedParents} = resumedRender;
  const current = workInProgress.alternate;
  const isOutdatedParent = outdatedParents.delete(workInProgress);
  const isIncomplete = incomplete.delete(workInProgress);
  const isNotStarted = notStarted.delete(workInProgress);
  if (outdated.delete(workInProgress)) {
    return RenderFromCurrent;
  }
  if (isNotStarted) {
    // The current fiber may have changed since this was cloned from it.
    return current !== null ? RenderFromCurrent : RenderNormally;
  }
  if (!isIncomplete && !isOutdatedParent) {
    return AlreadyComplete;
  }
  if (current !== null && workInProgress.child === current.child) {
    // It bailed out, so it shares its children with the current tree. They are
    // up to date. The lanes may not be.
    workInProgress.lanes = current.lanes;
    workInProgress.childLanes = current.childLanes;
    return isIncomplete ? RenderFromCurrent : AlreadyComplete;
  }
  if (!canContinueInside(workInProgress)) {
    return RenderFromCurrent;
  }
  let child = workInProgress.child;
  while (child !== null) {
    keptFibers.add(child);
    child = child.sibling;
  }
  return ContinueWithChildren;
}

export function releasePausedRenderOnCommit(root: FiberRoot): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  const paused = root.pausedRender;
  if (paused !== null && !isSubsetOfLanes(root.pendingLanes, paused.lanes)) {
    root.pausedRender = null;
  }
}
