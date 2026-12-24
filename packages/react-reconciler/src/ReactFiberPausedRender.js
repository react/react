/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactContext, Thenable} from 'shared/ReactTypes';
import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {FunctionComponentUpdateQueue} from './ReactFiberHooks';
import type {Lane, Lanes} from './ReactFiberLane';
import type {RetryQueue} from './ReactFiberSuspenseComponent';
import type {OutdatedChildren} from './ReactFiberDirectUpdates';

import {
  disableLegacyContext,
  enablePermanentTree,
  enableProfilerTimer,
  enableViewTransition,
  enableResumingInterruptedRenders,
} from 'shared/ReactFeatureFlags';

import is from 'shared/objectIs';
import shallowEqual from 'shared/shallowEqual';

import {
  isPrimaryRenderer,
  canMoveInitialChildren,
  HostTransitionContext,
} from './ReactFiberConfig';
import {
  hasContextChanged as hasLegacyContextChanged,
  isContextProvider as isLegacyContextProvider,
} from './ReactFiberLegacyContext';
import {canRenderPartialChildren} from './ReactFiberPermanentTree';
import {
  PermanentFiberId,
  getFirstChildInFinishedTree,
  getPermanentFiber,
  getSiblingInFinishedTree,
  hasPartialChildren,
} from './ReactFiberPermanentFiber';
import {
  forEachDirectUpdate,
  hasDirectUpdates,
  takeOutdatedUpdates,
} from './ReactFiberDirectUpdates';
import {
  ForceSuspenseFallback,
  hasSuspenseListContext,
  suspenseStackCursor,
} from './ReactFiberSuspenseContext';
import {findFirstSuspended} from './ReactFiberSuspenseComponent';
import {getIsHydrating} from './ReactFiberHydrationContext';
import {hasChangedProvider} from './ReactFiberNewContext';
import {readsChangedStore} from './ReactFiberStoreSnapshot';
import {
  DidCapture,
  DidPropagateContext,
  Forked,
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
  DeferredLane,
  NoLane,
  NoLanes,
  includesDeferredWork,
  includesOnlyViewTransitionEligibleLanes,
  includesUpdate,
  includesSomeLane,
  isDeferredRender,
  isSubsetOfLanes,
  removeLanes,
} from './ReactFiberLane';
import {HasViewTransitionMode, NoMode} from './ReactTypeOfMode';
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
  SuspenseListComponent,
} from './ReactWorkTags';

// When an update interrupts a render, the unfinished tree is kept, and the
// render continues from it later. There can be any number of paused trees.
//
// Two questions have to be answered for that:
//
// 1. Which fibers can a render write to? A paused tree owns the ones it's made
//    of. A render never uses those of another tree. What's committed is in the
//    permanent fibers, so nothing else points to the ones of a render.
//
// 2. What in a paused tree is still valid? Every change gets a number. The root
//    remembers the last change to each node, and to anything below it. What a
//    paused tree rendered before a change is outdated, and what's above it has
//    to be gone through to get there. Everything else is kept without looking
//    at it.
//
// Both are only tracked while something is paused.

// The numbers of the last change to a node, and to anything below it.
export type NodeChanges = {
  self: number,
  below: number,
};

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
  // Boundaries that have to begin again. Those that weren't hydrated, because
  // what was decided about them, like whether to give up on hydrating, may be
  // different now. And those that suspended, but can't go back to a checkpoint.
  boundariesToRestart: Set<Fiber>,
  // Contexts that another tree changed since, and whether external stores were
  // read. Those can have changed without a change to the nodes that read them.
  changedContexts: Set<ReactContext<any>>,
  didReadStore: boolean,
  // What was mounting in boundaries that show their fallback instead, since the
  // last pause.
  behindFallback: Map<Fiber, Fiber>,
  // What the React Compiler had memoized in components that have to begin again.
  memoCaches: Map<Fiber, Array<Array<any>>>,
  // Whether something threw an error, or something changed that isn't tracked.
  mustStartOver: boolean,
};

type SuspenseBoundaryCheckpoint = {
  boundary: {[string]: any},
  primaryChild: Fiber,
  primaryChildFields: {[string]: any},
};

export let lastChange: number = 0;
let lastRenderId: number = 0;

// The render in progress.
export let currentRenderId: number = 0;
// Without the ones that they're entangled with.
export let currentRootRenderLanes: Lanes = NoLanes;

// Whether there's a ViewTransition anywhere in the root.
export let hasViewTransitions: boolean = false;

// Whether this can commit as a view transition. An element that renders the same can
// still move because of what's around it, and that's animated. So then it counts as an
// update even if it has nothing to do.
export let mayAnimateMoves: boolean = false;
let currentRoot: FiberRoot | null = null;
// useDeferredValue returns something else in a deferred render.
let isCurrentRenderDeferred: boolean = false;
export let resumedRender: PausedRender | null = null;
// What we know about the render in progress in case it doesn't commit. The same
// as resumedRender if there is one.
let attempt: PausedRender | null = null;
// The nodes of a resumed tree that are kept, but that we haven't come to yet.
const keptFibers: Set<Fiber> = new Set();
// What's below nodes that had to begin again, by the current fiber. If it's
// rendered with the same props, it can be kept.
const childrenToReuse: Map<Fiber, Fiber> = new Map();
// The same for those that were mounting. They have no current fiber, so they're
// found by their parent, and their key or index in it.
const mountsToReuse: Map<Fiber, Map<string | number, Fiber>> = new Map();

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

export function getAttempt(): PausedRender {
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
      boundariesToRestart: new Set(),
      changedContexts: new Set(),
      didReadStore: false,
      behindFallback: new Map(),
      memoCaches: new Map(),
      mustStartOver: false,
    };
  }
  return attempt;
}

function getNodeChanges(root: FiberRoot, permanent: Fiber): NodeChanges {
  let changedNodes = root.changedNodes;
  if (changedNodes === null) {
    // Deleted nodes don't have to stay until the paused render continues.
    changedNodes = root.changedNodes = new WeakMap();
  }
  let changes = changedNodes.get(permanent);
  if (changes === undefined) {
    changes = {self: 0, below: 0};
    changedNodes.set(permanent, changes);
  }
  return changes;
}

export function markFiberOwner(current: Fiber, workInProgress: Fiber): void {
  if (enablePermanentTree) {
    current.renderId = PermanentFiberId;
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
  }
}

function markChanged(root: FiberRoot, fiber: Fiber): void {
  const change = ++lastChange;
  const node = getPermanentFiber(fiber);
  getNodeChanges(root, node).self = change;
  let parent = node.return;
  while (parent !== null) {
    const permanentParent = getPermanentFiber(parent);
    getNodeChanges(root, permanentParent).below = change;
    parent = permanentParent.return;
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
    markChanged(root, fiber);
  }
}

// Called when a render works on a class component, or a commit hides it. Both set
// the props and state of its instance, which is shared by all fibers of the node.
export function markClassInstanceUsed(
  fiber: Fiber,
  root: FiberRoot | null = currentRoot,
): void {
  if (
    enableResumingInterruptedRenders &&
    root !== null &&
    root.pausedRenders !== null
  ) {
    markChanged(root, fiber);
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
export function trackChangesOfCommit(
  root: FiberRoot,
  finishedWork: Fiber,
): void {
  const pausedRenders = root.pausedRenders;
  if (!enableResumingInterruptedRenders || pausedRenders === null) {
    return;
  }
  const change = ++lastChange;
  const nodes = [finishedWork];
  while (nodes.length > 0) {
    const finished: Fiber = nodes.pop() as any;
    const permanent = finished.alternate;
    if (permanent === null) {
      // It was mounted, and so was everything below it.
      continue;
    }
    if (didChange(permanent, finished)) {
      if (
        finished.tag === HostRoot ||
        (finished.tag === ClassComponent &&
          isLegacyContextProvider(finished.type))
      ) {
        // Everything in the paused trees may depend on this.
        discardPausedRenders(root);
        return;
      }
      getNodeChanges(root, permanent).self = change;
      if (
        finished.tag === ContextProvider &&
        !is(finished.memoizedProps.value, permanent.memoizedProps.value)
      ) {
        markContextChanged(pausedRenders, finished.type);
      } else if (isTransitionAwareForm(finished)) {
        markContextChanged(pausedRenders, HostTransitionContext);
      }
    }
    if (hasDirectUpdates(finished)) {
      getNodeChanges(root, permanent).below = change;
      forEachDirectUpdate(finished, (leaf, nextProps) => {
        getNodeChanges(root, leaf).self = change;
        if (
          leaf.tag === ContextProvider &&
          !is(leaf.memoizedProps.value, nextProps.value)
        ) {
          markContextChanged(pausedRenders, leaf.type);
        }
      });
    }
    if (finished.child !== permanent.child) {
      getNodeChanges(root, permanent).below = change;
      let child = finished.child;
      while (child !== null) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

function markContextChanged(
  pausedRenders: Array<PausedRender>,
  context: ReactContext<any>,
): void {
  for (let i = 0; i < pausedRenders.length; i++) {
    pausedRenders[i].changedContexts.add(context);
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
      currentAttempt.mustStartOver = true;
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
    const deletedChildren = parent.deletions;
    if (deletedChildren !== null && !deletions.has(parent)) {
      deletions.set(parent, deletedChildren);
    }
  }
}

// To get to a node that has to begin again, its parents are gone through.
function markParentsIncomplete(
  incomplete: Set<Fiber>,
  node: Fiber,
  end: Fiber | null = null,
): void {
  let parent = node.return;
  while (parent !== null && parent !== end) {
    incomplete.add(parent);
    parent = parent.return;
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
    if (key !== 'alternate') {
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

function isDehydrated(boundary: Fiber | null): boolean {
  return (
    boundary !== null &&
    boundary.memoizedState !== null &&
    boundary.memoizedState.dehydrated !== null
  );
}

// Called when a boundary has captured something, before it begins again.
export function markCaptured(boundary: Fiber): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  const {boundaries, boundariesToRestart, behindFallback} = getAttempt();
  const primaryChild = boundary.child;
  if (
    boundary.tag === SuspenseComponent &&
    boundary.memoizedState === null &&
    !isDehydrated(boundary.alternate) &&
    primaryChild !== null &&
    primaryChild.tag === OffscreenComponent &&
    primaryChild.child !== null &&
    primaryChild.child.alternate === null &&
    (primaryChild.alternate === null || primaryChild.alternate.child === null)
  ) {
    behindFallback.set(boundary, primaryChild.child);
  }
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
    boundariesToRestart.add(boundary);
  }
}

// Called before another render starts, if this one won't commit. `next` is the
// node that it would have worked on next, or null if it got to the end.
export function pauseRender(
  root: FiberRoot,
  paused: PausedRender,
  next: Fiber | null,
): void {
  if (!enableResumingInterruptedRenders || paused.mustStartOver) {
    return;
  }
  const {incomplete, notStarted, deletions, boundaries, boundariesToRestart} =
    paused;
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
    // A SuspenseList adds its rows to the others only after they rendered.
    const sibling = fiber.sibling;
    restoreFields(fiber, boundary);
    fiber.sibling = sibling;
    // These were set so that it would begin again and show the fallback.
    fiber.lanes = NoLanes;
    fiber.updateQueue = null;
    restoreFields(primaryChild, primaryChildFields);
    if (primaryChild.alternate !== null) {
      // It got another fiber when the fallback was rendered.
      primaryChild.alternate.alternate = primaryChild;
    }
    incomplete.add(fiber);
    markParentsIncomplete(incomplete, fiber);
  });
  boundaries.clear();
  // If the data arrives before this could commit its fallbacks.
  keepBehindFallbacks(
    paused,
    isDeferredRender(paused.lanes, paused.entangledLanes),
  );
  boundariesToRestart.forEach(boundary => {
    notStarted.add(boundary);
    markParentsIncomplete(incomplete, boundary);
  });
  boundariesToRestart.clear();
  deletions.forEach((deletionsOfFiber, fiber) => {
    fiber.deletions = deletionsOfFiber;
  });
  deletions.clear();
  incomplete.add(paused.root);

  const pausedRenders = root.pausedRenders;
  if (pausedRenders === null) {
    root.pausedRenders = [paused];
  } else if (!pausedRenders.includes(paused)) {
    pausedRenders.push(paused);
  }
}

export function discardPausedRenders(root: FiberRoot): void {
  if (enableResumingInterruptedRenders) {
    root.pausedRenders = null;
    root.changedNodes = null;
  }
}

// Called when a paused render continues with other lanes. What it finished is the
// same with those, unless a node has an update that's only in one of them.
function markDifferentUpdates(root: FiberRoot, lanes: Lanes): void {
  const nodes = [root.current];
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    if (includesSomeLane(node.lanes, lanes)) {
      markChanged(root, node);
    }
    if (includesSomeLane(node.childLanes, lanes)) {
      let child = node.child;
      while (child !== null) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

function forgetAttempt(): void {
  resumedRender = null;
  attempt = null;
  keptFibers.clear();
  childrenToReuse.clear();
  mountsToReuse.clear();
}

// Called when a render starts. If it continues a paused one, returns that.
export function startRender(
  root: FiberRoot,
  lanes: Lanes,
  entangledLanes: Lanes,
): PausedRender | null {
  if (enablePermanentTree) {
    currentRenderId = ++lastRenderId;
    currentRootRenderLanes = lanes;
    hasViewTransitions =
      enableViewTransition &&
      (root.current.mode & HasViewTransitionMode) !== NoMode;
    mayAnimateMoves =
      hasViewTransitions && includesOnlyViewTransitionEligibleLanes(lanes);
  }
  if (!enableResumingInterruptedRenders) {
    return null;
  }
  currentRoot = root;
  isCurrentRenderDeferred = isDeferredRender(lanes, entangledLanes);
  forgetAttempt();

  const pausedRenders = root.pausedRenders;
  if (pausedRenders === null) {
    return null;
  }
  const remaining = [];
  let resumed: PausedRender | null = null;
  for (let i = 0; i < pausedRenders.length; i++) {
    const paused = pausedRenders[i];
    if (!includesSomeLane(paused.entangledLanes, entangledLanes)) {
      remaining.push(paused);
    } else if (
      isDeferredRender(paused.lanes, paused.entangledLanes) ===
        isCurrentRenderDeferred &&
      (resumed === null || resumed.entangledLanes !== entangledLanes)
    ) {
      resumed = paused;
    }
  }
  root.pausedRenders = remaining.length > 0 ? remaining : null;
  if (resumed !== null) {
    resumedRender = attempt = resumed;
    currentRenderId = resumed.id;
    keptFibers.add(resumed.root);
    connectToPermanent(resumed.root);
    markOutdatedReads(root, resumed);
    if (resumed.entangledLanes !== entangledLanes) {
      markDifferentUpdates(root, resumed.entangledLanes ^ entangledLanes);
      resumed.skippedLanes = removeLanes(resumed.skippedLanes, entangledLanes);
    }
  } else if (root.pausedRenders === null) {
    root.changedNodes = null;
  }
  return resumed;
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
    if (attempt !== null && !attempt.mustStartOver) {
      keepBehindFallbacks(attempt, isCurrentRenderDeferred);
    }
    currentRoot = null;
    forgetAttempt();
  }
  const pausedRenders = root.pausedRenders;
  if (pausedRenders !== null) {
    const remaining = pausedRenders.filter(
      paused =>
        isSubsetOfLanes(root.pendingLanes, paused.lanes) ||
        // A newer value gets another lane. The render for that can continue it.
        (includesSomeLane(paused.entangledLanes, DeferredLane) &&
          includesDeferredWork(root.pendingLanes)),
    );
    root.pausedRenders = remaining.length > 0 ? remaining : null;
  }
  if (root.pausedRenders === null) {
    root.changedNodes = null;
  }
}

// Called when a boundary that isn't hydrated yet begins.
export function markDehydratedBoundary(workInProgress: Fiber): void {
  if (enableResumingInterruptedRenders) {
    getAttempt().boundariesToRestart.add(workInProgress);
  }
}

// Called when a component reads from an external store.
export function markDidReadStore(): void {
  if (enableResumingInterruptedRenders) {
    getAttempt().didReadStore = true;
  }
}

// Marks the components that read something that has a different value now.
function markOutdatedReads(root: FiberRoot, paused: PausedRender): void {
  const {changedContexts, didReadStore} = paused;
  if (changedContexts.size > 0 || didReadStore) {
    markOutdatedReadsInTree(root, paused.root, changedContexts, false);
    changedContexts.clear();
  }
}

// If the contexts changed in the tree itself, what it shares with the current
// tree is outdated too.
function markOutdatedReadsInTree(
  root: FiberRoot,
  tree: Fiber,
  changedContexts: Set<ReactContext<any>>,
  includeShared: boolean,
): void {
  const nodes = [tree];
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    if (readsChangedContext(node, changedContexts) || readsChangedStore(node)) {
      markChanged(root, node);
    }
    forEachDirectUpdate(node, (fiber, nextProps, work) => {
      if (work !== null && readsChangedContext(work, changedContexts)) {
        markChanged(root, fiber);
      }
    });
    if (includeShared) {
      let child = getFirstChildInFinishedTree(node);
      while (child !== null) {
        nodes.push(child);
        child = getSiblingInFinishedTree(child, node);
      }
    } else if (node.child !== null && node.child.renderId === node.renderId) {
      let child: Fiber | null = node.child;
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

function getKeyOrIndex(child: Fiber): string | number {
  return typeof child.key === 'string' ? child.key : child.index;
}

function wasHiddenSince(root: FiberRoot, fiber: Fiber, since: number): boolean {
  const current = fiber.alternate;
  if (
    current === null ||
    current.memoizedState === null ||
    root.changedNodes === null
  ) {
    return false;
  }
  const changes = root.changedNodes.get(getPermanentFiber(fiber));
  return changes !== undefined && changes.self > since;
}

// Called before a kept node begins again. If it's going to be another fiber,
// that's the parent.
function collectChildrenToReuse(
  workInProgress: Fiber,
  parent: Fiber = workInProgress.alternate || workInProgress,
): void {
  const root = currentRoot;
  const resumed = resumedRender;
  if (resumed === null || root === null) {
    return;
  }
  let child = workInProgress.child;
  if (
    child === null ||
    child.renderId !== workInProgress.renderId ||
    // They're already in an instance that is going to be replaced.
    (hasUnmountedInstance(workInProgress) &&
      !canMoveInitialChildren(workInProgress.type))
  ) {
    return;
  }
  if (isTransitionAwareForm(workInProgress)) {
    // The transition may have a different state now.
    markOutdatedReadsInTree(
      root,
      workInProgress,
      new Set([HostTransitionContext]),
      true,
    );
  }
  const {notStarted, renderedAt, startedAt} = resumed;
  const lastRendered = renderedAt.get(workInProgress) || startedAt;
  const didForceFallbacks =
    workInProgress.tag === SuspenseListComponent &&
    (workInProgress.flags & DidCapture) !== NoFlags;
  while (child !== null) {
    if (
      !notStarted.has(child) &&
      // The list may have made this row show its fallback, and may not do that
      // now. Rows that show their content don't depend on what it decided.
      (!didForceFallbacks || findFirstSuspended(child) === null)
    ) {
      // The node is about to get a newer number, which isn't true for these.
      if (!renderedAt.has(child)) {
        renderedAt.set(child, lastRendered);
      }
      if (child.alternate !== null) {
        childrenToReuse.set(child.alternate as any, child);
      }
      if (child.tag === OffscreenComponent) {
        // It belongs to a boundary, which always creates it again. If that was
        // about to replace its fallback, what's in it is kept too. But if it was
        // hidden since, there's more to do to show it again.
        if (
          child.memoizedState === null &&
          !wasHiddenSince(root, child, lastRendered)
        ) {
          collectChildrenToReuse(child, child.alternate || parent);
        }
      } else if (child.alternate === null) {
        let mounts = mountsToReuse.get(parent);
        if (mounts === undefined) {
          mounts = new Map();
          mountsToReuse.set(parent, mounts);
        }
        mounts.set(getKeyOrIndex(child), child);
      }
    }
    child = child.sibling;
  }
}

function rendersTheSame(child: Fiber, nextProps: any, nextRef: any): boolean {
  if (child.ref !== nextRef) {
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

export function isPausedRenderId(id: number): boolean {
  const pausedRenders = currentRoot !== null ? currentRoot.pausedRenders : null;
  if (pausedRenders !== null) {
    for (let i = 0; i < pausedRenders.length; i++) {
      if (pausedRenders[i].id === id) {
        return true;
      }
    }
  }
  return false;
}

export function isKeptFiber(workInProgress: Fiber): boolean {
  return (
    enableResumingInterruptedRenders &&
    keptFibers.size !== 0 &&
    keptFibers.has(workInProgress)
  );
}

export function hasChildToReuse(current: Fiber): boolean {
  return (
    enableResumingInterruptedRenders &&
    childrenToReuse.size !== 0 &&
    childrenToReuse.has(current)
  );
}

// Whether something that a component rendered with has changed since. That's only
// possible if the render was paused in between.
export function isRenderOutdated(
  current: Fiber,
  work: Fiber,
  since: number,
): boolean {
  const root = currentRoot;
  if (
    !enableResumingInterruptedRenders ||
    root === null ||
    since === lastChange
  ) {
    return false;
  }
  const changes =
    root.changedNodes !== null ? root.changedNodes.get(current) : undefined;
  return (
    (changes !== undefined && changes.self > since) ||
    hasDifferentContext(work) ||
    readsChangedStore(work)
  );
}

// Returns the fiber of a child that was kept, if it would render the same with
// these props.
export function reuseChild(current: Fiber, nextProps: any): Fiber | null {
  const root = currentRoot;
  if (
    !enableResumingInterruptedRenders ||
    root === null ||
    childrenToReuse.size === 0
  ) {
    return null;
  }
  const child = childrenToReuse.get(current);
  if (child === undefined) {
    return null;
  }
  // The ref of an element is one of its props. Only fragments get their children
  // instead.
  const nextRef =
    child.tag === Fragment ? current.ref : (nextProps && nextProps.ref) || null;
  if (!rendersTheSame(child, nextProps, nextRef)) {
    childrenToReuse.delete(current);
    reuseOnlyChildren(root, child, nextProps, current);
    return null;
  }
  child.pendingProps = child.memoizedProps;
  // It may have moved since.
  child.index = current.index;
  child.flags &= ~(Placement | PlacementDEV);
  // Another render may have worked on it since, or left it out.
  current.alternate = child;
  keptFibers.add(child);
  return child;
}

// It doesn't render the same, but what's below it still may.
function reuseOnlyChildren(
  root: FiberRoot,
  child: Fiber,
  nextProps: any,
  parent: Fiber,
): void {
  if (
    child.tag === ContextProvider &&
    !is(child.memoizedProps.value, nextProps.value)
  ) {
    // What's below it read the value from before.
    markOutdatedReadsInTree(root, child, new Set([child.type]), true);
  }
  collectChildrenToReuse(child, parent);
}

// If something suspends while it mounts, a boundary shows its fallback. When the
// data is there, what's next to it doesn't have to mount again.
//
// It's dropped if the boundary commits something else, if there was an error, and by
// Fast Refresh. It's never used to hydrate, or kept from a boundary that isn't hydrated
// yet, because it has its own nodes. If something in it changed since, only that
// renders again, see continueBehindFallback.
type KeptBehindFallback = {
  isDeferred: boolean,
  firstChild: Fiber,
  incomplete: Set<Fiber>,
  notStarted: Set<Fiber>,
};

// By the permanent fiber of the boundary.
let keptBehindFallback: WeakMap<Fiber, KeptBehindFallback> = new WeakMap();

export function discardAllBehindFallbacks(): void {
  keptBehindFallback = new WeakMap();
}

// Called when a boundary commits without its fallback.
export function discardBehindFallback(boundary: Fiber): void {
  if (enableResumingInterruptedRenders) {
    keptBehindFallback.delete(getPermanentFiber(boundary));
  }
}

function keepBehindFallbacks(render: PausedRender, isDeferred: boolean): void {
  const {behindFallback, incomplete, notStarted} = render;
  behindFallback.forEach((firstChild, boundary) => {
    if (boundary.memoizedState !== null) {
      keptBehindFallback.set(getPermanentFiber(boundary), {
        isDeferred,
        firstChild,
        incomplete,
        notStarted,
      });
    }
  });
  behindFallback.clear();
}

function hasDifferentContext(fiber: Fiber): boolean {
  let dependency =
    fiber.dependencies !== null ? fiber.dependencies.firstContext : null;
  while (dependency !== null) {
    const context: ReactContext<any> = dependency.context as any;
    if (
      !is(
        dependency.memoizedValue,
        // $FlowFixMe[constant-condition]
        isPrimaryRenderer ? context._currentValue : context._currentValue2,
      )
    ) {
      return true;
    }
    dependency = dependency.next;
  }
  return false;
}

// Nothing remembers which value it had.
function usesLegacyContext(fiber: Fiber): boolean {
  if (disableLegacyContext) {
    return false;
  }
  switch (fiber.tag) {
    case FunctionComponent:
    case SimpleMemoComponent:
    case ClassComponent:
      return (
        fiber.type.contextTypes != null || fiber.type.childContextTypes != null
      );
    default:
      return false;
  }
}

function isShowingFallback(fiber: Fiber): boolean {
  return fiber.tag === SuspenseComponent && fiber.memoizedState !== null;
}

// Whether nothing that a boundary waits for has arrived since it suspended.
function isWaiting(boundary: Fiber): boolean {
  const retryQueue: RetryQueue | null = boundary.updateQueue as any;
  if (retryQueue === null) {
    return false;
  }
  let result = true;
  retryQueue.forEach(wakeable => {
    if ((wakeable as any as Thenable<mixed>).status !== 'pending') {
      result = false;
    }
  });
  return result;
}

// Called when a boundary renders its children again after it showed its fallback.
// From here on, this render continues with what was kept.
function continueBehindFallback(boundary: Fiber, parent: Fiber): void {
  const kept = keptBehindFallback.get(boundary);
  if (kept === undefined) {
    return;
  }
  keptBehindFallback.delete(boundary);
  if (kept.isDeferred !== isCurrentRenderDeferred || getIsHydrating()) {
    return;
  }
  const current = getAttempt();
  const {incomplete, notStarted} = current;
  const mounts: Map<string | number, Fiber> = new Map();
  const nodes: Array<Fiber> = [];
  let child: Fiber | null = kept.firstChild;
  while (child !== null) {
    if (!kept.notStarted.has(child)) {
      mounts.set(getKeyOrIndex(child), child);
      nodes.push(child);
    }
    child = child.sibling;
  }
  if (mounts.size === 0) {
    return;
  }
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    node.renderId = currentRenderId;
    if (enableProfilerTimer) {
      // This was reported when the fallback committed.
      node.actualDuration = -0;
      node.actualStartTime = -1.1;
    }
    if (kept.incomplete.has(node)) {
      incomplete.add(node);
    }
    if ((node.flags & StoreConsistency) !== NoFlags) {
      // The store can still change before this commits.
      current.didReadStore = true;
    }
    const hasNewData = isShowingFallback(node) && !isWaiting(node);
    if (hasNewData) {
      node.updateQueue = null;
    }
    if (
      hasNewData ||
      kept.notStarted.has(node) ||
      hasDifferentContext(node) ||
      readsChangedStore(node) ||
      // An update to something that never mounted has nowhere to go.
      includesUpdate(node.lanes) ||
      usesLegacyContext(node)
    ) {
      notStarted.add(node);
      markParentsIncomplete(incomplete, node, kept.firstChild.return);
    }
    let next = node.child;
    while (next !== null) {
      nodes.push(next);
      next = next.sibling;
    }
  }
  mountsToReuse.set(parent, mounts);
  resumedRender = current;
}

// Called when a node has new children. Replaces the ones that were just created
// with those that had already been mounting. Returns the first one.
export function reuseMountedChildren(
  returnFiber: Fiber,
  firstChild: Fiber | null,
): Fiber | null {
  const root = currentRoot;
  if (!enableResumingInterruptedRenders || root === null) {
    return firstChild;
  }
  const isOffscreen = returnFiber.tag === OffscreenComponent;
  const boundary = isOffscreen ? returnFiber.return : null;
  // An Offscreen that's new is recreated each time, so it goes by its parent.
  const workParent =
    boundary !== null && returnFiber.alternate === null
      ? boundary
      : returnFiber;
  const parent = workParent.alternate || workParent;
  if (boundary !== null && boundary.tag === SuspenseComponent) {
    continueBehindFallback(getPermanentFiber(boundary), parent);
  }
  if (mountsToReuse.size === 0) {
    return firstChild;
  }
  const mounts = mountsToReuse.get(parent);
  if (mounts === undefined) {
    return firstChild;
  }
  let first = firstChild;
  let previous: Fiber | null = null;
  let created = firstChild;
  while (created !== null) {
    let child: Fiber = created;
    const keyOrIndex = getKeyOrIndex(created);
    const mounted = mounts.get(keyOrIndex);
    if (
      created.alternate === null &&
      mounted !== undefined &&
      isSameKindOfMount(created, mounted)
    ) {
      mounts.delete(keyOrIndex);
      if (rendersTheSame(mounted, created.pendingProps, created.ref)) {
        child = mounted;
        replaceCreatedChild(created, child);
        if (previous === null) {
          first = child;
        } else {
          previous.sibling = child;
        }
        keptFibers.add(child);
      } else {
        created.mode |= mounted.mode & HasViewTransitionMode;
        reuseOnlyChildren(root, mounted, created.pendingProps, created);
      }
    }
    previous = child;
    created = created.sibling;
  }
  return first;
}

function isSameKindOfMount(created: Fiber, mounted: Fiber): boolean {
  return (
    created.elementType === mounted.elementType &&
    // A type can have another tag once it has rendered. Without one, that's
    // what it is.
    (created.elementType !== null || created.tag === mounted.tag) &&
    (created.tag !== HostPortal ||
      created.stateNode.containerInfo === mounted.stateNode.containerInfo)
  );
}

function replaceCreatedChild(created: Fiber, mounted: Fiber): void {
  const flagsFromParent = Placement | PlacementDEV | Forked;
  mounted.pendingProps = mounted.memoizedProps;
  mounted.return = created.return;
  mounted.sibling = created.sibling;
  mounted.index = created.index;
  mounted.flags =
    (mounted.flags & ~flagsFromParent) | (created.flags & flagsFromParent);
  if (__DEV__) {
    mounted._debugOwner = created._debugOwner;
    mounted._debugStack = created._debugStack;
    mounted._debugTask = created._debugTask;
    mounted._debugInfo = created._debugInfo;
  }
}

// Other renders may have worked on some of these nodes since. Updates have to
// reach the fibers in this tree again. Renders start at the root, so if they
// didn't get to a node, they didn't get to anything in it either.
function connectToPermanent(tree: Fiber): void {
  const nodes = [tree];
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    const permanent = node.alternate;
    if (permanent !== null && permanent.alternate !== node) {
      permanent.alternate = node;
      let child = node.child;
      // The others are permanent fibers.
      while (child !== null && child.renderId === node.renderId) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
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
    !hasChangedProvider()
  );
}

// The children of the node that continues that were updated without a fiber, but need
// one now, because something in them changed or has an update.
export let outdatedChildren: OutdatedChildren | null = null;

function findOutdatedChildren(
  root: FiberRoot,
  workInProgress: Fiber,
  since: number,
  renderLanes: Lanes,
): OutdatedChildren | null {
  return takeOutdatedUpdates(workInProgress, fiber => {
    const changes =
      root.changedNodes !== null ? root.changedNodes.get(fiber) : undefined;
    return (
      (changes !== undefined && changes.self > since) ||
      includesSomeLane(fiber.lanes | fiber.childLanes, renderLanes)
    );
  });
}

export const RenderNormally = 0;
export const AlreadyComplete = 1;
export const ContinueWithChildren = 2;
export const RenderFromCurrent = 3;

// If a node changed since the render was first paused, remembers that this work
// includes that. New nodes can't have changed.
function markRenderedNow(
  root: FiberRoot,
  resumed: PausedRender,
  workInProgress: Fiber,
): void {
  const permanent = workInProgress.alternate;
  if (permanent !== null && root.changedNodes !== null) {
    const changes = root.changedNodes.get(permanent);
    if (
      changes !== undefined &&
      (changes.self > resumed.startedAt || changes.below > resumed.startedAt)
    ) {
      const {renderedAt} = resumed;
      const lastRendered = renderedAt.get(workInProgress) || resumed.startedAt;
      // It may begin again because something in it suspended. The number isn't true for
      // the children that it didn't get to.
      let child = workInProgress.child;
      while (child !== null && child.renderId === workInProgress.renderId) {
        if (!renderedAt.has(child)) {
          renderedAt.set(child, lastRendered);
        }
        child = child.sibling;
      }
      renderedAt.set(workInProgress, lastChange);
    }
  }
}

// Called before a component begins again. What it memoized is still right for the
// same inputs, and it checks those.
export function keepMemoCache(workInProgress: Fiber): void {
  if (
    resumedRender === null ||
    (workInProgress.tag !== FunctionComponent &&
      workInProgress.tag !== ForwardRef &&
      workInProgress.tag !== SimpleMemoComponent)
  ) {
    return;
  }
  const updateQueue: FunctionComponentUpdateQueue | null =
    workInProgress.updateQueue as any;
  const current = workInProgress.alternate;
  if (
    updateQueue !== null &&
    updateQueue.memoCache != null &&
    // If it was mounting, it gets new state and refs. What's memoized can still
    // use the old ones, because the compiler doesn't compare those.
    current !== null &&
    // Otherwise it's from the current fiber, because it hasn't rendered yet.
    current.updateQueue !== updateQueue
  ) {
    resumedRender.memoCaches.set(workInProgress, updateQueue.memoCache.data);
  }
}

export function getKeptMemoCache(
  workInProgress: Fiber,
): Array<Array<any>> | void {
  return resumedRender !== null
    ? resumedRender.memoCaches.get(workInProgress)
    : undefined;
}

// What a render worked on can be removed before it continues. Then it would never have
// looked at the nodes around it.
function hasNothingLeftToDo(
  workInProgress: Fiber,
  renderLanes: Lanes,
): boolean {
  const current = workInProgress.alternate;
  return (
    current !== null &&
    workInProgress.child !== current.child &&
    !includesSomeLane(current.lanes | current.childLanes, renderLanes) &&
    workInProgress.pendingProps === current.memoizedProps &&
    workInProgress.memoizedState === current.memoizedState &&
    workInProgress.ref === current.ref &&
    !hasChangedProvider() &&
    !hasLegacyContextChanged()
  );
}

// Called for each unit of work. The lanes can be others than when it was paused.
export function getResumedWorkStatus(
  workInProgress: Fiber,
  renderLanes: Lanes,
): 0 | 1 | 2 | 3 {
  const root = currentRoot;
  const resumed = resumedRender;
  if (resumed === null || root === null) {
    return RenderNormally;
  }
  if (!keptFibers.delete(workInProgress)) {
    markRenderedNow(root, resumed, workInProgress);
    return RenderNormally;
  }
  const {incomplete, notStarted, renderedAt, startedAt} = resumed;
  if (childrenToReuse.size !== 0 && workInProgress.alternate !== null) {
    childrenToReuse.delete(workInProgress.alternate);
  }
  const changedNodes = root.changedNodes;
  const changes =
    changedNodes !== null
      ? changedNodes.get(getPermanentFiber(workInProgress))
      : undefined;
  const isIncomplete = incomplete.delete(workInProgress);
  const isNotStarted = notStarted.delete(workInProgress);
  const lastRendered = renderedAt.get(workInProgress);
  const since = lastRendered !== undefined ? lastRendered : startedAt;

  if (
    isNotStarted ||
    (changes !== undefined && changes.self > since) ||
    // A row before this one suspends now, so this one has to show its fallback.
    hasSuspenseListContext(suspenseStackCursor.current, ForceSuspenseFallback)
  ) {
    if (!isNotStarted) {
      collectChildrenToReuse(workInProgress);
    }
    renderedAt.set(workInProgress, lastChange);
    return RenderFromCurrent;
  }
  if (hasNothingLeftToDo(workInProgress, renderLanes)) {
    // It bails out, and drops what it had.
    return RenderFromCurrent;
  }
  if (!isIncomplete && (changes === undefined || changes.below <= since)) {
    return AlreadyComplete;
  }
  let child = workInProgress.child;
  // Whether it shares its children with what was current then.
  const isShared = child !== null && child.renderId !== workInProgress.renderId;
  if (
    !canContinueInside(workInProgress) ||
    hasUnmountedInstance(workInProgress) ||
    ((isShared ||
      hasPartialChildren(workInProgress) ||
      hasDirectUpdates(workInProgress)) &&
      !canAddChildrenWithWork(workInProgress, renderLanes))
  ) {
    collectChildrenToReuse(workInProgress);
    renderedAt.set(workInProgress, lastChange);
    return RenderFromCurrent;
  }
  outdatedChildren = findOutdatedChildren(
    root,
    workInProgress,
    since,
    renderLanes,
  );
  if (isShared) {
    child = null;
  }

  workInProgress.flags &= ~(
    // The lanes that this marked in the current tree may be gone.
    (DidPropagateContext | Incomplete | ShouldCapture)
  );
  while (child !== null) {
    keptFibers.add(child);
    if (lastRendered !== undefined && !renderedAt.has(child)) {
      renderedAt.set(child, lastRendered);
    }
    child = child.sibling;
  }
  return ContinueWithChildren;
}
