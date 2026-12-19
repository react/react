/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from './ReactInternalTypes';

import {enablePermanentTree} from './ReactFiberPermanentTreeFlag';
import {
  enableProfilerTimer,
  enableResumingInterruptedRenders,
} from 'shared/ReactFeatureFlags';

import {supportsPersistence} from './ReactFiberConfig';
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

// EXPERIMENT. Every node has one permanent fiber. A render uses scratch fibers,
// and once it has committed, and its effects have run, their content moves into
// the permanent ones.

export {enablePermanentTree};

// Whether the children of this work-in-progress fiber are only those that have
// work. All the others are in the permanent fiber.
export function hasPartialChildren(workInProgress: Fiber): boolean {
  return enablePermanentTree && workInProgress.isPartial === true;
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

// The next sibling of a fiber of a tree that's committing, and the parent to
// continue with if there is none. If only some of the children of a node were
// worked on, the others are found through the permanent fibers.
export function getSiblingInFinishedTree(
  fiber: Fiber,
  parent: Fiber,
  renderId: number,
): Fiber | null {
  let sibling;
  if (parent.isPartial === true) {
    const permanent =
      fiber.alternate !== null && fiber.renderId === renderId
        ? fiber.alternate
        : fiber;
    sibling = permanent.sibling;
  } else {
    sibling = fiber.sibling;
  }
  if (sibling !== null) {
    const work = sibling.alternate;
    if (
      work !== null &&
      work.renderId === renderId &&
      sibling.renderId !== renderId
    ) {
      return work;
    }
  }
  return sibling;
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
  if (work.isPartial === true) {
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
