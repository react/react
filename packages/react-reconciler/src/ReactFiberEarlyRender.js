/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Thenable} from 'shared/ReactTypes';
import type {Fiber} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';

import {
  disableLegacyContext,
  disableLegacyContextForFunctionComponents,
  enablePermanentTree,
  enableProfilerTimer,
} from 'shared/ReactFeatureFlags';

import shallowEqual from 'shared/shallowEqual';

import {runWithFiberInDEV} from './ReactCurrentFiber';
import {createWorkInProgress} from './ReactFiber';
import {renderFunctionComponent} from './ReactFiberBeginWork';
import {NoFlags, PerformedWork, StaticMask} from './ReactFiberFlags';
import {
  checkDidRenderIdHook,
  getThenablesUsedBeforeThrow,
  resetHooksAfterThrow,
  resetHooksOnUnwind,
} from './ReactFiberHooks';
import {
  currentRenderId,
  hasChildToReuse,
  isRenderOutdated,
  lastChange,
} from './ReactFiberPausedRender';
import {
  SuspenseActionException,
  SuspenseException,
  getSuspendedThenable,
} from './ReactFiberThenable';
import {shouldPauseRender} from './ReactFiberWorkLoop';
import {excludeFromProfilerTimer, getProfilerTime} from './ReactProfilerTimer';
import {NoMode, ProfileMode} from './ReactTypeOfMode';
import {FunctionComponent, SimpleMemoComponent} from './ReactWorkTags';

// If a component only returns elements that changed, all that an update has to
// remember is its next state. So it's rendered while the children of its parent are
// compared, and what it returned is compared as well. If that's all there is to do,
// its fiber doesn't become a part of the tree, so nothing visits, completes or
// commits it. ReactFiberDirectUpdates moves its state to the permanent fiber.
//
// It renders like every other component. If it turns out that there's more to do, for
// example because it has an effect, or something in it needs a fiber, then the same
// fiber is used for that. It begins with the result, so that the component isn't
// called again.

export type EarlyRender = {
  children: any,
  // Only one of these, if it didn't return.
  didThrow: boolean,
  error: mixed,
  thenables: Array<Thenable<any>> | null,
  // The lanes of updates that it skipped.
  lanes: Lanes,
  // The number of the last change to anything when it rendered.
  change: number,
  // For the performance track.
  previousProps: any,
};

export function isEarlyRenderedType(fiber: Fiber): boolean {
  return fiber.tag === FunctionComponent || fiber.tag === SimpleMemoComponent;
}

export function canRenderEarly(fiber: Fiber): boolean {
  return (
    disableLegacyContext ||
    disableLegacyContextForFunctionComponents ||
    fiber.type.contextTypes == null
  );
}

function getEarlyRender(work: Fiber): EarlyRender | null {
  // It has a list of direct updates once it began.
  const render = work.stateNode;
  return render !== null && !Array.isArray(render) ? render : null;
}

// Returns the fiber if it was already rendered with these props, or if it's memoized,
// with equal ones.
export function getEarlyRenderedWork(
  current: Fiber,
  nextProps: any,
): Fiber | null {
  if (!enablePermanentTree || !isEarlyRenderedType(current)) {
    return null;
  }
  const work = current.alternate;
  if (work === null || work.renderId !== currentRenderId) {
    return null;
  }
  const render = getEarlyRender(work);
  return render !== null &&
    (work.pendingProps === nextProps ||
      (current.tag === SimpleMemoComponent &&
        shallowEqual(work.pendingProps, nextProps))) &&
    !isRenderOutdated(current, work, render.change)
    ? work
    : null;
}

// Returns null if it can't render yet.
export function renderEarly(
  current: Fiber,
  nextProps: any,
  renderLanes: Lanes,
  canRenderNow: boolean,
): Fiber | null {
  const existing = getEarlyRenderedWork(current, nextProps);
  if (existing !== null) {
    return existing;
  }
  if (!canRenderNow || hasChildToReuse(current) || shouldPauseRender()) {
    return null;
  }
  const work = createWorkInProgress(current, nextProps);
  // For component stacks. It gets the real one if it needs its fiber.
  work.return = current.return;
  const render: EarlyRender = {
    children: null,
    didThrow: false,
    error: null,
    thenables: null,
    lanes: 0,
    change: lastChange,
    previousProps: null,
  };
  const isProfiling =
    enableProfilerTimer && (work.mode & ProfileMode) !== NoMode;
  const startTime = isProfiling ? getProfilerTime() : 0;
  try {
    render.children = __DEV__
      ? runWithFiberInDEV(
          work,
          renderFunctionComponent,
          current,
          work,
          work.type,
          nextProps,
          renderLanes,
        )
      : renderFunctionComponent(
          current,
          work,
          work.type,
          nextProps,
          renderLanes,
        );
    render.lanes = work.lanes;
  } catch (thrownValue) {
    if (thrownValue === SuspenseException) {
      // The fiber waits for the same one.
      getSuspendedThenable();
      render.thenables = getThenablesUsedBeforeThrow();
    } else {
      render.didThrow = true;
      render.error =
        thrownValue === SuspenseActionException
          ? getSuspendedThenable()
          : thrownValue;
    }
    resetHooksAfterThrow();
    resetHooksOnUnwind(work);
  }
  checkDidRenderIdHook();
  if (isProfiling) {
    const duration = getProfilerTime() - startTime;
    work.actualStartTime = startTime;
    work.actualDuration = work.selfBaseDuration = duration;
    excludeFromProfilerTimer(duration);
  }
  work.flags |= PerformedWork;
  work.stateNode = render;
  return work;
}

export function getEarlyRenderedChildren(work: Fiber): any {
  return (work.stateNode as EarlyRender).children;
}

export function hasEffectsOfRender(work: Fiber): boolean {
  return (work.flags & ~(StaticMask | PerformedWork)) !== NoFlags;
}

// Whether there's more to do than to move its state.
export function needsFiberAfterRender(work: Fiber): boolean {
  const render: EarlyRender = work.stateNode;
  return (
    render.didThrow || render.thenables !== null || hasEffectsOfRender(work)
  );
}

// Moves the result to the permanent fiber. The other fields can't have changed.
export function commitEarlyRender(
  permanent: Fiber,
  work: Fiber,
  parentWithFiber: Fiber | null,
): void {
  if (enableProfilerTimer && (work.mode & ProfileMode) !== NoMode) {
    (work.stateNode as EarlyRender).previousProps = permanent.memoizedProps;
    const difference =
      (work.selfBaseDuration as any) - (permanent.selfBaseDuration as any);
    permanent.actualDuration = work.actualDuration;
    permanent.actualStartTime = work.actualStartTime;
    permanent.selfBaseDuration = work.selfBaseDuration;
    // Up to the one that has this in its list, which included it already.
    let node: Fiber | null = permanent;
    while (node !== null && node !== parentWithFiber) {
      (node as any).treeBaseDuration += difference;
      node = node.return;
    }
  }
  permanent.type = work.type;
  permanent.memoizedState = work.memoizedState;
  permanent.updateQueue = work.updateQueue;
  permanent.dependencies = work.dependencies;
}

// Called when the fiber begins after all.
export function takeEarlyRender(workInProgress: Fiber): EarlyRender | null {
  if (!enablePermanentTree) {
    return null;
  }
  const render = getEarlyRender(workInProgress);
  if (render !== null) {
    workInProgress.stateNode = null;
  }
  return render;
}
