/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ViewTransitionProps} from 'shared/ReactTypes';
import type {Instance, InstanceMeasurement, Props} from './ReactFiberConfig';
import type {Fiber} from './ReactInternalTypes';
import type {ViewTransitionState} from './ReactFiberViewTransitionComponent';

import {
  HostComponent,
  HostPortal,
  OffscreenComponent,
  ViewTransitionComponent,
} from './ReactWorkTags';
import {
  NoFlags,
  Update,
  ViewTransitionStatic,
  ViewTransitionStaticParent,
  AffectedParentLayout,
  ViewTransitionNamedStatic,
} from './ReactFiberFlags';
import {
  supportsMutation,
  isViewTransitionEnabledInPersistenceMode,
  applyViewTransitionName,
  restoreViewTransitionName,
  measureInstance,
  measureClonedInstance,
  hasInstanceChanged,
  hasInstanceAffectedParent,
  wasInstanceInViewport,
} from './ReactFiberConfig';
import {
  scheduleViewTransitionEvent,
  scheduleGestureTransitionEvent,
} from './ReactFiberWorkLoop';
import {
  getViewTransitionName,
  getViewTransitionClassName,
  isInertViewTransition,
} from './ReactFiberViewTransitionComponent';
import {trackAnimatingTask} from './ReactProfilerTimer';
import {
  enableComponentPerformanceTrack,
  enableProfilerTimer,
  enableViewTransitionParentEnterExit,
} from 'shared/ReactFeatureFlags';

export let shouldStartViewTransition: boolean = false;

export function resetShouldStartViewTransition(): void {
  shouldStartViewTransition = false;
}

// This tracks named ViewTransition components found in the accumulateSuspenseyCommit
// phase that might need to find deleted pairs in the beforeMutation phase.
export let appearingViewTransitions: Map<string, ViewTransitionState> | null =
  null;

export function resetAppearingViewTransitions(): void {
  appearingViewTransitions = null;
}

export function trackAppearingViewTransition(
  name: string,
  state: ViewTransitionState,
): void {
  if (appearingViewTransitions === null) {
    appearingViewTransitions = new Map();
  }
  appearingViewTransitions.set(name, state);
}

export function trackEnterViewTransitions(placement: Fiber): void {
  if (
    placement.tag === ViewTransitionComponent ||
    (placement.subtreeFlags & ViewTransitionStatic) !== NoFlags
  ) {
    // If an inserted or appearing Fiber is a ViewTransition component or has one as
    // an immediate child, then that will trigger as an "Enter" in future passes.
    // We don't do anything else for that case in the "before mutation" phase but we
    // still have to mark it as needing to call startViewTransition if nothing else
    // updates.
    shouldStartViewTransition = true;
  }
}

// We can't cancel view transition children until we know that their parent also
// don't need to transition.
export let viewTransitionCancelableChildren: null | Array<
  Instance | string | Props,
> = null; // tupled array where each entry is [instance: Instance, oldName: string, props: Props]

export function pushViewTransitionCancelableScope(): null | Array<
  Instance | string | Props,
> {
  const prevChildren = viewTransitionCancelableChildren;
  viewTransitionCancelableChildren = null;
  return prevChildren;
}

export function popViewTransitionCancelableScope(
  prevChildren: null | Array<Instance | string | Props>,
): void {
  viewTransitionCancelableChildren = prevChildren;
}

let viewTransitionHostInstanceIdx = 0;

function applyViewTransitionToHostInstances(
  fiber: Fiber,
  name: string,
  className: ?string,
  collectMeasurements: null | Array<InstanceMeasurement>,
  stopAtNestedViewTransitions: boolean,
): boolean {
  viewTransitionHostInstanceIdx = 0;
  const inViewport = applyViewTransitionToHostInstancesRecursive(
    fiber.child,
    name,
    className,
    collectMeasurements,
    stopAtNestedViewTransitions,
  );
  if (enableProfilerTimer && enableComponentPerformanceTrack && inViewport) {
    if (fiber._debugTask != null) {
      trackAnimatingTask(fiber._debugTask);
    }
  }
  return inViewport;
}

function applyViewTransitionToHostInstancesRecursive(
  child: null | Fiber,
  name: string,
  className: ?string,
  collectMeasurements: null | Array<InstanceMeasurement>,
  stopAtNestedViewTransitions: boolean,
): boolean {
  if (!supportsMutation) {
    if (isViewTransitionEnabledInPersistenceMode()) {
      while (child !== null) {
        if (child.tag === HostComponent) {
          const instance: Instance = child.stateNode;
          // TODO: calculate whether component is in viewport
          shouldStartViewTransition = true;
          applyViewTransitionName(
            instance,
            viewTransitionHostInstanceIdx === 0
              ? name
              : name + '_' + viewTransitionHostInstanceIdx,
            className,
          );
          viewTransitionHostInstanceIdx++;
        } else if (
          child.tag === OffscreenComponent &&
          child.memoizedState !== null
        ) {
          // Skip any hidden subtrees. They were or are effectively not there.
        } else if (child.tag === HostPortal && stopAtNestedViewTransitions) {
          // A portal's instances aren't necessarily inside this boundary, so
          // they're not ours to update. Mutations inside a portal animate the
          // root instead.
        } else if (
          child.tag === ViewTransitionComponent &&
          stopAtNestedViewTransitions &&
          !isInertViewTransition(child.memoizedProps)
        ) {
          // Skip any nested view transitions for updates since in that case the
          // inner most one is the one that handles the update. A nested one that
          // can't apply any name of its own doesn't handle anything, so its
          // content is still ours to name.
        } else {
          applyViewTransitionToHostInstancesRecursive(
            child.child,
            name,
            className,
            collectMeasurements,
            stopAtNestedViewTransitions,
          );
        }
        child = child.sibling;
      }
      return true;
    } else {
      return false;
    }
  }
  let inViewport = false;
  while (child !== null) {
    if (child.tag === HostComponent) {
      const instance: Instance = child.stateNode;
      if (collectMeasurements !== null) {
        const measurement = measureInstance(instance);
        collectMeasurements.push(measurement);
        if (wasInstanceInViewport(measurement)) {
          inViewport = true;
        }
      } else if (!inViewport) {
        if (wasInstanceInViewport(measureInstance(instance))) {
          inViewport = true;
        }
      }
      shouldStartViewTransition = true;
      applyViewTransitionName(
        instance,
        viewTransitionHostInstanceIdx === 0
          ? name
          : // If we have multiple Host Instances below, we add a suffix to the name to give
            // each one a unique name.
            name + '_' + viewTransitionHostInstanceIdx,
        className,
      );
      viewTransitionHostInstanceIdx++;
    } else if (
      child.tag === OffscreenComponent &&
      child.memoizedState !== null
    ) {
      // Skip any hidden subtrees. They were or are effectively not there.
    } else if (child.tag === HostPortal && stopAtNestedViewTransitions) {
      // A portal's instances aren't necessarily inside this boundary, so
      // they're not ours to update. Mutations inside a portal animate the
      // root instead.
    } else if (
      child.tag === ViewTransitionComponent &&
      stopAtNestedViewTransitions &&
      !isInertViewTransition(child.memoizedProps)
    ) {
      // Skip any nested view transitions for updates since in that case the
      // inner most one is the one that handles the update. A nested one that
      // can't apply any name of its own doesn't handle anything, so its
      // content is still ours to name.
    } else {
      if (
        applyViewTransitionToHostInstancesRecursive(
          child.child,
          name,
          className,
          collectMeasurements,
          stopAtNestedViewTransitions,
        )
      ) {
        inViewport = true;
      }
    }
    child = child.sibling;
  }
  return inViewport;
}

function restoreViewTransitionOnHostInstances(
  child: null | Fiber,
  stopAtNestedViewTransitions: boolean,
): void {
  if (!supportsMutation) {
    return;
  }
  while (child !== null) {
    if (child.tag === HostComponent) {
      const instance: Instance = child.stateNode;
      restoreViewTransitionName(instance, child.memoizedProps);
    } else if (
      child.tag === OffscreenComponent &&
      child.memoizedState !== null
    ) {
      // Skip any hidden subtrees. They were or are effectively not there.
    } else if (
      child.tag === ViewTransitionComponent &&
      stopAtNestedViewTransitions
    ) {
      // Skip any nested view transitions for updates since in that case the
      // inner most one is the one that handles the update.
    } else {
      restoreViewTransitionOnHostInstances(
        child.child,
        stopAtNestedViewTransitions,
      );
    }
    child = child.sibling;
  }
}

function commitAppearingPairViewTransitions(placement: Fiber): void {
  if ((placement.subtreeFlags & ViewTransitionNamedStatic) === NoFlags) {
    // This has no named view transitions in its subtree.
    return;
  }
  let child = placement.child;
  while (child !== null) {
    if (child.tag === OffscreenComponent && child.memoizedState !== null) {
      // This tree was already hidden so we skip it.
    } else {
      commitAppearingPairViewTransitions(child);
      if (
        child.tag === ViewTransitionComponent &&
        (child.flags & ViewTransitionNamedStatic) !== NoFlags
      ) {
        const instance: ViewTransitionState = child.stateNode;
        if (instance.paired) {
          const props: ViewTransitionProps = child.memoizedProps;
          if (props.name == null || props.name === 'auto') {
            throw new Error(
              'Found a pair with an auto name. This is a bug in React.',
            );
          }
          const name = props.name;
          const className: ?string = getViewTransitionClassName(
            props.default,
            props.share,
          );
          if (className !== 'none') {
            // We found a new appearing view transition with the same name as this deletion.
            // We'll transition between them.
            const inViewport = applyViewTransitionToHostInstances(
              child,
              name,
              className,
              null,
              false,
            );
            if (!inViewport) {
              // This boundary is exiting within the viewport but is going to leave the viewport.
              // Instead, we treat this as an exit of the previous entry by reverting the new name.
              // Ideally we could undo the old transition but it's now too late. It's also on its
              // on snapshot. We have know was for it to paint onto the original group.
              // TODO: This will lead to things unexpectedly having exit animations that normally
              // wouldn't happen. Consider if we should just let this fly off the screen instead.
              restoreViewTransitionOnHostInstances(child.child, false);
            }
          }
        }
      }
    }
    child = child.sibling;
  }
}

export function commitParentEnterViewTransitions(
  parent: Fiber,
  gesture: boolean,
): void {
  let child = parent.child;
  while (child !== null) {
    if (child.tag === OffscreenComponent && child.memoizedState !== null) {
      // Skip hidden subtrees.
    } else if (child.tag === ViewTransitionComponent) {
      const props: ViewTransitionProps = child.memoizedProps;
      const hasParentClass = props.parentEnter !== undefined;
      const hasParentHandler = gesture
        ? props.onGestureParentEnter != null
        : props.onParentEnter != null;
      if (hasParentClass || hasParentHandler) {
        let relay = true;
        if (hasParentClass) {
          const state: ViewTransitionState = child.stateNode;
          const name = getViewTransitionName(props, state);
          const className: ?string = getViewTransitionClassName(
            props.default,
            props.parentEnter,
          );
          if (className === 'none') {
            relay = false;
          } else {
            applyViewTransitionToHostInstances(
              child,
              name,
              className,
              null,
              false,
            );
            if (hasParentHandler) {
              if (gesture) {
                scheduleGestureTransitionEvent(
                  child,
                  props.onGestureParentEnter,
                );
              } else {
                scheduleViewTransitionEvent(child, props.onParentEnter);
              }
            }
          }
        } else {
          if (gesture) {
            scheduleGestureTransitionEvent(child, props.onGestureParentEnter);
          } else {
            scheduleViewTransitionEvent(child, props.onParentEnter);
          }
        }
        if (relay) {
          commitParentEnterViewTransitions(child, gesture);
        }
      }
    } else if ((child.subtreeFlags & ViewTransitionStaticParent) !== NoFlags) {
      commitParentEnterViewTransitions(child, gesture);
    }
    child = child.sibling;
  }
}

export function commitParentExitViewTransitions(
  parent: Fiber,
  gesture: boolean,
): void {
  let child = parent.child;
  while (child !== null) {
    if (child.tag === OffscreenComponent && child.memoizedState !== null) {
      // Skip hidden subtrees.
    } else if (child.tag === ViewTransitionComponent) {
      const props: ViewTransitionProps = child.memoizedProps;
      const hasParentClass = props.parentExit !== undefined;
      const hasParentHandler = gesture
        ? props.onGestureParentExit != null
        : props.onParentExit != null;
      if (hasParentClass || hasParentHandler) {
        let relay = true;
        if (hasParentClass) {
          const state: ViewTransitionState = child.stateNode;
          const name = getViewTransitionName(props, state);
          const className: ?string = getViewTransitionClassName(
            props.default,
            props.parentExit,
          );
          if (className === 'none') {
            relay = false;
          } else {
            applyViewTransitionToHostInstances(
              child,
              name,
              className,
              null,
              false,
            );
            if (hasParentHandler) {
              if (gesture) {
                scheduleGestureTransitionEvent(
                  child,
                  props.onGestureParentExit,
                );
              } else {
                scheduleViewTransitionEvent(child, props.onParentExit);
              }
            }
          }
        } else {
          if (gesture) {
            scheduleGestureTransitionEvent(child, props.onGestureParentExit);
          } else {
            scheduleViewTransitionEvent(child, props.onParentExit);
          }
        }
        if (relay) {
          commitParentExitViewTransitions(child, gesture);
        }
      }
    } else if ((child.subtreeFlags & ViewTransitionStaticParent) !== NoFlags) {
      commitParentExitViewTransitions(child, gesture);
    }
    child = child.sibling;
  }
}

function restoreParentEnterOrExitViewTransitions(parent: Fiber): void {
  let child = parent.child;
  while (child !== null) {
    if (child.tag === OffscreenComponent && child.memoizedState !== null) {
      // Skip hidden subtrees.
    } else if (child.tag === ViewTransitionComponent) {
      const props: ViewTransitionProps = child.memoizedProps;
      const hasParentClass =
        props.parentEnter !== undefined || props.parentExit !== undefined;
      const hasParentHandler =
        props.onParentEnter != null ||
        props.onParentExit != null ||
        props.onGestureParentEnter != null ||
        props.onGestureParentExit != null;
      if (hasParentClass) {
        restoreViewTransitionOnHostInstances(child.child, false);
      }
      if (hasParentClass || hasParentHandler) {
        restoreParentEnterOrExitViewTransitions(child);
      }
    } else if ((child.subtreeFlags & ViewTransitionStaticParent) !== NoFlags) {
      restoreParentEnterOrExitViewTransitions(child);
    }
    child = child.sibling;
  }
}

export function commitEnterViewTransitions(
  placement: Fiber,
  gesture: boolean,
): void {
  if (
    placement.tag === ViewTransitionComponent &&
    // A boundary that can't apply any name is passed through like a fragment
    // so that a boundary below it can still enter.
    !isInertViewTransition(placement.memoizedProps)
  ) {
    const state: ViewTransitionState = placement.stateNode;
    const props: ViewTransitionProps = placement.memoizedProps;
    const name = getViewTransitionName(props, state);
    const className: ?string = getViewTransitionClassName(
      props.default,
      state.paired ? props.share : props.enter,
    );
    if (className !== 'none') {
      const inViewport = applyViewTransitionToHostInstances(
        placement,
        name,
        className,
        null,
        false,
      );
      if (!inViewport) {
        // TODO: If this was part of a pair we will still run the onShare callback.
        // Revert the transition names. This boundary is not in the viewport
        // so we won't bother animating it.
        restoreViewTransitionOnHostInstances(placement.child, false);
        // TODO: Should we still visit the children in case a named one was in the viewport?
      } else {
        commitAppearingPairViewTransitions(placement);

        if (!state.paired) {
          if (gesture) {
            scheduleGestureTransitionEvent(placement, props.onGestureEnter);
          } else {
            scheduleViewTransitionEvent(placement, props.onEnter);
          }
          if (enableViewTransitionParentEnterExit) {
            commitParentEnterViewTransitions(placement, gesture);
          }
        }
      }
    } else {
      commitAppearingPairViewTransitions(placement);
    }
  } else if ((placement.subtreeFlags & ViewTransitionStatic) !== NoFlags) {
    let child = placement.child;
    while (child !== null) {
      commitEnterViewTransitions(child, gesture);
      child = child.sibling;
    }
  } else {
    commitAppearingPairViewTransitions(placement);
  }
}

function commitDeletedPairViewTransitions(deletion: Fiber): void {
  if (
    appearingViewTransitions === null ||
    appearingViewTransitions.size === 0
  ) {
    // We've found all.
    return;
  }
  const pairs = appearingViewTransitions;
  if ((deletion.subtreeFlags & ViewTransitionNamedStatic) === NoFlags) {
    // This has no named view transitions in its subtree.
    return;
  }
  let child = deletion.child;
  while (child !== null) {
    if (child.tag === OffscreenComponent && child.memoizedState !== null) {
      // This tree was already hidden so we skip it.
    } else {
      if (
        child.tag === ViewTransitionComponent &&
        (child.flags & ViewTransitionNamedStatic) !== NoFlags
      ) {
        const props: ViewTransitionProps = child.memoizedProps;
        const name = props.name;
        if (name != null && name !== 'auto') {
          const pair = pairs.get(name);
          if (pair !== undefined) {
            const className: ?string = getViewTransitionClassName(
              props.default,
              props.share,
            );
            if (className !== 'none') {
              // We found a new appearing view transition with the same name as this deletion.
              const inViewport = applyViewTransitionToHostInstances(
                child,
                name,
                className,
                null,
                false,
              );
              if (!inViewport) {
                // This boundary is not in the viewport so we won't treat it as a matched pair.
                // Revert the transition names. This avoids it flying onto the screen which can
                // be disruptive and doesn't really preserve any continuity anyway.
                restoreViewTransitionOnHostInstances(child.child, false);
              } else {
                // We'll transition between them.
                const oldInstance: ViewTransitionState = child.stateNode;
                const newInstance: ViewTransitionState = pair;
                newInstance.paired = oldInstance;
                oldInstance.paired = newInstance;
                // Note: If the other side ends up outside the viewport, we'll still run this.
                // Therefore it's possible for onShare to be called with only an old snapshot.
                scheduleViewTransitionEvent(child, props.onShare);
              }
            }
            // Delete the entry so that we know when we've found all of them
            // and can stop searching (size reaches zero).
            pairs.delete(name);
            if (pairs.size === 0) {
              break;
            }
          }
        }
      }
      commitDeletedPairViewTransitions(child);
    }
    child = child.sibling;
  }
}

export function commitExitViewTransitions(deletion: Fiber): void {
  if (
    deletion.tag === ViewTransitionComponent &&
    // A boundary that can't apply any name is passed through like a fragment
    // so that a boundary below it can still exit.
    !isInertViewTransition(deletion.memoizedProps)
  ) {
    const props: ViewTransitionProps = deletion.memoizedProps;
    const name = getViewTransitionName(props, deletion.stateNode);
    const pair =
      appearingViewTransitions !== null
        ? appearingViewTransitions.get(name)
        : undefined;
    const className: ?string = getViewTransitionClassName(
      props.default,
      pair !== undefined ? props.share : props.exit,
    );
    if (className !== 'none') {
      const inViewport = applyViewTransitionToHostInstances(
        deletion,
        name,
        className,
        null,
        false,
      );
      if (!inViewport) {
        // Revert the transition names. This boundary is not in the viewport
        // so we won't bother animating it.
        restoreViewTransitionOnHostInstances(deletion.child, false);
        // TODO: Should we still visit the children in case a named one was in the viewport?
      } else if (pair !== undefined) {
        // We found a new appearing view transition with the same name as this deletion.
        // We'll transition between them instead of running the normal exit.
        const oldInstance: ViewTransitionState = deletion.stateNode;
        const newInstance: ViewTransitionState = pair;
        newInstance.paired = oldInstance;
        oldInstance.paired = newInstance;
        // Delete the entry so that we know when we've found all of them
        // and can stop searching (size reaches zero).
        // $FlowFixMe[incompatible-use]: Refined by the pair.
        appearingViewTransitions.delete(name);
        // Note: If the other side ends up outside the viewport, we'll still run this.
        // Therefore it's possible for onShare to be called with only an old snapshot.
        scheduleViewTransitionEvent(deletion, props.onShare);
      } else {
        scheduleViewTransitionEvent(deletion, props.onExit);
        if (enableViewTransitionParentEnterExit) {
          commitParentExitViewTransitions(deletion, false);
        }
      }
    }
    if (appearingViewTransitions !== null) {
      // Look for more pairs deeper in the tree.
      commitDeletedPairViewTransitions(deletion);
    }
  } else if ((deletion.subtreeFlags & ViewTransitionStatic) !== NoFlags) {
    let child = deletion.child;
    while (child !== null) {
      commitExitViewTransitions(child);
      child = child.sibling;
    }
  } else {
    if (appearingViewTransitions !== null) {
      commitDeletedPairViewTransitions(deletion);
    }
  }
}

export function commitBeforeUpdateViewTransition(
  current: Fiber,
  finishedWork: Fiber,
): void {
  // The way we deal with multiple HostInstances as children of a View Transition in an
  // update can get tricky. The important bit is that if you swap out n HostInstances
  // from n HostInstances then they match up in order. Similarly, if you don't swap
  // any HostInstances each instance just transitions as is.
  //
  // We call this function twice. First we apply the view transition names on the
  // "current" tree in the snapshot phase. Then in the mutation phase we apply view
  // transition names to the "finishedWork" tree.
  //
  // This means that if there were insertions or deletions before an updated Instance
  // that same Instance might get different names in the "old" and the "new" state.
  // For example if you swap two HostInstances inside a ViewTransition they don't
  // animate to swap position but rather cross-fade into the other instance. This might
  // be unexpected but it is in line with the semantics that the ViewTransition is its
  // own layer that cross-fades its content when it updates. If you want to reorder then
  // each child needs its own ViewTransition.
  const oldProps: ViewTransitionProps = current.memoizedProps;
  const oldName = getViewTransitionName(oldProps, current.stateNode);
  const newProps: ViewTransitionProps = finishedWork.memoizedProps;
  // This className applies only if there are fewer child DOM nodes than
  // before or if this update should've been cancelled but we ended up with
  // a parent animating so we need to animate the child too.
  // For example, if update="foo" layout="none" and it turns out this was
  // a layout only change, then the "foo" class will be applied even though
  // it was not actually an update. Which is a bug.
  const className: ?string = getViewTransitionClassName(
    newProps.default,
    newProps.update,
  );
  if (className === 'none') {
    // If update is "none" then we don't have to apply a name. Since we won't animate this boundary.
    return;
  }
  applyViewTransitionToHostInstances(
    current,
    oldName,
    className,
    (current.memoizedState = []),
    true,
  );
}

export function commitNestedViewTransitions(changedParent: Fiber): void {
  let child = changedParent.child;
  while (child !== null) {
    if (
      child.tag === ViewTransitionComponent &&
      !isInertViewTransition(child.memoizedProps)
    ) {
      // In this case the outer ViewTransition component wins but if there
      // was an update through this component then the inner one wins.
      const props: ViewTransitionProps = child.memoizedProps;
      const name = getViewTransitionName(props, child.stateNode);
      const className: ?string = getViewTransitionClassName(
        props.default,
        props.update,
      );
      // "Nested" view transitions are in subtrees that didn't update so
      // this is a "current". We normally clear these upon rerendering
      // but we use these flags to track changes from layout in the commit.
      // So we need them to be cleared before we do that.
      // TODO: Use some other temporary state to track this.
      child.flags &= ~(Update | AffectedParentLayout);
      if (className !== 'none') {
        applyViewTransitionToHostInstances(
          child,
          name,
          className,
          (child.memoizedState = []),
          false,
        );
      }
    } else if ((child.subtreeFlags & ViewTransitionStatic) !== NoFlags) {
      commitNestedViewTransitions(child);
    }
    child = child.sibling;
  }
}

function restorePairedViewTransitions(parent: Fiber): void {
  if ((parent.subtreeFlags & ViewTransitionNamedStatic) === NoFlags) {
    // This has no named view transitions in its subtree.
    return;
  }
  let child = parent.child;
  while (child !== null) {
    if (child.tag === OffscreenComponent && child.memoizedState !== null) {
      // This tree was already hidden so we skip it.
    } else {
      if (
        child.tag === ViewTransitionComponent &&
        (child.flags & ViewTransitionNamedStatic) !== NoFlags
      ) {
        const instance: ViewTransitionState = child.stateNode;
        if (instance.paired !== null) {
          instance.paired = null;
          restoreViewTransitionOnHostInstances(child.child, false);
        }
      }
      restorePairedViewTransitions(child);
    }
    child = child.sibling;
  }
}

export function restoreEnterOrExitViewTransitions(fiber: Fiber): void {
  if (fiber.tag === ViewTransitionComponent) {
    const instance: ViewTransitionState = fiber.stateNode;
    instance.paired = null;
    restoreViewTransitionOnHostInstances(fiber.child, false);
    if (enableViewTransitionParentEnterExit) {
      restoreParentEnterOrExitViewTransitions(fiber);
    }
    restorePairedViewTransitions(fiber);
  } else if ((fiber.subtreeFlags & ViewTransitionStatic) !== NoFlags) {
    let child = fiber.child;
    while (child !== null) {
      restoreEnterOrExitViewTransitions(child);
      child = child.sibling;
    }
  } else {
    restorePairedViewTransitions(fiber);
  }
}

export function restoreUpdateViewTransition(
  current: Fiber,
  finishedWork: Fiber,
): void {
  // The update walks named through any nested boundary that can't apply a
  // name of its own. Whether a boundary could is decided from the pending
  // transition types, which are gone by now, so we restore through every
  // nested boundary instead. Restoring a name twice is harmless.
  restoreViewTransitionOnHostInstances(current.child, false);
  restoreViewTransitionOnHostInstances(finishedWork.child, false);
}

export function restoreUpdateViewTransitionForGesture(
  current: Fiber,
  finishedWork: Fiber,
): void {
  // For gestures we don't need to reset "finishedWork" because those would
  // have all been clones that got deleted.
  // The measurement named through any nested boundary that can't apply a name
  // of its own, so we restore through every nested boundary. Restoring a name
  // twice is harmless.
  restoreViewTransitionOnHostInstances(current.child, false);
}

export function restoreNestedViewTransitions(changedParent: Fiber): void {
  let child = changedParent.child;
  while (child !== null) {
    if (child.tag === ViewTransitionComponent) {
      restoreViewTransitionOnHostInstances(child.child, false);
    } else if ((child.subtreeFlags & ViewTransitionStatic) !== NoFlags) {
      restoreNestedViewTransitions(child);
    }
    child = child.sibling;
  }
}

export function measureViewTransitionHostInstances(
  parentViewTransition: Fiber,
  child: null | Fiber,
  newName: string,
  oldName: string,
  className: ?string,
  previousMeasurements: null | Array<InstanceMeasurement>,
  stopAtNestedViewTransitions: boolean,
): boolean {
  viewTransitionHostInstanceIdx = 0;
  return measureViewTransitionHostInstancesRecursive(
    parentViewTransition,
    child,
    newName,
    oldName,
    className,
    previousMeasurements,
    stopAtNestedViewTransitions,
  );
}

function measureViewTransitionHostInstancesRecursive(
  parentViewTransition: Fiber,
  child: null | Fiber,
  newName: string,
  oldName: string,
  className: ?string,
  previousMeasurements: null | Array<InstanceMeasurement>,
  stopAtNestedViewTransitions: boolean,
): boolean {
  if (!supportsMutation) {
    if (isViewTransitionEnabledInPersistenceMode()) {
      while (child !== null) {
        if (child.tag === HostComponent) {
          const instance: Instance = child.stateNode;
          if (
            previousMeasurements == null ||
            viewTransitionHostInstanceIdx >= previousMeasurements.length
          ) {
            // If there was an insertion of extra nodes, we have to assume they affected the parent.
            // It should have already been marked as an Update due to the mutation.
            parentViewTransition.flags |= AffectedParentLayout;
          }
          // TODO: check if instance is out of viewport
          if ((parentViewTransition.flags & Update) !== NoFlags) {
            applyViewTransitionName(
              instance,
              viewTransitionHostInstanceIdx === 0
                ? newName
                : newName + '_' + viewTransitionHostInstanceIdx,
              className,
            );
          }
          // TODO: cancel transition by pushing into viewTransitionCancelableChildren
          viewTransitionHostInstanceIdx++;
        } else if (
          child.tag === OffscreenComponent &&
          child.memoizedState !== null
        ) {
          // Skip any hidden subtrees. They were or are effectively not there.
        } else if (child.tag === HostPortal && stopAtNestedViewTransitions) {
          // A portal's instances aren't necessarily inside this boundary, so
          // they're not ours to update. Mutations inside a portal animate the
          // root instead.
        } else if (
          child.tag === ViewTransitionComponent &&
          stopAtNestedViewTransitions &&
          !isInertViewTransition(child.memoizedProps)
        ) {
          // Skip any nested view transitions for updates since in that case the
          // inner most one is the one that handles the update. A nested one that
          // can't apply any name of its own doesn't handle anything, so its
          // content is still ours to name.
          // If this inner boundary resized we need to bubble that information up.
          parentViewTransition.flags |= child.flags & AffectedParentLayout;
        } else {
          measureViewTransitionHostInstancesRecursive(
            parentViewTransition,
            child.child,
            newName,
            oldName,
            className,
            previousMeasurements,
            stopAtNestedViewTransitions,
          );
        }
        child = child.sibling;
      }
      return true;
    } else {
      return false;
    }
  }
  let inViewport = false;
  while (child !== null) {
    if (child.tag === HostComponent) {
      const instance: Instance = child.stateNode;
      if (
        previousMeasurements !== null &&
        viewTransitionHostInstanceIdx < previousMeasurements.length
      ) {
        // The previous measurement of the Instance in this location within the ViewTransition.
        // Note that this might not be the same exact Instance if the Instances within the
        // ViewTransition changed.
        const previousMeasurement =
          previousMeasurements[viewTransitionHostInstanceIdx];
        const nextMeasurement = measureInstance(instance);
        if (
          wasInstanceInViewport(previousMeasurement) ||
          wasInstanceInViewport(nextMeasurement)
        ) {
          // If either the old or new state was within the viewport we have to animate this.
          // But if it turns out that none of them were we'll be able to skip it.
          inViewport = true;
        }
        if (
          (parentViewTransition.flags & Update) === NoFlags &&
          hasInstanceChanged(previousMeasurement, nextMeasurement)
        ) {
          parentViewTransition.flags |= Update;
        }
        if (hasInstanceAffectedParent(previousMeasurement, nextMeasurement)) {
          // If this instance size within its parent has changed it might have caused the
          // parent to relayout which needs a cross fade.
          parentViewTransition.flags |= AffectedParentLayout;
        }
      } else {
        // If there was an insertion of extra nodes, we have to assume they affected the parent.
        // The insertion is also an update of this boundary. The mutation that inserted them
        // might have been scoped to a nested boundary that we named through, so it wouldn't
        // have marked this boundary.
        parentViewTransition.flags |= Update | AffectedParentLayout;
      }
      // We might update this node so we need to apply its new name for the new state.
      // Whether this boundary updates isn't known until we've visited every instance,
      // since a later one might have changed. If it turns out not to, the name is
      // canceled below. Additionally in the ApplyGesture case we also need to do this
      // because the clone will have the name but this one won't.
      applyViewTransitionName(
        instance,
        viewTransitionHostInstanceIdx === 0
          ? newName
          : // If we have multiple Host Instances below, we add a suffix to the name to give
            // each one a unique name.
            newName + '_' + viewTransitionHostInstanceIdx,
        className,
      );
      if (!inViewport || (parentViewTransition.flags & Update) === NoFlags) {
        // It turns out that we had no other deeper mutations, the child transitions didn't
        // affect the parent layout and this instance hasn't changed size. So we can skip
        // animating it. However, in the current model this only works if the parent also
        // doesn't animate. So we have to queue these and wait until we complete the parent
        // to cancel them.
        if (viewTransitionCancelableChildren === null) {
          viewTransitionCancelableChildren = [];
        }
        viewTransitionCancelableChildren.push(
          instance,
          viewTransitionHostInstanceIdx === 0
            ? oldName
            : // If we have multiple Host Instances below, we add a suffix to the name to give
              // each one a unique name.
              oldName + '_' + viewTransitionHostInstanceIdx,
          child.memoizedProps,
        );
      }
      viewTransitionHostInstanceIdx++;
    } else if (
      child.tag === OffscreenComponent &&
      child.memoizedState !== null
    ) {
      // Skip any hidden subtrees. They were or are effectively not there.
    } else if (child.tag === HostPortal && stopAtNestedViewTransitions) {
      // A portal's instances aren't necessarily inside this boundary, so
      // they're not ours to update. Mutations inside a portal animate the
      // root instead.
    } else if (
      child.tag === ViewTransitionComponent &&
      stopAtNestedViewTransitions &&
      !isInertViewTransition(child.memoizedProps)
    ) {
      // Skip any nested view transitions for updates since in that case the
      // inner most one is the one that handles the update. A nested one that
      // can't apply any name of its own doesn't handle anything, so its
      // content is still ours to name.
      if ((child.flags & AffectedParentLayout) !== NoFlags) {
        // If this inner boundary resized we need to bubble that information up.
        // Its footprint among our instances changed, which is an update of this
        // boundary too. The inner one owned the mutation, and if it sits in a
        // subtree that didn't update, this is the only place its resize reaches us.
        parentViewTransition.flags |= Update | AffectedParentLayout;
      }
    } else {
      if (
        measureViewTransitionHostInstancesRecursive(
          parentViewTransition,
          child.child,
          newName,
          oldName,
          className,
          previousMeasurements,
          stopAtNestedViewTransitions,
        )
      ) {
        inViewport = true;
      }
    }
    child = child.sibling;
  }
  return inViewport;
}

export function measureUpdateViewTransition(
  current: Fiber,
  finishedWork: Fiber,
  gesture: boolean,
): boolean {
  // If this was a gesture then which Fiber was used for the "old" vs "new" state is reversed.
  // We still need to treat "finishedWork" as the Fiber that contains the flags for this commmit.
  const oldFiber = gesture ? finishedWork : current;
  const newFiber = gesture ? current : finishedWork;
  const props: ViewTransitionProps = newFiber.memoizedProps;
  const state: ViewTransitionState = newFiber.stateNode;
  const newName = getViewTransitionName(props, state);
  const oldName = getViewTransitionName(oldFiber.memoizedProps, state);
  // Whether it ends up having been updated or relayout we apply the update class name.
  const className: ?string = getViewTransitionClassName(
    props.default,
    props.update,
  );
  if (className === 'none') {
    // If update is "none" then we don't have to apply a name. Since we won't animate this boundary.
    return false;
  }
  // If nothing changed due to a mutation, or children changing size
  // and the measurements end up unchanged, we should restore it to not animate.
  let previousMeasurements: null | Array<InstanceMeasurement>;
  if (gesture) {
    const clones = state.clones;
    if (clones === null) {
      previousMeasurements = null;
    } else {
      previousMeasurements = clones.map(measureClonedInstance);
    }
  } else {
    previousMeasurements = oldFiber.memoizedState;
    oldFiber.memoizedState = null; // Clear it. We won't need it anymore.
  }
  const inViewport = measureViewTransitionHostInstances(
    finishedWork, // This is always finishedWork since it's used to assign flags.
    newFiber.child, // This either current or finishedWork depending on if was a gesture.
    newName,
    oldName,
    className,
    previousMeasurements,
    true,
  );
  const previousCount =
    previousMeasurements === null ? 0 : previousMeasurements.length;
  if (viewTransitionHostInstanceIdx !== previousCount) {
    // If we found a different number of child DOM nodes we need to assume that
    // the parent layout may have changed as a result. This is not necessarily
    // true if those nodes were absolutely positioned.
    finishedWork.flags |= AffectedParentLayout;
    // $FlowFixMe[constant-condition]
    if (supportsMutation) {
      // A different set of nodes is an update of this boundary too. The mutation
      // that removed them might have been scoped to a nested boundary that we
      // named through, so it wouldn't have marked this boundary.
      finishedWork.flags |= Update;
    }
  }
  return inViewport;
}

export function measureNestedViewTransitions(
  changedParent: Fiber,
  gesture: boolean,
): void {
  let child = changedParent.child;
  while (child !== null) {
    if (
      child.tag === ViewTransitionComponent &&
      !isInertViewTransition(child.memoizedProps)
    ) {
      const props: ViewTransitionProps = child.memoizedProps;
      const className: ?string = getViewTransitionClassName(
        props.default,
        props.update,
      );
      if (className === 'none') {
        // If update is "none" then we don't have to apply a name. Since we won't animate this boundary.
      } else {
        const state: ViewTransitionState = child.stateNode;
        const name = getViewTransitionName(props, state);
        let previousMeasurements: null | Array<InstanceMeasurement>;
        if (gesture) {
          const clones = state.clones;
          if (clones === null) {
            previousMeasurements = null;
          } else {
            previousMeasurements = clones.map(measureClonedInstance);
          }
        } else {
          previousMeasurements = child.memoizedState;
          child.memoizedState = null; // Clear it. We won't need it anymore.
        }
        const inViewport = measureViewTransitionHostInstances(
          child,
          child.child,
          name,
          name, // Since this is unchanged, new and old name is the same.
          className,
          previousMeasurements,
          false,
        );
        if ((child.flags & Update) === NoFlags || !inViewport) {
          // Nothing changed.
        } else {
          if (gesture) {
            scheduleGestureTransitionEvent(child, props.onGestureUpdate);
          } else {
            scheduleViewTransitionEvent(child, props.onUpdate);
          }
        }
      }
    } else if ((child.subtreeFlags & ViewTransitionStatic) !== NoFlags) {
      measureNestedViewTransitions(child, gesture);
    }
    child = child.sibling;
  }
}
