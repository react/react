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
import type {ReactElement} from 'shared/ReactElementType';
import type {TypeOfMode} from './ReactTypeOfMode';
import type {Hook} from './ReactFiberHooks';
import {NoLanes, removeLanes} from './ReactFiberLane';

import {
  disableLegacyContext,
  disableLegacyContextForFunctionComponents,
  enablePermanentTree,
  enableProfilerTimer,
} from 'shared/ReactFeatureFlags';

import shallowEqual from 'shared/shallowEqual';

import {runWithFiberInDEV} from './ReactCurrentFiber';
import {createWorkInProgress, isSimpleFunctionComponent} from './ReactFiber';
import {resolveTypeForHotReloading} from './ReactFiberHotReloading';
import {
  ClassDidBailOut,
  renderClassComponent,
  renderForwardRef,
  renderFunctionComponent,
} from './ReactFiberBeginWork';
import {
  NeedsPropagation,
  NoFlags,
  Passive,
  PerformedWork,
  StaticMask,
  Update,
} from './ReactFiberFlags';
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
import {NoMode, ProfileMode, StrictEffectsMode} from './ReactTypeOfMode';
import {
  ClassComponent,
  ForwardRef,
  Fragment,
  FunctionComponent,
  HostComponent,
  MemoComponent,
  SimpleMemoComponent,
} from './ReactWorkTags';

// If a component only returns elements that changed, all that an update has to
// remember is its next state. So it's rendered while the children of its parent are
// compared, and what it returned is compared as well. If that's all there is to do,
// its fiber doesn't become a part of the tree, so nothing visits, completes or
// commits it. ReactFiberDirectUpdates moves its state to the permanent fiber.
//
// It renders like every other component. If it turns out that there's more to do, for
// example because it suspended, or something in it needs a fiber, then the same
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
  // The lanes that it has only because it updated itself while it rendered.
  ownLanes: Lanes,
  // The number of the last change to anything when it rendered.
  change: number,
  // A class only has one place for this, so it says which fiber it belongs to.
  work: Fiber,
  // Whether shouldComponentUpdate returned false.
  didBailOut: boolean,
};

export function isEarlyRenderedType(fiber: Fiber): boolean {
  switch (fiber.tag) {
    case FunctionComponent:
    case SimpleMemoComponent:
    case ForwardRef:
    case ClassComponent:
      return true;
    default:
      return false;
  }
}

function isLegacyContextUser(type: any): boolean {
  return (
    !disableLegacyContext &&
    (type.contextTypes != null || type.childContextTypes != null)
  );
}

export function canRenderEarly(fiber: Fiber): boolean {
  if (fiber.tag === ClassComponent) {
    const instance = fiber.stateNode;
    return (
      !isLegacyContextUser(fiber.type) &&
      // These can update the state while it renders.
      typeof instance.componentWillReceiveProps !== 'function' &&
      typeof instance.UNSAFE_componentWillReceiveProps !== 'function' &&
      typeof instance.componentWillUpdate !== 'function' &&
      typeof instance.UNSAFE_componentWillUpdate !== 'function'
    );
  }
  return (
    fiber.tag === ForwardRef ||
    disableLegacyContext ||
    disableLegacyContextForFunctionComponents ||
    fiber.type.contextTypes == null
  );
}

function setEarlyRender(work: Fiber, render: EarlyRender | null): void {
  if (work.tag === ClassComponent) {
    if (work.stateNode === null) {
      // Its constructor threw, so there's nothing to keep.
      return;
    }
    work.stateNode.__reactInternalEarlyRender = render;
  } else {
    work.stateNode = render;
  }
}

function getEarlyRender(work: Fiber): EarlyRender | null {
  if (!isEarlyRenderedType(work)) {
    // It keeps something else there, like the container of a portal.
    return null;
  }
  if (work.tag === ClassComponent) {
    // It's null before the first render.
    const instance = work.stateNode;
    const renderOfInstance =
      instance !== null ? instance.__reactInternalEarlyRender : null;
    return renderOfInstance != null && renderOfInstance.work === work
      ? renderOfInstance
      : null;
  }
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

// Returns the props that it was already rendered with, or null if it wasn't.
export function getEarlyRenderedProps(current: Fiber): any {
  const work = current.alternate;
  if (
    !isEarlyRenderedType(current) ||
    work === null ||
    getEarlyRenderedWork(current, work.pendingProps) === null
  ) {
    return null;
  }
  return work.pendingProps;
}

function renderWork(
  // It's null for a component that's added.
  current: Fiber | null,
  work: Fiber,
  renderLanes: Lanes,
): EarlyRender {
  const previousLanes = current !== null ? current.lanes : NoLanes;
  const render: EarlyRender = {
    children: null,
    didThrow: false,
    error: null,
    thenables: null,
    lanes: 0,
    ownLanes: 0,
    change: lastChange,
    work,
    didBailOut: false,
  };
  const isProfiling =
    enableProfilerTimer && (work.mode & ProfileMode) !== NoMode;
  const startTime = isProfiling ? getProfilerTime() : 0;
  const renderComponent =
    work.tag === ClassComponent
      ? renderClassComponent
      : work.tag === ForwardRef
        ? renderForwardRef
        : renderFunctionComponent;
  try {
    const children = __DEV__
      ? runWithFiberInDEV(
          work,
          renderComponent,
          current,
          work,
          work.type,
          work.pendingProps,
          renderLanes,
        )
      : renderComponent(
          current,
          work,
          work.type,
          work.pendingProps,
          renderLanes,
        );
    if (children === ClassDidBailOut) {
      render.didBailOut = true;
    } else {
      render.children = children;
    }
    render.lanes = work.lanes;
    if (current !== null) {
      render.ownLanes = current.lanes & ~previousLanes;
    }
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
  if (!render.didBailOut) {
    // React DevTools reads this flag.
    work.flags |= PerformedWork;
  }
  setEarlyRender(work, render);
  return render;
}

// Renders a component that an update adds. Returns null if there's more to do than to
// create what it returned.
export function mountEarly(
  fiber: Fiber,
  renderLanes: Lanes,
): EarlyRender | null {
  const existing = getEarlyRender(fiber);
  if (existing !== null) {
    return isMountComplete(fiber, existing) ? existing : null;
  }
  fiber.flags = NoFlags;
  let type = fiber.type;
  if (fiber.tag === ClassComponent && isLegacyContextUser(type)) {
    return null;
  }
  if (fiber.tag === MemoComponent) {
    if (type.compare !== null || !isSimpleFunctionComponent(type.type)) {
      return null;
    }
    type = type.type;
  }
  if (
    shouldPauseRender() ||
    (__DEV__ &&
      fiber.tag !== ForwardRef &&
      fiber.tag !== ClassComponent &&
      needsMountWarning(type))
  ) {
    return null;
  }
  if (fiber.tag === MemoComponent) {
    // The same as when it mounts with a fiber.
    fiber.tag = SimpleMemoComponent;
    fiber.type = __DEV__ ? resolveTypeForHotReloading(type) : type;
  }
  const render = renderWork(null, fiber, renderLanes);
  return isMountComplete(fiber, render) ? render : null;
}

// Whether all that's left is to create what it returned.
function isMountComplete(fiber: Fiber, render: EarlyRender): boolean {
  return !(
    render.didThrow ||
    render.thenables !== null ||
    render.lanes !== NoLanes ||
    needsFiberForEffects(fiber) ||
    // Those run twice when they mount.
    (__DEV__ &&
      (fiber.mode & StrictEffectsMode) !== NoMode &&
      (fiber.flags & (Update | Passive)) !== NoFlags)
  );
}

// The normal way to mount a function component warns about these.
function needsMountWarning(type: any): boolean {
  return (
    type.contextTypes != null ||
    type.childContextTypes != null ||
    type.contextType != null ||
    typeof type.getDerivedStateFromProps === 'function' ||
    (type.prototype != null && typeof type.prototype.render === 'function')
  );
}

// If something that was added needs a fiber after all, its components don't have to
// render again. These are the ones that did, by their props. Each element has its own,
// but it can be used more than once.
const mountedEarly: Map<any, Array<Fiber>> = new Map();
let mountedEarlyId = 0;

export function keepMounts(fiber: Fiber): void {
  if (mountedEarlyId !== currentRenderId) {
    mountedEarly.clear();
    mountedEarlyId = currentRenderId;
  }
  if (getEarlyRender(fiber) !== null) {
    const props = fiber.pendingProps;
    const fibers = mountedEarly.get(props);
    if (fibers === undefined) {
      mountedEarly.set(props, [fiber]);
    } else if (!fibers.includes(fiber)) {
      fibers.push(fiber);
    }
  }
  let child = fiber.child;
  while (child !== null) {
    keepMounts(child);
    child = child.sibling;
  }
}

// What it rendered with isn't needed anymore.
export function finishEarlyMount(fiber: Fiber): void {
  if (isEarlyRenderedType(fiber)) {
    setEarlyRender(fiber, null);
  }
}

export function forgetMounts(): void {
  mountedEarly.clear();
}

export function takeMount(
  element: ReactElement,
  mode: TypeOfMode,
  lanes: Lanes,
): Fiber | null {
  if (mountedEarly.size === 0 || mountedEarlyId !== currentRenderId) {
    return null;
  }
  const fibers = mountedEarly.get(element.props);
  const fiber = fibers !== undefined ? fibers.shift() : undefined;
  if (fiber === undefined || fiber.elementType !== element.type) {
    return null;
  }
  const render = getEarlyRender(fiber);
  if (
    render === null ||
    render.change !== lastChange ||
    fiber.key !== element.key
  ) {
    return null;
  }
  fiber.mode = mode;
  fiber.lanes = lanes;
  fiber.child = fiber.sibling = null;
  fiber.index = 0;
  if (enableProfilerTimer && (mode & ProfileMode) !== NoMode) {
    // Without what's inside of it, because that's added again.
    fiber.actualDuration = fiber.selfBaseDuration;
  }
  return fiber;
}

// Returns null if it can't render yet.
export function renderEarly(
  current: Fiber,
  nextProps: any,
  nextRef: any,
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
  work.ref = nextRef;
  renderWork(current, work, renderLanes);
  return work;
}

export function getEarlyRenderedChildren(work: Fiber): any {
  return (getEarlyRender(work) as any).children;
}

export function didBailOut(work: Fiber): boolean {
  return (getEarlyRender(work) as any).didBailOut;
}

// Nothing uses this work anymore. The instance of a class stays, so it has to forget it.
export function releaseWork(permanent: Fiber): void {
  const work = permanent.alternate;
  permanent.alternate = null;
  if (
    work !== null &&
    work.tag === ClassComponent &&
    work.stateNode !== null &&
    getEarlyRender(work) !== null
  ) {
    setEarlyRender(work, null);
  }
  if (work !== null && work.renderId !== currentRenderId) {
    releaseWorkInside(permanent, work.renderId);
  }
}

// The components inside of an abandoned one may have rendered as well. Nothing visits
// them if this one has nothing to do now. It only looks at the elements in between, so
// it's not more than what that render did.
function releaseWorkInside(parent: Fiber, abandonedId: number): void {
  let child = parent.child;
  while (child !== null) {
    const work = child.alternate;
    if (work !== null) {
      if (work.renderId === abandonedId) {
        releaseWork(child);
      }
    } else if (
      child.tag === HostComponent ||
      child.tag === Fragment ||
      child.tag === MemoComponent
    ) {
      releaseWorkInside(child, abandonedId);
    }
    child = child.sibling;
  }
}

// Effects and componentDidUpdate don't need a fiber in the tree. The parent runs them in
// the same phases and order, see commitDirectUpdates.
export function needsFiberForEffects(work: Fiber): boolean {
  // If something in it has to look for a context that changed, it has a fiber anyway.
  // So it doesn't matter whether this one read a context.
  const flags = work.flags & ~(StaticMask | PerformedWork | NeedsPropagation);
  if (flags === NoFlags) {
    return false;
  }
  return (flags & ~(Update | Passive)) !== NoFlags;
}

// Whether there's more to do than to move its state.
export function needsFiberAfterRender(work: Fiber): boolean {
  const render: EarlyRender = getEarlyRender(work) as any;
  const current: Fiber = work.alternate as any;
  return (
    render.didThrow ||
    render.thenables !== null ||
    // useDeferredValue scheduled another render. The lane has to get to the parents.
    // They know about the updates that it skipped already.
    removeLanes(render.lanes, current.lanes) !== NoLanes ||
    needsFiberForEffects(work)
  );
}

// Another update can have arrived since, with the same lanes.
function hasPendingUpdate(firstHook: Hook | null): boolean {
  let hook = firstHook;
  while (hook !== null) {
    if (hook.queue != null && hook.queue.pending != null) {
      return true;
    }
    hook = hook.next;
  }
  return false;
}

// Moves the result to the permanent fiber. The other fields can't have changed. This
// fiber gets what was there before, because DevTools compares both.
export function commitEarlyRender(
  permanent: Fiber,
  work: Fiber,
  parentWithFiber: Fiber | null,
): void {
  if (enableProfilerTimer && (work.mode & ProfileMode) !== NoMode) {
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
  if (permanent.lanes !== NoLanes) {
    const ownLanes = (getEarlyRender(work) as any).ownLanes;
    if (ownLanes !== NoLanes && !hasPendingUpdate(permanent.memoizedState)) {
      permanent.lanes &= ~ownLanes;
    }
  }
  if (work.tag === ClassComponent) {
    setEarlyRender(work, null);
  }
  const {type, memoizedState, updateQueue, dependencies} = permanent;
  permanent.type = work.type;
  permanent.memoizedState = work.memoizedState;
  permanent.updateQueue = work.updateQueue;
  permanent.dependencies = work.dependencies;
  permanent.flags = work.flags;
  work.type = type;
  work.memoizedProps = permanent.memoizedProps;
  work.memoizedState = memoizedState;
  work.updateQueue = updateQueue;
  work.dependencies = dependencies;
}

// Called when the fiber begins after all.
export function takeEarlyRender(workInProgress: Fiber): EarlyRender | null {
  if (!enablePermanentTree) {
    return null;
  }
  const render = getEarlyRender(workInProgress);
  if (render !== null) {
    setEarlyRender(workInProgress, null);
    if (enableProfilerTimer && (workInProgress.mode & ProfileMode) !== NoMode) {
      // The timer that's running now is for the same component. So it's as if that had
      // started earlier.
      const duration: number = workInProgress.selfBaseDuration as any;
      (workInProgress as any).actualDuration -= duration;
      excludeFromProfilerTimer(-duration);
    }
  }
  return render;
}
