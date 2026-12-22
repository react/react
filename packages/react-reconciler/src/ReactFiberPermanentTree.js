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

import {
  enableOptimisticKey,
  enablePermanentTree,
  enableProfilerTimer,
  enableViewTransition,
} from 'shared/ReactFeatureFlags';

import {
  clearDirectUpdates,
  releaseComparedFibers,
} from './ReactFiberDirectUpdates';
import {detachRemovedTrees} from './ReactFiberDirectChildren';
import {currentRootRenderLanes} from './ReactFiberPausedRender';
import {
  hasPartialChildren,
  forgetChildWithWork,
  markTreeSettled,
  unsettledRootFiber,
} from './ReactFiberPermanentFiber';
import {
  supportsPersistence,
  updateFragmentInstanceFiber,
} from './ReactFiberConfig';
import {
  NoLanes,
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
  ViewTransitionComponent,
} from './ReactWorkTags';
import {isInRevealedTree} from './ReactFiberHiddenContext';
import {UnchangedMode, HasViewTransitionMode, NoMode} from './ReactTypeOfMode';
import {
  hasContextChanged as hasLegacyContextChanged,
  isContextProvider as isLegacyContextProvider,
} from './ReactFiberLegacyContext';

// Every node has one permanent fiber. A render creates temporary work fibers, and
// once it has committed, and its effects have run, their content moves into the
// permanent ones. React used to keep both, and take turns between them.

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
  if (
    !canHavePartialChildren(current) ||
    isInRevealedTree() ||
    // A gesture clones everything that's on the screen.
    isGestureRender(renderLanes) ||
    // Everything below renders again. A provider only marks that after it has
    // rendered.
    hasLegacyContextChanged() ||
    (current.tag === ClassComponent && isLegacyContextProvider(current.type))
  ) {
    return false;
  }
  return !(
    enableViewTransition &&
    // The same lanes that the commit checks. A deferred render is entangled with
    // others.
    includesOnlyViewTransitionEligibleLanes(currentRootRenderLanes) &&
    // What didn't change can still move, and view transitions animate that.
    ((current.mode & HasViewTransitionMode) !== NoMode ||
      isDirectlyInViewTransition(current))
  );
}

// A view transition names all the elements that it finds first, also those in
// portals and singletons.
function isDirectlyInViewTransition(fiber: Fiber): boolean {
  let node: Fiber | null = fiber;
  while (node !== null) {
    switch (node.tag) {
      case ViewTransitionComponent:
        return true;
      case HostRoot:
      case HostComponent:
        return false;
    }
    node = node.return;
  }
  return false;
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

// Moves everything but the pointers to other fibers.
function moveContent(work: Fiber, permanent: Fiber): void {
  permanent.pendingProps = work.pendingProps;
  permanent.memoizedProps = work.memoizedProps;
  permanent.index = work.index;
  permanent.flags = work.flags;
  permanent.lanes = work.lanes;
  permanent.alternate = null;
  if (enableProfilerTimer) {
    permanent.actualDuration = work.actualDuration;
    permanent.actualStartTime = work.actualStartTime;
    permanent.selfBaseDuration = work.selfBaseDuration;
    permanent.treeBaseDuration = work.treeBaseDuration;
  }
  if (__DEV__) {
    permanent._debugInfo = work._debugInfo;
    permanent._debugOwner = work._debugOwner;
  }
  permanent.childLanes = work.childLanes;
  if (work.childLanes !== NoLanes) {
    forgetChildWithWork(permanent);
  }
  permanent.subtreeFlags = work.subtreeFlags;
  permanent.ref = work.ref;
  // Elements have some if a context is their child.
  permanent.dependencies = work.dependencies;
  if (enableOptimisticKey) {
    // It may have been filled in.
    permanent.key = work.key;
  }
  permanent.type = work.type;
  permanent.stateNode = work.stateNode;
  permanent.updateQueue = work.updateQueue;
  permanent.memoizedState = work.memoizedState;
}

// Nodes that are too deep to continue with recursion. The order in which nodes
// are settled doesn't matter.
const deepWork: Array<Fiber> = [];
const MAX_DEPTH = 500;

function settle(work: Fiber, permanent: Fiber, depth: number): void {
  const firstChild = work.child;
  const isShared = firstChild === permanent.child;
  clearDirectUpdates(work);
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
      const childPermanent: Fiber = child.alternate as any;
      if (
        child.child === null &&
        childPermanent.child === null &&
        childPermanent.tag === HostComponent
      ) {
        // Usually that's most of them.
        moveContent(child, childPermanent);
      } else {
        settle(child, childPermanent, depth);
      }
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
      if ((child.mode & UnchangedMode) !== NoMode) {
        // Only its place in the list can be different.
        childPermanent.index = child.index;
        childPermanent.alternate = null;
        if (enableOptimisticKey) {
          childPermanent.key = child.key;
        }
      } else {
        settle(child, childPermanent, depth);
      }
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

// Called when the effects of a commit are done, and before anything renders. If a
// callback like onRecoverableError renders right away, that has to start from
// the permanent tree as well.
export function settlePermanentTree(): void {
  const work = unsettledRootFiber;
  if (!enablePermanentTree || work === null) {
    return;
  }
  markTreeSettled();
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
  detachRemovedTrees();
  releaseComparedFibers();
  const root: FiberRoot = permanent.stateNode;
  root.current = permanent;
}
