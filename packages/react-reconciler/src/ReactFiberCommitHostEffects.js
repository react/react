/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {
  Instance,
  TextInstance,
  ActivityInstance,
  SuspenseInstance,
  Container,
  ChildSet,
  FragmentInstanceType,
} from './ReactFiberConfig';
import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Flags} from './ReactFiberFlags';
import type {FunctionComponentUpdateQueue} from './ReactFiberHooks';

import {
  MemoComponent,
  ClassComponent,
  HostRoot,
  HostComponent,
  HostHoistable,
  HostSingleton,
  HostText,
  HostPortal,
  DehydratedFragment,
  SuspenseComponent,
} from './ReactWorkTags';
import {
  Callback,
  PerformedWork,
  ContentReset,
  NoFlags,
  Passive,
  PassiveStatic,
  Placement,
  Ref,
  Update,
} from './ReactFiberFlags';
import {
  supportsMutation,
  supportsResources,
  supportsSingletons,
  commitMount,
  commitUpdate,
  resetTextContent,
  commitTextUpdate,
  appendChild,
  appendChildToContainer,
  insertBefore,
  insertInContainerBefore,
  replaceContainerChildren,
  hideDehydratedBoundary,
  hideInstance,
  hideTextInstance,
  unhideDehydratedBoundary,
  unhideInstance,
  unhideTextInstance,
  commitHydratedInstance,
  commitHydratedContainer,
  commitHydratedActivityInstance,
  commitHydratedSuspenseInstance,
  removeChildFromContainer,
  removeChild,
  acquireSingletonInstance,
  releaseSingletonInstance,
  isSingletonScope,
} from './ReactFiberConfig';
import {
  DirectUpdateLength,
  getAddedStaticFlags,
  getChildOf,
  getDirectUpdates,
  hasDirectUpdates,
  needsHostUpdate,
} from './ReactFiberDirectUpdates';
import type {ChildChanges} from './ReactFiberDirectChildren';
import {commitChildChanges, getFlagsOfTree} from './ReactFiberDirectChildren';
import {commitPassiveEffectsOfDirectDeletion} from './ReactFiberCommitWork';
import {
  commitClassLayoutLifecycles,
  commitHookEffectListMount,
  commitHookEffectListUnmount,
  commitHookLayoutEffects,
  commitHookLayoutUnmountEffects,
  commitHookPassiveMountEffects,
  commitHookPassiveUnmountEffects,
  safelyAttachRef,
  safelyDetachRef,
} from './ReactFiberCommitEffects';
import {
  HasEffect as HookHasEffect,
  Insertion as HookInsertion,
  Layout as HookLayout,
  Passive as HookPassive,
} from './ReactHookEffectTags';
import {logComponentEffect} from './ReactFiberPerformanceTrack';
import {
  componentEffectDuration,
  componentEffectEndTime,
  componentEffectErrors,
  componentEffectSpawnedUpdate,
  componentEffectStartTime,
  popComponentEffectDidSpawnUpdate,
  popComponentEffectDuration,
  popComponentEffectErrors,
  popComponentEffectStart,
  pushComponentEffectDidSpawnUpdate,
  pushComponentEffectDuration,
  pushComponentEffectErrors,
  pushComponentEffectStart,
} from './ReactProfilerTimer';
import {NoMode, ProfileMode} from './ReactTypeOfMode';
import {
  enableComponentPerformanceTrack,
  enableProfilerCommitHooks,
  enableProfilerTimer,
} from 'shared/ReactFeatureFlags';
import {commitEarlyRender} from './ReactFiberEarlyRender';
import {discardBehindFallback} from './ReactFiberPausedRender';
import {
  getFirstChildInFinishedTree,
  getPermanentFiber,
  getSiblingInFinishedTree,
} from './ReactFiberPermanentFiber';
import {captureCommitPhaseError} from './ReactFiberWorkLoop';
import {trackHostMutation} from './ReactFiberMutationTracking';

import {runWithFiberInDEV} from './ReactCurrentFiber';
import {
  commitNewChildToFragmentInstances,
  getParentFragmentInstances,
} from './ReactFiberFragmentInstance';

export function commitHostMount(finishedWork: Fiber) {
  const type = finishedWork.type;
  const props = finishedWork.memoizedProps;
  const instance: Instance = finishedWork.stateNode;
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitMount,
        instance,
        type,
        props,
        finishedWork,
      );
    } else {
      commitMount(instance, type, props, finishedWork);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostHydratedInstance(finishedWork: Fiber) {
  const type = finishedWork.type;
  const props = finishedWork.memoizedProps;
  const instance: Instance = finishedWork.stateNode;
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitHydratedInstance,
        instance,
        type,
        props,
        finishedWork,
      );
    } else {
      commitHydratedInstance(instance, type, props, finishedWork);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostUpdate(
  finishedWork: Fiber,
  newProps: any,
  oldProps: any,
): void {
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitUpdate,
        finishedWork.stateNode,
        finishedWork.type,
        oldProps,
        newProps,
        finishedWork,
      );
    } else {
      commitUpdate(
        finishedWork.stateNode,
        finishedWork.type,
        oldProps,
        newProps,
        finishedWork,
      );
    }
    // Mutations are tracked manually from within commitUpdate.
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

function commitDirectUpdate(
  leaf: Fiber,
  nextProps: any,
  work: Fiber | null,
  childChanges: ChildChanges | null,
  nextRef: any,
  isHidden: boolean,
  permanentParent: Fiber | null,
): void {
  const addedFlags =
    work !== null || nextRef !== undefined
      ? getAddedStaticFlags(leaf, work, nextRef)
      : NoFlags;
  if (addedFlags !== NoFlags) {
    leaf.flags |= addedFlags;
    let parent = leaf.return;
    while (parent !== null && parent !== permanentParent) {
      parent.subtreeFlags |= addedFlags;
      parent = parent.return;
    }
  }
  if (childChanges !== null) {
    commitChildChanges(leaf, childChanges, permanentParent);
  }
  if (leaf.tag === HostText) {
    commitHostTextUpdate(leaf, nextProps, leaf.memoizedProps);
  } else if (leaf.tag === HostComponent) {
    if (nextRef !== undefined && !isHidden) {
      safelyDetachRef(leaf, leaf.return);
    }
    if (needsHostUpdate(leaf.type, leaf.memoizedProps, nextProps)) {
      commitHostUpdate(leaf, nextProps, leaf.memoizedProps);
    }
  } else if (work !== null) {
    if (leaf.tag === ClassComponent && nextRef !== undefined && !isHidden) {
      safelyDetachRef(leaf, leaf.return);
    }
    commitEarlyRender(leaf, work, permanentParent);
  } else if (leaf.tag === SuspenseComponent) {
    discardBehindFallback(leaf);
  } else if (leaf.tag === MemoComponent) {
    // React DevTools reads this flag.
    leaf.flags |= PerformedWork;
  }
  if (nextRef !== undefined) {
    leaf.ref = nextRef;
  }
  // There's no other fiber for this commit, and effects can look at the props.
  leaf.pendingProps = nextProps;
  leaf.memoizedProps = nextProps;
  if (
    work !== null &&
    leaf.tag !== ClassComponent &&
    hasEffectsInPhase(work, Update)
  ) {
    commitEffects(leaf, work, commitHookMutationEffects);
  }
}

// The flags are those of the fiber that it rendered with.
function hasEffectsInPhase(work: Fiber, flag: Flags): boolean {
  return (work.flags & flag) !== NoFlags;
}

// Parents and siblings can call these in an effect, so they change before anything else.
export function commitEffectEvents(finishedWork: Fiber): void {
  const updateQueue: FunctionComponentUpdateQueue | null =
    finishedWork.updateQueue as any;
  const eventPayloads = updateQueue !== null ? updateQueue.events : null;
  if (eventPayloads !== null) {
    for (let i = 0; i < eventPayloads.length; i++) {
      const {ref, nextImpl} = eventPayloads[i];
      ref.impl = nextImpl;
    }
  }
}

// Called before the children of the finished work commit.
export function commitDirectEffectEvents(finishedWork: Fiber): void {
  if (
    (finishedWork.flags & Callback) === NoFlags ||
    !hasDirectUpdates(finishedWork)
  ) {
    return;
  }
  const updates = getDirectUpdates(finishedWork);
  for (let i = 0; i < updates.length; i += DirectUpdateLength) {
    const work: Fiber | null = updates[i + 2];
    if (
      work !== null &&
      work.tag !== ClassComponent &&
      hasEffectsInPhase(work, Update)
    ) {
      commitEffectEvents(work);
    }
  }
}

// The same as what the commit phases do for a component with a fiber.
export function commitHookMutationEffects(finishedWork: Fiber): void {
  commitHookEffectListUnmount(
    HookInsertion | HookHasEffect,
    finishedWork,
    finishedWork.return,
  );
  // TODO: Use a commitHookInsertionUnmountEffects wrapper to record timings.
  commitHookEffectListMount(HookInsertion | HookHasEffect, finishedWork);
  commitHookLayoutUnmountEffects(
    finishedWork,
    finishedWork.return,
    HookLayout | HookHasEffect,
  );
}

function commitLayoutEffects(leaf: Fiber, previous: Fiber | null): void {
  if (leaf.tag === ClassComponent) {
    commitClassLayoutLifecycles(leaf, previous);
  } else {
    commitHookLayoutEffects(leaf, HookLayout | HookHasEffect);
  }
}

function commitPassiveUnmountEffects(leaf: Fiber): void {
  commitHookPassiveUnmountEffects(
    leaf,
    leaf.return,
    HookPassive | HookHasEffect,
  );
}

function commitPassiveMountEffects(leaf: Fiber): void {
  commitHookPassiveMountEffects(leaf, HookPassive | HookHasEffect);
}

function commitEffects(
  leaf: Fiber,
  // It has the previous props and state once this commits. It's null for a mount.
  previous: Fiber | null,
  commit: (leaf: Fiber, previous: Fiber | null) => void,
): void {
  if (
    !enableProfilerTimer ||
    !enableProfilerCommitHooks ||
    (leaf.mode & ProfileMode) === NoMode
  ) {
    commit(leaf, previous);
    return;
  }
  const prevEffectStart = pushComponentEffectStart();
  const prevEffectDuration = pushComponentEffectDuration();
  const prevEffectErrors = pushComponentEffectErrors();
  const prevEffectDidSpawnUpdate = pushComponentEffectDidSpawnUpdate();
  commit(leaf, previous);
  if (
    enableComponentPerformanceTrack &&
    componentEffectStartTime >= 0 &&
    componentEffectEndTime >= 0 &&
    (componentEffectSpawnedUpdate || componentEffectDuration > 0.05)
  ) {
    logComponentEffect(
      leaf,
      componentEffectStartTime,
      componentEffectEndTime,
      componentEffectDuration,
      componentEffectErrors,
    );
  }
  popComponentEffectStart(prevEffectStart);
  popComponentEffectDuration(prevEffectDuration);
  popComponentEffectErrors(prevEffectErrors);
  popComponentEffectDidSpawnUpdate(prevEffectDidSpawnUpdate);
}

// Commits those from `start` on that are in children before the given index, and
// returns where to continue.
export function commitDirectUpdates(
  finishedWork: Fiber,
  start: number,
  beforeIndex: number,
  // Then its refs are detached already.
  isHidden: boolean,
): number {
  if (!hasDirectUpdates(finishedWork)) {
    return start;
  }
  const updates = getDirectUpdates(finishedWork);
  const permanentParent = finishedWork.alternate;
  let i = start;
  while (i < updates.length) {
    if (beforeIndex !== Infinity) {
      if (getChildOf(permanentParent, updates[i]).index >= beforeIndex) {
        break;
      }
    }
    const previousProps = updates[i].memoizedProps;
    commitDirectUpdate(
      updates[i],
      updates[i + 1],
      updates[i + 2],
      updates[i + 3],
      updates[i + 4],
      isHidden,
      permanentParent,
    );
    // Its next props are in the fiber now. DevTools compares them with these.
    updates[i + 1] = previousProps;
    i += DirectUpdateLength;
  }
  return i;
}

export function commitHostTextUpdate(
  finishedWork: Fiber,
  newText: string,
  oldText: string,
) {
  const textInstance: TextInstance = finishedWork.stateNode;
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitTextUpdate,
        textInstance,
        oldText,
        newText,
      );
    } else {
      commitTextUpdate(textInstance, oldText, newText);
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostResetTextContent(finishedWork: Fiber) {
  const instance: Instance = finishedWork.stateNode;
  try {
    if (__DEV__) {
      runWithFiberInDEV(finishedWork, resetTextContent, instance);
    } else {
      resetTextContent(instance);
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitShowHideSuspenseBoundary(node: Fiber, isHidden: boolean) {
  try {
    const instance = node.stateNode;
    if (isHidden) {
      if (__DEV__) {
        runWithFiberInDEV(node, hideDehydratedBoundary, instance);
      } else {
        hideDehydratedBoundary(instance);
      }
    } else {
      if (__DEV__) {
        runWithFiberInDEV(node, unhideDehydratedBoundary, node.stateNode);
      } else {
        unhideDehydratedBoundary(node.stateNode);
      }
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(node, node.return, error);
  }
}

export function commitShowHideHostInstance(node: Fiber, isHidden: boolean) {
  try {
    const instance = node.stateNode;
    if (isHidden) {
      if (__DEV__) {
        runWithFiberInDEV(node, hideInstance, instance);
      } else {
        hideInstance(instance);
      }
    } else {
      if (__DEV__) {
        runWithFiberInDEV(
          node,
          unhideInstance,
          node.stateNode,
          node.memoizedProps,
        );
      } else {
        unhideInstance(node.stateNode, node.memoizedProps);
      }
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(node, node.return, error);
  }
}

export function commitShowHideHostTextInstance(node: Fiber, isHidden: boolean) {
  try {
    const instance = node.stateNode;
    if (isHidden) {
      if (__DEV__) {
        runWithFiberInDEV(node, hideTextInstance, instance);
      } else {
        hideTextInstance(instance);
      }
    } else {
      if (__DEV__) {
        runWithFiberInDEV(
          node,
          unhideTextInstance,
          instance,
          node.memoizedProps,
        );
      } else {
        unhideTextInstance(instance, node.memoizedProps);
      }
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(node, node.return, error);
  }
}

function isHostParent(fiber: Fiber): boolean {
  return (
    fiber.tag === HostComponent ||
    fiber.tag === HostRoot ||
    (supportsResources ? fiber.tag === HostHoistable : false) ||
    (supportsSingletons
      ? fiber.tag === HostSingleton && isSingletonScope(fiber.type)
      : false) ||
    fiber.tag === HostPortal
  );
}

function getHostSibling(fiber: Fiber): ?Instance {
  // We're going to search forward into the tree until we find a sibling host
  // node. If multiple insertions are done in a row, we have to search past them.
  // getInsertionPoint makes sure that this only happens once for all of them.
  let node: Fiber = fiber;
  let parent: Fiber | null = fiber.return;
  // The parents between a node and the one that has the sibling.
  const parents: Array<Fiber | null> = [];
  siblings: while (true) {
    let sibling = null;
    while (sibling === null) {
      if (parent === null) {
        return null;
      }
      sibling = getSiblingInFinishedTree(node, parent);
      if (sibling === null) {
        if (isHostParent(parent)) {
          return null;
        }
        node = parent;
        parent = parents.length > 0 ? (parents.pop() as any) : node.return;
      }
    }
    node = sibling;
    while (
      node.tag !== HostComponent &&
      node.tag !== HostText &&
      node.tag !== DehydratedFragment
    ) {
      if (
        (supportsSingletons &&
          node.tag === HostSingleton &&
          isSingletonScope(node.type)) ||
        node.flags & Placement ||
        node.tag === HostPortal
      ) {
        continue siblings;
      }
      const child = getFirstChildInFinishedTree(node);
      if (child === null) {
        continue siblings;
      }
      parents.push(parent);
      parent = node;
      node = child;
    }
    if (!(node.flags & Placement)) {
      return node.stateNode;
    }
  }
}

// If several children in a row are inserted, all of them go before the same node.
// Each one would have to look past the rest of them to find it. So this has the
// next child to insert, followed by that node. There's one for each level, because
// what's in a child is inserted before the child itself.
const nextInsertions: Array<any> = [];

function getInsertionPoint(finishedWork: Fiber): ?Instance {
  let before;
  if (nextInsertions[nextInsertions.length - 2] === finishedWork) {
    before = nextInsertions.pop();
    nextInsertions.pop();
  } else {
    before = getHostSibling(finishedWork);
  }
  const sibling = finishedWork.sibling;
  if (sibling !== null && (sibling.flags & Placement) !== NoFlags) {
    nextInsertions.push(sibling, before);
  }
  return before;
}

// Called when everything is inserted. Some may be left if an effect threw.
export function resetInsertionPoints(): void {
  nextInsertions.length = 0;
}

function insertOrAppendPlacementNodeIntoContainer(
  node: Fiber,
  before: ?Instance,
  parent: Container,
  parentFragmentInstances: null | Array<FragmentInstanceType>,
): void {
  const {tag} = node;
  const isHost = tag === HostComponent || tag === HostText;
  if (isHost) {
    const stateNode = node.stateNode;
    if (before) {
      insertInContainerBefore(parent, stateNode, before);
    } else {
      appendChildToContainer(parent, stateNode);
    }
    commitNewChildToFragmentInstances(node, parentFragmentInstances);
    trackHostMutation();
    return;
  } else if (tag === HostPortal) {
    // If the insertion itself is a portal, then we don't want to traverse
    // down its children. Instead, we'll get insertions from each child in
    // the portal directly.
    return;
  }

  if (supportsSingletons ? tag === HostSingleton : false) {
    // The singleton is the fragment child. Its own children are not
    // attributed to the fragment instances above it.
    commitNewChildToFragmentInstances(node, parentFragmentInstances);
    parentFragmentInstances = null;
    if (isSingletonScope(node.type)) {
      // This singleton is the parent of deeper nodes and needs to become
      // the parent for child insertions and appends
      parent = node.stateNode;
      before = null;
    }
  }

  let child = getFirstChildInFinishedTree(node);
  while (child !== null) {
    insertOrAppendPlacementNodeIntoContainer(
      child,
      before,
      parent,
      parentFragmentInstances,
    );
    child = getSiblingInFinishedTree(child, node);
  }
}

// Calls back for everything that was added, with children before their parents.
function forEachMounted(
  fiber: Fiber,
  flags: Flags,
  callback: (fiber: Fiber) => void,
): void {
  if ((fiber.subtreeFlags & flags) !== NoFlags) {
    let child = fiber.child;
    while (child !== null) {
      forEachMounted(child, flags, callback);
      child = child.sibling;
    }
  }
  if ((fiber.flags & flags) !== NoFlags) {
    callback(fiber);
  }
}

export function commitMutationEffectsOfMount(added: Fiber): void {
  forEachMounted(added, Update, fiber => {
    if (fiber.tag !== ClassComponent) {
      commitEffects(fiber, null, commitHookMutationEffects);
    }
  });
}

function commitLayoutEffectsOfMount(fiber: Fiber): void {
  if ((fiber.flags & Update) !== NoFlags) {
    commitEffects(fiber, null, commitLayoutEffects);
  }
  if ((fiber.flags & Ref) !== NoFlags) {
    safelyAttachRef(fiber, fiber.return);
  }
}

function commitPassiveEffectsOfMount(fiber: Fiber): void {
  commitEffects(fiber, null, commitPassiveMountEffects);
}

function commitLayoutEffectsOfChanges(changes: ChildChanges): void {
  for (let i = 1; i < changes.length; i += 2) {
    const added = changes[i];
    if (added !== null) {
      forEachMounted(added, Update | Ref, commitLayoutEffectsOfMount);
    }
  }
}

function commitPassiveEffectsOfChanges(
  changes: ChildChanges,
  parent: Fiber,
  isUnmount: boolean,
): void {
  for (let i = isUnmount ? 0 : 1; i < changes.length; i += 2) {
    const fiber = changes[i];
    if (fiber === null) {
      continue;
    }
    if (!isUnmount) {
      forEachMounted(fiber, Passive, commitPassiveEffectsOfMount);
    } else if ((getFlagsOfTree(fiber) & PassiveStatic) !== NoFlags) {
      commitPassiveEffectsOfDirectDeletion(fiber, parent);
    }
  }
}

// Attaches the refs and runs the layout effects of everything in the list that comes
// before a child.
export function commitDirectLayoutEffects(
  finishedWork: Fiber,
  start: number,
  beforeIndex: number,
): number {
  const updates = getDirectUpdates(finishedWork);
  const permanentParent = finishedWork.alternate;
  let i = start;
  for (; i < updates.length; i += DirectUpdateLength) {
    const leaf: Fiber = updates[i];
    if (
      beforeIndex !== Infinity &&
      getChildOf(permanentParent, leaf).index >= beforeIndex
    ) {
      break;
    }
    if (updates[i + 3] !== null) {
      commitLayoutEffectsOfChanges(updates[i + 3]);
    }
    const work: Fiber | null = updates[i + 2];
    if (work !== null && hasEffectsInPhase(work, Update)) {
      commitEffects(leaf, work, commitLayoutEffects);
    }
    if (
      updates[i + 4] !== undefined &&
      (leaf.tag === HostComponent || leaf.tag === ClassComponent)
    ) {
      safelyAttachRef(leaf, leaf.return);
    }
  }
  return i;
}

export function commitDirectPassiveEffects(
  finishedWork: Fiber,
  start: number,
  beforeIndex: number,
  isUnmount: boolean,
): number {
  const updates = getDirectUpdates(finishedWork);
  const permanentParent = finishedWork.alternate;
  let i = start;
  for (; i < updates.length; i += DirectUpdateLength) {
    const leaf: Fiber = updates[i];
    if (
      beforeIndex !== Infinity &&
      getChildOf(permanentParent, leaf).index >= beforeIndex
    ) {
      break;
    }
    if (updates[i + 3] !== null) {
      commitPassiveEffectsOfChanges(updates[i + 3], leaf, isUnmount);
    }
    const work: Fiber | null = updates[i + 2];
    if (work !== null && hasEffectsInPhase(work, Passive)) {
      commitEffects(
        leaf,
        work,
        isUnmount ? commitPassiveUnmountEffects : commitPassiveMountEffects,
      );
    }
  }
  return i;
}

// Inserts a new child of an element that has no fiber in this commit.
export function insertDirectly(
  fiber: Fiber,
  parent: Fiber,
  hostParent: Fiber,
): void {
  try {
    insertOrAppendPlacementNode(
      fiber,
      getHostSibling(fiber),
      hostParent.stateNode,
      null,
    );
  } catch (error) {
    captureCommitPhaseError(fiber, parent, error);
  }
}

function insertOrAppendPlacementNode(
  node: Fiber,
  before: ?Instance,
  parent: Instance,
  parentFragmentInstances: null | Array<FragmentInstanceType>,
): void {
  const {tag} = node;
  const isHost = tag === HostComponent || tag === HostText;
  if (isHost) {
    const stateNode = node.stateNode;
    if (before) {
      insertBefore(parent, stateNode, before);
    } else {
      appendChild(parent, stateNode);
    }
    commitNewChildToFragmentInstances(node, parentFragmentInstances);
    trackHostMutation();
    return;
  } else if (tag === HostPortal) {
    // If the insertion itself is a portal, then we don't want to traverse
    // down its children. Instead, we'll get insertions from each child in
    // the portal directly.
    return;
  }

  if (supportsSingletons ? tag === HostSingleton : false) {
    // The singleton is the fragment child. Its own children are not
    // attributed to the fragment instances above it.
    commitNewChildToFragmentInstances(node, parentFragmentInstances);
    parentFragmentInstances = null;
    if (isSingletonScope(node.type)) {
      // This singleton is the parent of deeper nodes and needs to become
      // the parent for child insertions and appends
      parent = node.stateNode;
    }
  }

  let child = getFirstChildInFinishedTree(node);
  while (child !== null) {
    insertOrAppendPlacementNode(child, before, parent, parentFragmentInstances);
    child = getSiblingInFinishedTree(child, node);
  }
}

function commitPlacement(finishedWork: Fiber): void {
  // Recursively insert all host nodes into the parent.
  let hostParentFiber;
  let parentFiber = finishedWork.return;
  while (parentFiber !== null) {
    if (isHostParent(parentFiber)) {
      hostParentFiber = parentFiber;
      break;
    }
    parentFiber = parentFiber.return;
  }
  // Fragment ancestry is collected separately so portals remain placement
  // parents while fragment bookkeeping still walks past them to ancestors.
  const parentFragmentInstances = getParentFragmentInstances(finishedWork);

  if (!supportsMutation) {
    commitImmutablePlacementNodeToFragmentInstances(
      finishedWork,
      parentFragmentInstances,
    );
    return;
  }

  if (hostParentFiber == null) {
    throw new Error(
      'Expected to find a host parent. This error is likely caused by a bug ' +
        'in React. Please file an issue.',
    );
  }

  switch (hostParentFiber.tag) {
    case HostSingleton: {
      if (supportsSingletons) {
        const parent: Instance = hostParentFiber.stateNode;
        const before = getInsertionPoint(finishedWork);
        // We only have the top Fiber that was inserted but we need to recurse down its
        // children to find all the terminal nodes.
        insertOrAppendPlacementNode(
          finishedWork,
          before,
          parent,
          parentFragmentInstances,
        );
        break;
      }
      // Fall through
    }
    case HostComponent: {
      const parent: Instance = hostParentFiber.stateNode;
      if (hostParentFiber.flags & ContentReset) {
        // Reset the text content of the parent before doing any insertions
        resetTextContent(parent);
        // Clear ContentReset from the effect tag
        hostParentFiber.flags &= ~ContentReset;
      }

      const before = getInsertionPoint(finishedWork);
      // We only have the top Fiber that was inserted but we need to recurse down its
      // children to find all the terminal nodes.
      insertOrAppendPlacementNode(
        finishedWork,
        before,
        parent,
        parentFragmentInstances,
      );
      break;
    }
    case HostRoot:
    case HostPortal: {
      const parent: Container = hostParentFiber.stateNode.containerInfo;
      const before = getInsertionPoint(finishedWork);
      insertOrAppendPlacementNodeIntoContainer(
        finishedWork,
        before,
        parent,
        parentFragmentInstances,
      );
      break;
    }
    default:
      throw new Error(
        'Invalid host parent fiber. This error is likely caused by a bug ' +
          'in React. Please file an issue.',
      );
  }
}

function commitImmutablePlacementNodeToFragmentInstances(
  finishedWork: Fiber,
  parentFragmentInstances: null | Array<FragmentInstanceType>,
): void {
  const isHost =
    finishedWork.tag === HostComponent ||
    (supportsSingletons ? finishedWork.tag === HostSingleton : false);
  if (isHost) {
    // A singleton is the fragment child itself, so its own children are
    // not attributed to the fragment instances above it.
    commitNewChildToFragmentInstances(finishedWork, parentFragmentInstances);
    return;
  } else if (finishedWork.tag === HostPortal) {
    // If the insertion itself is a portal, then we don't want to traverse
    // down its children. Instead, we'll get insertions from each child in
    // the portal directly.
    return;
  }

  const child = finishedWork.child;
  if (child !== null) {
    commitImmutablePlacementNodeToFragmentInstances(
      child,
      parentFragmentInstances,
    );
    let sibling = child.sibling;
    while (sibling !== null) {
      commitImmutablePlacementNodeToFragmentInstances(
        sibling,
        parentFragmentInstances,
      );
      sibling = sibling.sibling;
    }
  }
}

export function commitHostPlacement(finishedWork: Fiber) {
  try {
    if (__DEV__) {
      runWithFiberInDEV(finishedWork, commitPlacement, finishedWork);
    } else {
      commitPlacement(finishedWork);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostRemoveChildFromContainer(
  deletedFiber: Fiber,
  nearestMountedAncestor: Fiber,
  parentContainer: Container,
  hostInstance: Instance | TextInstance,
) {
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        deletedFiber,
        removeChildFromContainer,
        parentContainer,
        hostInstance,
      );
    } else {
      removeChildFromContainer(parentContainer, hostInstance);
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(deletedFiber, nearestMountedAncestor, error);
  }
}

export function commitHostRemoveChild(
  deletedFiber: Fiber,
  nearestMountedAncestor: Fiber,
  parentInstance: Instance,
  hostInstance: Instance | TextInstance,
) {
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        deletedFiber,
        removeChild,
        parentInstance,
        hostInstance,
      );
    } else {
      removeChild(parentInstance, hostInstance);
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(deletedFiber, nearestMountedAncestor, error);
  }
}

export function commitHostRootContainerChildren(
  root: FiberRoot,
  finishedWork: Fiber,
) {
  const containerInfo = root.containerInfo;
  const pendingChildren = root.pendingChildren;
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        replaceContainerChildren,
        containerInfo,
        pendingChildren,
      );
    } else {
      replaceContainerChildren(containerInfo, pendingChildren);
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostPortalContainerChildren(
  portal: {
    containerInfo: Container,
    pendingChildren: ChildSet,
    ...
  },
  finishedWork: Fiber,
  pendingChildren: ChildSet,
) {
  const containerInfo = portal.containerInfo;
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        replaceContainerChildren,
        containerInfo,
        pendingChildren,
      );
    } else {
      replaceContainerChildren(containerInfo, pendingChildren);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostHydratedContainer(
  root: FiberRoot,
  finishedWork: Fiber,
) {
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitHydratedContainer,
        root.containerInfo,
      );
    } else {
      commitHydratedContainer(root.containerInfo);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostHydratedActivity(
  activityInstance: ActivityInstance,
  finishedWork: Fiber,
) {
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitHydratedActivityInstance,
        activityInstance,
      );
    } else {
      commitHydratedActivityInstance(activityInstance);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostHydratedSuspense(
  suspenseInstance: SuspenseInstance,
  finishedWork: Fiber,
) {
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitHydratedSuspenseInstance,
        suspenseInstance,
      );
    } else {
      commitHydratedSuspenseInstance(suspenseInstance);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostSingletonAcquisition(finishedWork: Fiber) {
  const singleton = finishedWork.stateNode;
  const props = finishedWork.memoizedProps;
  // The DOM node keeps this.
  const permanent = getPermanentFiber(finishedWork);

  try {
    // This was a new mount, acquire the DOM instance and set initial properties
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        acquireSingletonInstance,
        finishedWork.type,
        props,
        singleton,
        permanent,
      );
    } else {
      acquireSingletonInstance(finishedWork.type, props, singleton, permanent);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostSingletonRelease(releasingWork: Fiber) {
  if (__DEV__) {
    runWithFiberInDEV(
      releasingWork,
      releaseSingletonInstance,
      releasingWork.stateNode,
      releasingWork.type,
      releasingWork.memoizedProps,
    );
  } else {
    releaseSingletonInstance(
      releasingWork.stateNode,
      releasingWork.type,
      releasingWork.memoizedProps,
    );
  }
}
