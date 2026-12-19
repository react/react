/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactElement} from 'shared/ReactElementType';
import type {
  Dependencies,
  Fiber,
  FiberRoot,
  HookType,
} from './ReactInternalTypes';
import type {FunctionComponentUpdateQueue} from './ReactFiberHooks';
import type {Lanes} from './ReactFiberLane';
import type {Flags} from './ReactFiberFlags';
import type {TypeOfMode} from './ReactTypeOfMode';

import {
  enableProfilerTimer,
  enableResumingInterruptedRenders,
} from 'shared/ReactFeatureFlags';
import is from 'shared/objectIs';
import shallowEqual from 'shared/shallowEqual';

import {createFiberFromElement, resetWorkInProgress} from './ReactFiber';
import {
  NoFlags,
  DidPropagateContext,
  Placement,
  PlacementDEV,
} from './ReactFiberFlags';
import {
  NoLanes,
  includesBlockingLane,
  includesSomeLane,
  isGestureRender,
  isSubsetOfLanes,
} from './ReactFiberLane';
import {SimpleMemoComponent} from './ReactWorkTags';
import {checkIfContextChanged} from './ReactFiberNewContext';
import {getIsHydrating} from './ReactFiberHydrationContext';
import {resolveTypeForHotReloading} from './ReactFiberHotReloading';
import {stopProfilerTimerIfRunning} from './ReactProfilerTimer';
import {markSkippedUpdateLanes} from './ReactFiberWorkLoop';

// When a render is interrupted, the next render of the same lanes starts again
// from the root. To not repeat the work that was already done, we remember what
// each function component rendered. If nothing that the component depends on
// has changed by the time we get to it again, we use that instead of calling
// it.
//
// Only calls to components are skipped. The rest of the render phase runs as
// usual: the children are reconciled against the tree that is current by then,
// and the host instances and effect flags are derived from that.

// What a function component rendered, along with what it depended on.
type RenderedComponent = {
  // Inputs
  Component: any,
  props: any,
  secondArg: mixed,
  renderLanes: Lanes,
  // The hooks of the current fiber, or null if the component was mounting. They
  // are replaced whenever a component with hooks renders and commits.
  currentHooks: any,

  // Output
  children: any,
  memoizedState: any,
  updateQueue: mixed,
  lanes: Lanes,
  dependencies: Dependencies | null,
  flags: Flags,
  selfBaseDuration: number,
  debugHookTypes: Array<HookType> | null,
};

// The components that were rendered in some lanes, by attempts that didn't
// commit.
export type InterruptedRender = {
  lanes: Lanes,
  components: Map<Fiber, RenderedComponent>,
  // Fibers that haven't mounted can't be found from the current tree. Find them
  // by the props of the element they were created for, which are unique to it.
  // We have to use the same fiber again, not only what it rendered, because its
  // hooks are bound to it.
  mounts: Map<any, Array<Fiber>>,
};

// The render that is in progress, or has finished but not committed.
let attemptRoot: FiberRoot | null = null;
let attempt: InterruptedRender | null = null;
// The earlier attempts at the same lanes, if there are any to continue from.
let interruptedRender: InterruptedRender | null = null;
// The fibers of the earlier attempts that this one has started mounting.
let resumedMounts: Array<Fiber> = [];

// Whether the component that is rendering did something other than return its
// children and hooks, so that it has to be called every time.
let didRenderWithSideEffect: boolean = false;

function createInterruptedRender(lanes: Lanes): InterruptedRender {
  return {lanes, components: new Map(), mounts: new Map()};
}

// Called before a new attempt starts. The previous one didn't commit.
export function saveInterruptedRender(): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  const root = attemptRoot;
  const finishedAttempt = attempt;
  if (root !== null && finishedAttempt !== null) {
    // Add to the work of the attempts before it that this one didn't get to.
    const saved =
      interruptedRender !== null
        ? interruptedRender
        : createInterruptedRender(finishedAttempt.lanes);
    finishedAttempt.components.forEach((rendered, fiber) => {
      saved.components.set(fiber, rendered);
      if (enableProfilerTimer) {
        // Now that the component has completed, we know how long it took.
        rendered.selfBaseDuration = fiber.selfBaseDuration as any;
      }
      if (fiber.alternate === null) {
        saveInterruptedMount(saved, fiber);
      }
    });
    // The attempt may have been interrupted before it got to these.
    resumedMounts.forEach(fiber => saveInterruptedMount(saved, fiber));
    if (saved.components.size > 0) {
      if (root.interruptedRenders === null) {
        root.interruptedRenders = [saved];
      } else {
        root.interruptedRenders.push(saved);
      }
    }
  }
  resetAttempt();
}

function resetAttempt(): void {
  attemptRoot = null;
  attempt = null;
  interruptedRender = null;
  resumedMounts = [];
}

function saveInterruptedMount(saved: InterruptedRender, fiber: Fiber): void {
  const rendered = saved.components.get(fiber);
  if (rendered !== undefined) {
    const fibers = saved.mounts.get(rendered.props);
    if (fibers === undefined) {
      saved.mounts.set(rendered.props, [fiber]);
    } else if (fibers.indexOf(fiber) === -1) {
      fibers.push(fiber);
    }
  }
}

// Called when a new attempt starts, after all updates were added to their
// queues.
export function startResumableRender(root: FiberRoot, lanes: Lanes): void {
  if (
    !enableResumingInterruptedRenders ||
    lanes === NoLanes ||
    // These are not interrupted.
    includesBlockingLane(lanes) ||
    isGestureRender(lanes)
  ) {
    return;
  }
  attemptRoot = root;
  attempt = createInterruptedRender(lanes);
  const interruptedRenders = root.interruptedRenders;
  if (interruptedRenders !== null) {
    for (let i = 0; i < interruptedRenders.length; i++) {
      if (interruptedRenders[i].lanes === lanes) {
        interruptedRender = interruptedRenders[i];
        interruptedRenders.splice(i, 1);
        break;
      }
    }
  }
}

// Called when we have to render from scratch, because something that we can't
// observe may have changed during the render.
export function discardInterruptedRenders(root: FiberRoot): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  root.interruptedRenders = null;
  if (attemptRoot === root) {
    resetAttempt();
  }
}

// Called when a render commits, after its lanes were marked as finished.
export function releaseInterruptedRendersOnCommit(
  root: FiberRoot,
  committedLanes: Lanes,
): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  if (attemptRoot === root) {
    // This is the render that is committing.
    resetAttempt();
  }
  const interruptedRenders = root.interruptedRenders;
  if (interruptedRenders !== null) {
    const remaining = interruptedRenders.filter(
      ({lanes}) =>
        !includesSomeLane(lanes, committedLanes) &&
        isSubsetOfLanes(root.pendingLanes, lanes),
    );
    root.interruptedRenders = remaining.length > 0 ? remaining : null;
  }
}

// Called when a component receives an update that what it rendered so far
// doesn't include.
export function invalidateRenderedComponent(
  root: FiberRoot,
  fiber: Fiber,
): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  const interruptedRenders = root.interruptedRenders;
  if (interruptedRenders !== null) {
    for (let i = 0; i < interruptedRenders.length; i++) {
      deleteRenderedComponent(interruptedRenders[i], fiber);
    }
  }
  if (attempt !== null) {
    deleteRenderedComponent(attempt, fiber);
  }
  if (interruptedRender !== null) {
    deleteRenderedComponent(interruptedRender, fiber);
  }
}

function deleteRenderedComponent(render: InterruptedRender, fiber: Fiber) {
  render.components.delete(fiber);
  const alternate = fiber.alternate;
  if (alternate !== null) {
    render.components.delete(alternate);
  }
}

// Creates a fiber for an element, or returns the one that an earlier attempt
// was mounting for it.
export function createOrResumeFiberFromElement(
  element: ReactElement,
  mode: TypeOfMode,
  lanes: Lanes,
): Fiber {
  if (enableResumingInterruptedRenders && interruptedRender !== null) {
    const fibers = interruptedRender.mounts.get(element.props);
    if (fibers !== undefined) {
      for (let i = 0; i < fibers.length; i++) {
        const fiber = fibers[i];
        if (
          fiber.elementType === element.type &&
          fiber.key === element.key &&
          fiber.mode === mode
        ) {
          // The same element can be rendered more than once. Each needs a
          // fiber of its own.
          fibers.splice(i, 1);
          if (interruptedRender.components.has(fiber)) {
            resumedMounts.push(fiber);
            return resetInterruptedMount(fiber, element, lanes);
          }
          // It was updated. Mount it from scratch.
          i--;
        }
      }
    }
  }
  return createFiberFromElement(element, mode, lanes);
}

function resetInterruptedMount(
  fiber: Fiber,
  element: ReactElement,
  lanes: Lanes,
): Fiber {
  resetWorkInProgress(fiber, lanes);
  fiber.flags = NoFlags;
  fiber.deletions = null;
  fiber.return = null;
  fiber.sibling = null;
  fiber.index = 0;
  fiber.pendingProps = element.props;
  if (__DEV__) {
    fiber.type = resolveTypeForHotReloading(fiber.type);
  }
  return fiber;
}

// Called before a function component renders. If an earlier attempt rendered it
// and the result still applies, restores its hooks and returns the result.
export function resumeComponent(
  current: Fiber | null,
  workInProgress: Fiber,
  Component: any,
  nextProps: any,
  secondArg: mixed,
  renderLanes: Lanes,
): RenderedComponent | null {
  if (!enableResumingInterruptedRenders || attempt === null) {
    return null;
  }
  didRenderWithSideEffect = false;
  if (interruptedRender === null || getIsHydrating()) {
    return null;
  }
  const components = interruptedRender.components;
  let rendered = components.get(workInProgress);
  if (rendered === undefined && current !== null) {
    // The fibers trade places if something else commits in the meantime.
    rendered = components.get(current);
  }
  if (
    rendered === undefined ||
    rendered.Component !== Component ||
    rendered.secondArg !== secondArg ||
    rendered.renderLanes !== renderLanes ||
    rendered.currentHooks !==
      (current !== null ? current.memoizedState : null) ||
    (rendered.props !== nextProps &&
      !(
        workInProgress.tag === SimpleMemoComponent &&
        shallowEqual(rendered.props, nextProps)
      )) ||
    (rendered.dependencies !== null &&
      checkIfContextChanged(rendered.dependencies)) ||
    didStoresChange(rendered.updateQueue as any)
  ) {
    return null;
  }

  workInProgress.pendingProps = rendered.props;
  workInProgress.memoizedState = rendered.memoizedState;
  workInProgress.updateQueue = rendered.updateQueue;
  workInProgress.lanes = rendered.lanes;
  markSkippedUpdateLanes(rendered.lanes);
  workInProgress.dependencies = rendered.dependencies;
  workInProgress.flags |= rendered.flags;
  // Like when we bail out, this didn't measure how long the component takes.
  if (enableProfilerTimer) {
    stopProfilerTimerIfRunning(workInProgress);
    workInProgress.selfBaseDuration = rendered.selfBaseDuration;
  }
  if (__DEV__) {
    workInProgress._debugHookTypes = rendered.debugHookTypes;
  }
  // Keep it for the next attempt, in case this one is interrupted too.
  attempt.components.set(workInProgress, rendered);
  return rendered;
}

function didStoresChange(
  updateQueue: FunctionComponentUpdateQueue | null,
): boolean {
  const checks = updateQueue !== null ? updateQueue.stores : null;
  if (checks !== null) {
    for (let i = 0; i < checks.length; i++) {
      const {getSnapshot, value} = checks[i];
      try {
        if (!is(getSnapshot(), value)) {
          return true;
        }
      } catch (error) {
        // Render again, so that the component throws it.
        return true;
      }
    }
  }
  return false;
}

// Called if a component does something during render that has to happen in every
// attempt.
export function markRenderedWithSideEffect(): void {
  didRenderWithSideEffect = true;
}

// Called after a function component has rendered without suspending.
export function saveRenderedComponent(
  current: Fiber | null,
  workInProgress: Fiber,
  Component: any,
  props: any,
  secondArg: mixed,
  children: any,
  renderLanes: Lanes,
): void {
  if (
    !enableResumingInterruptedRenders ||
    attempt === null ||
    didRenderWithSideEffect ||
    getIsHydrating()
  ) {
    return;
  }
  attempt.components.set(workInProgress, {
    Component,
    props,
    secondArg,
    renderLanes,
    currentHooks: current !== null ? current.memoizedState : null,
    children,
    memoizedState: workInProgress.memoizedState,
    updateQueue: workInProgress.updateQueue,
    lanes: workInProgress.lanes,
    dependencies: workInProgress.dependencies,
    // The rest are about where the fiber is in the tree.
    flags:
      workInProgress.flags & ~(Placement | PlacementDEV | DidPropagateContext),
    selfBaseDuration: 0,
    debugHookTypes: __DEV__ ? (workInProgress._debugHookTypes ?? null) : null,
  });
}
