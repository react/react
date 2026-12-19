/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';

import {enablePermanentTree} from './ReactFiberPermanentTreeFlag';
import {
  enableProfilerTimer,
  enableResumingInterruptedRenders,
  enableViewTransition,
} from 'shared/ReactFeatureFlags';

import {
  supportsPersistence,
  updateFragmentInstanceFiber,
} from './ReactFiberConfig';
import {
  includesOnlyViewTransitionEligibleLanes,
  isGestureRender,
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
import {
  HasViewTransitionMode,
  NoMode,
  PartialChildrenMode,
} from './ReactTypeOfMode';

// EXPERIMENT. Every node has one permanent fiber. A render uses scratch fibers,
// and once it has committed, and its effects have run, their content moves into
// the permanent ones.

export {enablePermanentTree};

// Whether the children of this work-in-progress fiber are only those that have
// work. All the others are in the permanent fiber.
export function hasPartialChildren(workInProgress: Fiber): boolean {
  return (
    enablePermanentTree &&
    (workInProgress.mode & PartialChildrenMode) !== NoMode
  );
}

export function canHavePartialChildren(fiber: Fiber): boolean {
  if (supportsPersistence) {
    // Host components are created again with all their children.
    return false;
  }
  switch (fiber.tag) {
    case FunctionComponent:
    case ClassComponent:
    case HostRoot:
    case HostComponent:
    case Fragment:
    case Mode:
    case ContextProvider:
    case ForwardRef:
    case MemoComponent:
    case SimpleMemoComponent:
      return true;
    default:
      return false;
  }
}

// Whether a render can leave out the children that have no work.
export function canRenderPartialChildren(
  current: Fiber,
  renderLanes: Lanes,
): boolean {
  if (!canHavePartialChildren(current) || isGestureRender(renderLanes)) {
    // A gesture clones everything that's on the screen.
    return false;
  }
  return !(
    enableViewTransition &&
    // What didn't change can still move, and view transitions animate that.
    (current.mode & HasViewTransitionMode) !== NoMode &&
    includesOnlyViewTransitionEligibleLanes(renderLanes)
  );
}

// Called when a ViewTransition mounts.
export function markViewTransitionInParents(viewTransition: Fiber): void {
  if (!enablePermanentTree) {
    return;
  }
  let parent = viewTransition.return;
  while (parent !== null && (parent.mode & HasViewTransitionMode) === NoMode) {
    parent.mode |= HasViewTransitionMode;
    if (parent.alternate !== null) {
      parent.alternate.mode |= HasViewTransitionMode;
    }
    parent = parent.return;
  }
}

// If a fiber was worked on in the render that's committing, returns the fiber
// that has the result.
function getFinishedFiber(fiber: Fiber | null, renderId: number): Fiber | null {
  if (enablePermanentTree && fiber !== null && fiber.renderId !== renderId) {
    const work = fiber.alternate;
    if (work !== null && work.renderId === renderId) {
      return work;
    }
  }
  return fiber;
}

// To go through all the children of a node in a tree that's committing. If only
// some of them were worked on, the others are found through the permanent fibers.
export function getFirstChildInFinishedTree(
  parent: Fiber,
  renderId: number,
): Fiber | null {
  if (hasPartialChildren(parent)) {
    const permanentParent: Fiber = parent.alternate as any;
    return getFinishedFiber(permanentParent.child, renderId);
  }
  return parent.child;
}

export function getSiblingInFinishedTree(
  fiber: Fiber,
  parent: Fiber,
  renderId: number,
): Fiber | null {
  if (hasPartialChildren(parent)) {
    const permanent: Fiber =
      fiber.alternate !== null && fiber.renderId === renderId
        ? fiber.alternate
        : fiber;
    return getFinishedFiber(permanent.sibling, renderId);
  }
  return fiber.sibling;
}

// Moves everything but the pointers to other fibers.
function moveContent(work: Fiber, permanent: Fiber): void {
  permanent.type = work.type;
  permanent.stateNode = work.stateNode;
  permanent.index = work.index;
  permanent.ref = work.ref;
  permanent.refCleanup = work.refCleanup;
  permanent.pendingProps = work.pendingProps;
  permanent.memoizedProps = work.memoizedProps;
  permanent.updateQueue = work.updateQueue;
  permanent.memoizedState = work.memoizedState;
  permanent.dependencies = work.dependencies;
  permanent.flags = work.flags;
  permanent.subtreeFlags = work.subtreeFlags;
  permanent.lanes = work.lanes;
  permanent.childLanes = work.childLanes;
  permanent.alternate = null;
  if (enableProfilerTimer) {
    permanent.actualDuration = work.actualDuration;
    permanent.actualStartTime = work.actualStartTime;
    permanent.selfBaseDuration = work.selfBaseDuration;
    permanent.treeBaseDuration = work.treeBaseDuration;
  }
  if (enableResumingInterruptedRenders) {
    const versions = work.versions;
    permanent.versions = versions;
    if (versions !== null) {
      versions.live = permanent;
    }
  }
}

// Nodes that are too deep to continue with recursion. The order in which nodes
// are settled doesn't matter.
const deepWork: Array<Fiber> = [];
const MAX_DEPTH = 500;

function settle(work: Fiber, permanent: Fiber, depth: number): void {
  const firstChild = work.child;
  const isShared = firstChild === permanent.child;
  moveContent(work, permanent);
  if (permanent.tag === Fragment && permanent.stateNode !== null) {
    updateFragmentInstanceFiber(permanent, permanent.stateNode);
  }
  if (isShared) {
    // It bailed out.
  } else if (depth > MAX_DEPTH) {
    deepWork.push(work, permanent);
  } else {
    settleChildren(work, firstChild, permanent, depth + 1);
  }
}

function settleChildren(
  work: Fiber,
  firstChild: Fiber | null,
  permanent: Fiber,
  depth: number,
): void {
  let child = firstChild;
  if (hasPartialChildren(work)) {
    // The list of children stays as it is.
    while (child !== null) {
      settle(child, child.alternate as any, depth);
      child = child.sibling;
    }
    return;
  }
  let previous: Fiber | null = null;
  while (child !== null) {
    const next: Fiber | null = child.sibling;
    const childPermanent = child.alternate;
    let kept: Fiber = child;
    if (childPermanent !== null) {
      kept = childPermanent;
      settle(child, childPermanent, depth);
    }
    kept.return = permanent;
    if (previous === null) {
      permanent.child = kept;
    } else {
      previous.sibling = kept;
    }
    previous = kept;
    child = next;
  }
  if (previous === null) {
    permanent.child = null;
  } else {
    previous.sibling = null;
  }
}

export function settlePermanentTree(root: FiberRoot): void {
  if (!enablePermanentTree) {
    return;
  }
  const work = root.current;
  const permanent = work.alternate;
  if (permanent === null) {
    return;
  }
  settle(work, permanent, 0);
  while (deepWork.length > 0) {
    const deepPermanent: Fiber = deepWork.pop() as any;
    const deep: Fiber = deepWork.pop() as any;
    settleChildren(deep, deep.child, deepPermanent, 0);
  }
  root.current = permanent;
}
