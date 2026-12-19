/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactContext} from 'shared/ReactTypes';
import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {FunctionComponentUpdateQueue} from './ReactFiberHooks';
import type {FiberVersions} from './ReactFiberVersions';
import type {Lane, Lanes} from './ReactFiberLane';

import {enableResumingInterruptedRenders} from 'shared/ReactFeatureFlags';

import is from 'shared/objectIs';
import shallowEqual from 'shared/shallowEqual';

import {HostTransitionContext} from './ReactFiberConfig';
import {getLiveFiber} from './ReactFiberVersions';
import {
  canRenderPartialChildren,
  enablePermanentTree,
  hasPartialChildren,
} from './ReactFiberPermanentTree';
import {isInRevealedTree} from './ReactFiberHiddenContext';
import {hasChangedProvider} from './ReactFiberNewContext';
import {
  DidCapture,
  DidPropagateContext,
  Incomplete,
  NoFlags,
  PerformedWork,
  Placement,
  PlacementDEV,
  ScheduleRetry,
  ShouldCapture,
  StoreConsistency,
} from './ReactFiberFlags';
import {
  NoLane,
  NoLanes,
  includesBlockingLane,
  includesSomeLane,
  isGestureRender,
  isSubsetOfLanes,
} from './ReactFiberLane';
import {
  ActivityComponent,
  ClassComponent,
  ContextConsumer,
  ContextProvider,
  ForwardRef,
  Fragment,
  FunctionComponent,
  HostComponent,
  HostPortal,
  HostRoot,
  HostSingleton,
  MemoComponent,
  Mode,
  OffscreenComponent,
  Profiler,
  SimpleMemoComponent,
  SuspenseComponent,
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
  deferredLane: Lane,
  // The number of the last change when the tree was first paused.
  startedAt: number,
  // Nodes that rendered again after that, and the last change at that time.
  renderedAt: Map<Fiber, number>,
  // Nodes that began but didn't complete, and nodes that have to begin, either
  // because they didn't, or because they suspended.
  incomplete: Set<Fiber>,
  notStarted: Set<Fiber>,
  // What unwinding removed from nodes that didn't complete.
  deletions: Map<Fiber, Array<Fiber>>,
  // Suspense boundaries that switched to their fallback, as they were before.
  boundaries: Map<Fiber, SuspenseBoundaryCheckpoint>,
  // Boundaries that weren't hydrated. What was decided about them, like whether
  // to give up on hydrating, has to be decided again.
  dehydrated: Set<Fiber>,
  // Contexts that another tree changed since, and whether external stores were
  // read. Those can have changed without a change to the nodes that read them.
  changedContexts: Set<ReactContext<any>>,
  didReadStore: boolean,
  // Whether something threw an error. That has to be tried again from the start.
  didError: boolean,
};

type SuspenseBoundaryCheckpoint = {
  boundary: {[string]: any},
  primaryChild: Fiber,
  primaryChildFields: {[string]: any},
};

let lastChange: number = 0;
let lastRenderId: number = 0;

// The render in progress.
export let currentRenderId: number = 0;
let currentRoot: FiberRoot | null = null;
let resumedRender: PausedRender | null = null;
// What we know about the render in progress in case it doesn't commit. The same
// as resumedRender if there is one.
let attempt: PausedRender | null = null;
// The nodes of a resumed tree that are kept, but that we haven't come to yet.
const keptFibers: Set<Fiber> = new Set();
// What's below nodes that had to begin again, by the current fiber. If it's
// rendered with the same props, it can be kept.
const childrenToReuse: Map<Fiber, Fiber> = new Map();

// Whether the children of a node can continue without the node beginning again.
// pushResumedWork has to push the same as beginWork did.
function canContinueInside(fiber: Fiber): boolean {
  switch (fiber.tag) {
    case HostRoot:
    case HostComponent:
    case HostSingleton:
    case HostPortal:
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent:
    case MemoComponent:
    case ClassComponent:
    case ContextProvider:
    case ContextConsumer:
    case Fragment:
    case Mode:
    case Profiler:
      return true;
    case ActivityComponent:
      // Not dehydrated.
      return fiber.memoizedState === null;
    case SuspenseComponent:
    case OffscreenComponent: {
      // Showing its primary children, and did so before.
      const current = fiber.alternate;
      return (
        fiber.memoizedState === null &&
        (current === null || current.memoizedState === null)
      );
    }
    default:
      return false;
  }
}

function getAttempt(): PausedRender {
  if (attempt === null) {
    attempt = {
      id: currentRenderId,
      root: null as any,
      lanes: NoLanes,
      entangledLanes: NoLanes,
      skippedLanes: NoLanes,
      deferredLane: NoLane,
      startedAt: lastChange,
      renderedAt: new Map(),
      incomplete: new Set(),
      notStarted: new Set(),
      deletions: new Map(),
      boundaries: new Map(),
      dehydrated: new Set(),
      changedContexts: new Set(),
      didReadStore: false,
      didError: false,
    };
  }
  return attempt;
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
  if (enablePermanentTree) {
    workInProgress.renderId = currentRenderId;
  }
  if (enableResumingInterruptedRenders) {
    // It's about to be overwritten.
    if (childrenToReuse.size !== 0) {
      childrenToReuse.delete(current);
    }
    if (keptFibers.size !== 0) {
      keptFibers.delete(workInProgress);
    }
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
    // If a memo component accepts different props, only what's below it changes.
    (finished.memoizedProps !== previous.memoizedProps &&
      finished.tag !== MemoComponent) ||
    finished.memoizedState !== previous.memoizedState ||
    finished.updateQueue !== previous.updateQueue ||
    finished.ref !== previous.ref ||
    finished.type !== previous.type
  );
}

// Called when a tree is about to commit.
export function commitVersions(root: FiberRoot, finishedWork: Fiber): void {
  const pausedRenders = root.pausedRenders;
  if (!enableResumingInterruptedRenders || pausedRenders === null) {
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
    // Paused trees may have to find it, for example to delete it.
    versions.live = finished;
    if (didChange(previous, finished)) {
      versions.lastChange = change;
      if (finished.tag === HostRoot) {
        // Everything in the paused trees may depend on this. Continue, so that
        // nodes with more than two fibers find the live ones.
        root.pausedRenders = null;
      } else if (
        finished.tag === ContextProvider &&
        !is(finished.memoizedProps.value, previous.memoizedProps.value)
      ) {
        for (let i = 0; i < pausedRenders.length; i++) {
          pausedRenders[i].changedContexts.add(finished.type);
        }
      } else if (isTransitionAwareForm(finished)) {
        for (let i = 0; i < pausedRenders.length; i++) {
          pausedRenders[i].changedContexts.add(HostTransitionContext);
        }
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

// These provide what useFormStatus reads.
function isTransitionAwareForm(fiber: Fiber): boolean {
  return fiber.tag === HostComponent && fiber.memoizedState !== null;
}

// Called when a node throws. It has to begin again to find out whether it still
// does.
export function markThrew(workInProgress: Fiber, didSuspend: boolean): void {
  if (enableResumingInterruptedRenders) {
    const currentAttempt = getAttempt();
    currentAttempt.notStarted.add(workInProgress);
    if (!didSuspend) {
      currentAttempt.didError = true;
    }
  }
}

// Called for each node that is unwound without having captured something.
export function markUnwound(
  workInProgress: Fiber,
  didSkipSiblings: boolean,
): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  const {incomplete, notStarted, deletions} = getAttempt();
  if (didSkipSiblings) {
    markNotStarted(notStarted, workInProgress.sibling);
  }
  const parent = workInProgress.return;
  if (parent !== null) {
    incomplete.add(parent);
    if (parent.deletions !== null && !deletions.has(parent)) {
      deletions.set(parent, parent.deletions);
    }
  }
}

function markNotStarted(
  notStarted: Set<Fiber>,
  firstSibling: Fiber | null,
): void {
  let sibling = firstSibling;
  while (sibling !== null) {
    // If it was kept from an earlier attempt, it's in the same state as then.
    if (!keptFibers.has(sibling)) {
      notStarted.add(sibling);
    }
    sibling = sibling.sibling;
  }
}

function copyFields(fiber: Fiber): {[string]: any} {
  const fields: {[string]: any} = {};
  for (const key in fiber) {
    if (key !== 'alternate' && key !== 'versions') {
      fields[key] = (fiber as any)[key];
    }
  }
  return fields;
}

function restoreFields(fiber: Fiber, fields: {[string]: any}): void {
  for (const key in fields) {
    (fiber as any)[key] = fields[key];
  }
  // From the point where something inside of it had suspended.
  fiber.flags &= ~(DidCapture | ShouldCapture | ScheduleRetry | Incomplete);
}

// Called when a boundary has captured something, before it begins again.
export function markCaptured(boundary: Fiber): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  const {boundaries, notStarted} = getAttempt();
  const primaryChild = boundary.child;
  if (
    boundary.tag === SuspenseComponent &&
    primaryChild !== null &&
    canContinueInside(boundary)
  ) {
    boundaries.set(boundary, {
      boundary: copyFields(boundary),
      primaryChild,
      primaryChildFields: copyFields(primaryChild),
    });
  } else {
    notStarted.add(boundary);
  }
}

// Called before another render starts, if the last one didn't commit. `next` is
// the node that it would have worked on next, or null if it got to the end.
export function pauseRender(
  root: FiberRoot,
  rootWorkInProgress: Fiber,
  next: Fiber | null,
  lanes: Lanes,
  entangledLanes: Lanes,
  skippedLanes: Lanes,
  deferredLane: Lane,
): void {
  if (
    !enableResumingInterruptedRenders ||
    lanes === NoLanes ||
    includesBlockingLane(entangledLanes) ||
    isGestureRender(lanes)
  ) {
    return;
  }
  const paused = getAttempt();
  if (paused.didError) {
    return;
  }
  paused.root = rootWorkInProgress;
  paused.lanes = lanes;
  paused.entangledLanes = entangledLanes;
  paused.skippedLanes = skippedLanes;
  paused.deferredLane = deferredLane;

  const {incomplete, notStarted, deletions, boundaries} = paused;
  if (next !== null) {
    if (!keptFibers.has(next)) {
      notStarted.add(next);
    }
    markNotStarted(notStarted, next.sibling);
    let parent = next.return;
    while (parent !== null) {
      incomplete.add(parent);
      markNotStarted(notStarted, parent.sibling);
      parent = parent.return;
    }
  }
  // Go back to before the fallbacks were shown.
  boundaries.forEach(({boundary, primaryChild, primaryChildFields}, fiber) => {
    restoreFields(fiber, boundary);
    // These were set so that it would begin again and show the fallback.
    fiber.lanes = NoLanes;
    fiber.updateQueue = null;
    restoreFields(primaryChild, primaryChildFields);
    let node: Fiber | null = fiber;
    while (node !== null) {
      incomplete.add(node);
      node = node.return;
    }
  });
  boundaries.clear();
  paused.dehydrated.forEach(boundary => {
    notStarted.add(boundary);
    let parent = boundary.return;
    while (parent !== null) {
      incomplete.add(parent);
      parent = parent.return;
    }
  });
  paused.dehydrated.clear();
  deletions.forEach((deletionsOfFiber, fiber) => {
    fiber.deletions = deletionsOfFiber;
  });
  deletions.clear();
  incomplete.add(rootWorkInProgress);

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
  if (enableResumingInterruptedRenders || enablePermanentTree) {
    currentRenderId = ++lastRenderId;
  }
  if (!enableResumingInterruptedRenders) {
    return null;
  }
  currentRoot = root;
  resumedRender = null;
  attempt = null;
  keptFibers.clear();
  childrenToReuse.clear();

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
    attempt = resumedRender;
    currentRenderId = resumedRender.id;
    keptFibers.add(resumedRender.root);
    connectToCurrent(resumedRender.root);
    markOutdatedReads(resumedRender);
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
    attempt = null;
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

// Called when a boundary that isn't hydrated yet begins.
export function markDehydratedBoundary(workInProgress: Fiber): void {
  if (enableResumingInterruptedRenders) {
    getAttempt().dehydrated.add(workInProgress);
  }
}

// Called when a component reads from an external store.
export function markDidReadStore(): void {
  if (enableResumingInterruptedRenders) {
    getAttempt().didReadStore = true;
  }
}

// Marks the components that read something that has a different value now.
function markOutdatedReads(paused: PausedRender): void {
  const {changedContexts, didReadStore} = paused;
  if (changedContexts.size > 0 || didReadStore) {
    markOutdatedReadsInTree(paused.root, changedContexts, false);
    changedContexts.clear();
  }
}

// If the contexts changed in the tree itself, what it shares with the current
// tree is outdated too.
function markOutdatedReadsInTree(
  tree: Fiber,
  changedContexts: Set<ReactContext<any>>,
  includeShared: boolean,
): void {
  const nodes = [tree];
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    if (
      readsChangedContext(node, changedContexts) ||
      ((node.flags & StoreConsistency) !== NoFlags && readsChangedStore(node))
    ) {
      markChanged(node);
    }
    let child = node.child;
    if (includeShared || (child !== null && child.renderId === node.renderId)) {
      while (child !== null) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

function readsChangedContext(
  fiber: Fiber,
  changedContexts: Set<ReactContext<any>>,
): boolean {
  let dependency =
    fiber.dependencies !== null ? fiber.dependencies.firstContext : null;
  while (dependency !== null) {
    if (changedContexts.has(dependency.context as any)) {
      return true;
    }
    dependency = dependency.next;
  }
  return false;
}

function readsChangedStore(fiber: Fiber): boolean {
  switch (fiber.tag) {
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent: {
      const updateQueue: FunctionComponentUpdateQueue | null =
        fiber.updateQueue as any;
      const checks = updateQueue !== null ? updateQueue.stores : null;
      if (checks !== null) {
        for (let i = 0; i < checks.length; i++) {
          const {getSnapshot, value} = checks[i];
          try {
            if (!is(getSnapshot(), value)) {
              return true;
            }
          } catch (error) {
            // Render it again, so that the component throws.
            return true;
          }
        }
      }
    }
  }
  return false;
}

// Called before a kept node begins again.
function collectChildrenToReuse(workInProgress: Fiber): void {
  if (resumedRender === null) {
    return;
  }
  let child = workInProgress.child;
  if (child === null || child.renderId !== workInProgress.renderId) {
    return;
  }
  if (isTransitionAwareForm(workInProgress)) {
    // The transition may have a different state now.
    markOutdatedReadsInTree(
      workInProgress,
      new Set([HostTransitionContext]),
      true,
    );
  }
  const {notStarted, renderedAt, startedAt} = resumedRender;
  const lastRendered = renderedAt.get(workInProgress) || startedAt;
  while (child !== null) {
    if (child.alternate !== null && !notStarted.has(child)) {
      connectToCurrent(child);
      childrenToReuse.set(child.alternate as any, child);
      // The node is about to get a newer number, which isn't true for these.
      if (!renderedAt.has(child)) {
        renderedAt.set(child, lastRendered);
      }
    }
    child = child.sibling;
  }
}

function rendersTheSame(current: Fiber, child: Fiber, nextProps: any): boolean {
  if (current.ref !== child.ref) {
    return false;
  }
  const prevProps: any = child.memoizedProps;
  if (prevProps === nextProps) {
    return true;
  }
  if (child.tag === SimpleMemoComponent) {
    return shallowEqual(prevProps, nextProps);
  }
  if (child.tag === MemoComponent) {
    const compare = child.type.compare;
    return (compare !== null ? compare : shallowEqual)(prevProps, nextProps);
  }
  return false;
}

// Returns the fiber of a child that was kept, if it would render the same with
// these props.
export function reuseChild(current: Fiber, nextProps: any): Fiber | null {
  if (!enableResumingInterruptedRenders || childrenToReuse.size === 0) {
    return null;
  }
  const child = childrenToReuse.get(current);
  if (child === undefined) {
    return null;
  }
  if (!rendersTheSame(current, child, nextProps)) {
    childrenToReuse.delete(current);
    if (
      child.tag === ContextProvider &&
      !is(child.memoizedProps.value, nextProps.value)
    ) {
      // What's below it read the value from before.
      markOutdatedReadsInTree(child, new Set([child.type]), true);
    }
    // What's below it may still be.
    collectChildrenToReuse(child);
    return null;
  }
  child.pendingProps = child.memoizedProps;
  // It may have moved since.
  child.index = current.index;
  child.flags &= ~(Placement | PlacementDEV);
  keptFibers.add(child);
  return child;
}

// Makes a fiber of a paused tree the alternate of the current one, which may be
// a different one than when it was cloned.
function connectToCurrent(workInProgress: Fiber): void {
  const base = workInProgress.alternate;
  if (base === null) {
    return;
  }
  const versions = base.versions;
  const current =
    versions !== null && versions.live !== null ? versions.live : base;
  workInProgress.versions = versions;
  workInProgress.alternate = current;
  current.alternate = workInProgress;
}

// Whether a new host node was created already, with everything that's in it. If
// something below changed, that has to be created again.
function hasUnmountedInstance(fiber: Fiber): boolean {
  return (
    (fiber.tag === HostComponent || fiber.tag === HostSingleton) &&
    fiber.alternate === null &&
    fiber.stateNode !== null
  );
}

// The children to delete may have been committed again since. Then there's a
// different current fiber for them.
function getCurrentDeletions(
  parent: Fiber,
  deletions: Array<Fiber>,
): Array<Fiber> {
  const current = parent.alternate;
  if (current === null) {
    return deletions;
  }
  const nodes: Set<mixed> = new Set();
  for (let i = 0; i < deletions.length; i++) {
    const deletion = deletions[i];
    nodes.add(deletion);
    if (deletion.versions !== null) {
      nodes.add(deletion.versions);
    }
  }
  const currentDeletions = [];
  let child = current.child;
  while (child !== null) {
    if (
      nodes.has(child) ||
      (child.versions !== null && nodes.has(child.versions))
    ) {
      currentDeletions.push(child);
    }
    child = child.sibling;
  }
  return currentDeletions;
}

// Whether addChildrenWithWork can find the children that the tree doesn't have
// yet, because they had no work when it was paused.
function canAddChildrenWithWork(
  workInProgress: Fiber,
  renderLanes: Lanes,
): boolean {
  const current = workInProgress.alternate;
  return (
    enablePermanentTree &&
    current !== null &&
    canRenderPartialChildren(current, renderLanes) &&
    !isInRevealedTree() &&
    !hasChangedProvider()
  );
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
  connectToCurrent(workInProgress);
  if (childrenToReuse.size !== 0 && workInProgress.alternate !== null) {
    childrenToReuse.delete(workInProgress.alternate);
  }
  const versions = workInProgress.versions;
  const isIncomplete = incomplete.delete(workInProgress);
  const isNotStarted = notStarted.delete(workInProgress);
  const lastRendered = renderedAt.get(workInProgress);
  const since = lastRendered !== undefined ? lastRendered : startedAt;

  if (isNotStarted || (versions !== null && versions.lastChange > since)) {
    if (!isNotStarted) {
      collectChildrenToReuse(workInProgress);
    }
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
  // Whether it shares its children with what was current then.
  const isShared = child !== null && child.renderId !== workInProgress.renderId;
  if (
    !canContinueInside(workInProgress) ||
    hasUnmountedInstance(workInProgress) ||
    ((isShared || hasPartialChildren(workInProgress)) &&
      !canAddChildrenWithWork(workInProgress, resumedRender.entangledLanes))
  ) {
    renderedAt.set(workInProgress, lastChange);
    return RenderFromCurrent;
  }
  if (isShared) {
    child = null;
  }

  workInProgress.flags &= ~(
    // The lanes that this marked in the current tree may be gone.
    (DidPropagateContext | Incomplete | ShouldCapture)
  );
  if (workInProgress.deletions !== null) {
    workInProgress.deletions = getCurrentDeletions(
      workInProgress,
      workInProgress.deletions,
    );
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
