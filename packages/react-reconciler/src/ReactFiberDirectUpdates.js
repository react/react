/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactContext} from 'shared/ReactTypes';
import type {Flags} from './ReactFiberFlags';
import type {Fiber} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';
import type {ChildChanges, RemovalKind} from './ReactFiberDirectChildren';

import {enablePermanentTree} from 'shared/ReactFeatureFlags';
import hasOwnProperty from 'shared/hasOwnProperty';
import isArray from 'shared/isArray';
import is from 'shared/objectIs';
import shallowEqual from 'shared/shallowEqual';
import {REACT_ELEMENT_TYPE, REACT_FRAGMENT_TYPE} from 'shared/ReactSymbols';

import {
  canSkipUpdate,
  maySuspendCommit,
  shouldSetTextContent,
} from './ReactFiberConfig';
import {
  CanRemoveWithEffects,
  CannotRemove,
  createDirectly,
  getFlagsOfTree,
  getHostParentInList,
  getRemovalKind,
  haveEffects,
} from './ReactFiberDirectChildren';
import {
  canRenderEarly,
  didBailOut,
  getEarlyRenderedChildren,
  getEarlyRenderedProps,
  isEarlyRenderedType,
  keepMounts,
  needsFiberAfterRender,
  releaseWork,
  renderEarly,
} from './ReactFiberEarlyRender';
import {NoLanes, includesSomeLane} from './ReactFiberLane';
import {popProvider, pushProvider} from './ReactFiberNewContext';
import {shouldSuspend} from './ReactFiberReconciler';
import {
  currentRenderId,
  hasViewTransitions,
  isPausedRenderId,
  mayAnimateMoves,
} from './ReactFiberPausedRender';
import {
  Callback,
  DirectUpdate,
  HostUpdate,
  NoFlags,
  Passive,
  PassiveStatic,
  Ref,
  RefStatic,
  StaticMask,
  Update,
} from './ReactFiberFlags';
import {NeedsFiberMode, NeedsFiberOnceMode, NoMode} from './ReactTypeOfMode';
import {
  ClassComponent,
  ContextProvider,
  ForwardRef,
  Fragment,
  FunctionComponent,
  HostComponent,
  HostText,
  MemoComponent,
  SimpleMemoComponent,
  SuspenseComponent,
} from './ReactWorkTags';

// Most of what components return are elements like `<div><b /><i /></div>`. They
// have no state and no effects. If only their props and text change, there's
// nothing to work on. All that a render has to remember is the next props of the
// ones that changed. So instead of creating fibers for them, it compares them
// with the permanent ones, and keeps a list on the nearest fiber that it does
// work on. That one updates them when it commits. Components in between are
// rendered on the way, see ReactFiberEarlyRender.

// The permanent fiber, its next props, the fiber that it was rendered with if it's a
// component, which children were added or removed if it's an element, and its next ref,
// or undefined if that's the same.
type DirectUpdates = Array<any>;
export const DirectUpdateLength = 5;

// Function components have no instance, and the others no update queue.
function isStoredOnInstance(fiber: Fiber): boolean {
  switch (fiber.tag) {
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent:
      return true;
    default:
      return false;
  }
}

export function getDirectUpdates(workInProgress: Fiber): DirectUpdates {
  return isStoredOnInstance(workInProgress)
    ? workInProgress.stateNode
    : (workInProgress.updateQueue as any);
}

function setDirectUpdates(
  workInProgress: Fiber,
  updates: DirectUpdates | null,
): void {
  if (isStoredOnInstance(workInProgress)) {
    workInProgress.stateNode = updates;
  } else {
    workInProgress.updateQueue = updates;
  }
}

export function hasDirectUpdates(workInProgress: Fiber): boolean {
  return (
    enablePermanentTree &&
    (workInProgress.flags & DirectUpdate) !== NoFlags &&
    canHaveDirectUpdates(workInProgress) &&
    (getDirectUpdates(workInProgress) as DirectUpdates | null) !== null
  );
}

export function canHaveDirectUpdates(parent: Fiber): boolean {
  switch (parent.tag) {
    case HostComponent:
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent:
    case Fragment:
    case ContextProvider:
      return true;
    default:
      return false;
  }
}

// Whether all props are the same, except for the children and the ref.
export function hasSameAttributes(prevProps: any, nextProps: any): boolean {
  let count = 0;
  for (const name in nextProps) {
    if (
      name !== 'children' &&
      name !== 'ref' &&
      hasOwnProperty.call(nextProps, name)
    ) {
      if (
        !is(prevProps[name], nextProps[name]) ||
        !hasOwnProperty.call(prevProps, name)
      ) {
        return false;
      }
      count++;
    }
  }
  for (const name in prevProps) {
    if (
      name !== 'children' &&
      name !== 'ref' &&
      hasOwnProperty.call(prevProps, name)
    ) {
      count--;
    }
  }
  return count === 0;
}

// If only the elements inside changed, there's nothing to do for the one around
// them.
export function needsHostUpdate(
  type: any,
  prevProps: any,
  nextProps: any,
): boolean {
  return (
    typeof prevProps.children !== 'object' ||
    typeof nextProps.children !== 'object' ||
    !canSkipUpdate(type) ||
    !hasSameAttributes(prevProps, nextProps)
  );
}

const Unchanged = 0;
const UpdatedDirectly = 1;
const NeedsFiber = 2;
// It will need one the next time as well.
const AlwaysNeedsFiber = 3;

type DirectUpdateStatus = 0 | 1 | 2 | 3;

export function isText(children: mixed): boolean {
  return (
    typeof children === 'string' ||
    typeof children === 'number' ||
    typeof children === 'bigint'
  );
}

export function rendersNothing(children: mixed): boolean {
  return (
    children === null || children === undefined || typeof children === 'boolean'
  );
}

// The lanes of the current render, and whether no child before this one needs a
// fiber. Otherwise, a component has to wait, so that they render in order.
let renderLanes: Lanes = NoLanes;
let canRenderNow = true;
// Whether the parent already found out that the props of its child are different.
let didCompareProps = false;
// Whether a context above has a different value than before.
let didContextChange = false;
// The permanent fiber of the one that keeps the list.
let ownerOfList: Fiber = null as any;
// Where the next one goes in the list.
let endOfUpdates: number = 0;
// What the one with the list needs for these. The layout phase attaches refs and runs
// effects if it has Callback, because none of the types that have a list use that for
// something else. The static flags are only those that something has for the first time.
let flagsOfUpdates: Flags = NoFlags;
let staticFlagsOfUpdates: Flags = NoFlags;

// If something has the same props as before, there's nothing to do for it. But
// something in it may read a context that changed. The normal way to render it
// finds that out.
function getStatusOfUnchanged(fiber: Fiber): DirectUpdateStatus {
  return didContextChange &&
    (fiber.child !== null || fiber.dependencies !== null)
    ? NeedsFiber
    : Unchanged;
}

// Compares an element with its permanent fiber, and adds what changed to the list.
// The caller has made sure that it has the same type and key.
function updateElement(
  fiber: Fiber,
  nextProps: any,
  nextRef: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  const prevProps: any = fiber.memoizedProps;
  if (prevProps === nextProps) {
    return getStatusOfUnchanged(fiber);
  }
  if ((fiber.mode & NeedsFiberMode) !== NoMode) {
    return AlwaysNeedsFiber;
  }
  if ((fiber.mode & NeedsFiberOnceMode) !== NoMode) {
    fiber.mode &= ~NeedsFiberOnceMode;
    return NeedsFiber;
  }
  let status: DirectUpdateStatus;
  if (!canUpdateRefDirectly(fiber, nextRef)) {
    status = AlwaysNeedsFiber;
  } else if (fiber.tag === HostComponent) {
    status = updateChangedElement(
      fiber,
      prevProps,
      nextProps,
      nextRef,
      updates,
    );
  } else if (fiber.tag === Fragment) {
    status = updateFragment(fiber, nextProps, updates);
  } else if (fiber.tag === MemoComponent) {
    status = updateMemo(fiber, nextProps, nextRef, updates);
  } else if (fiber.tag === ContextProvider) {
    status = updateProvider(fiber, prevProps, nextProps, updates);
  } else if (fiber.tag === SuspenseComponent) {
    status = updateBoundary(fiber, prevProps, nextProps, updates);
  } else {
    status = updateComponent(fiber, prevProps, nextProps, nextRef, updates);
  }
  if (status === AlwaysNeedsFiber) {
    fiber.mode |= NeedsFiberMode;
  } else if (status === NeedsFiber) {
    // Every element around the one that needs it gets a fiber now, and then
    // compares its children. Without this, that would start over at each level.
    fiber.mode |= NeedsFiberOnceMode;
  }
  return status;
}

// Refs are detached and attached when this commits, in the same phases as always.
function canUpdateRefDirectly(fiber: Fiber, nextRef: any): boolean {
  if (fiber.ref === nextRef) {
    return true;
  }
  switch (fiber.tag) {
    case HostComponent:
    case ClassComponent:
      return typeof nextRef === 'function' || typeof nextRef === 'object';
    case Fragment:
      return false;
    default:
      // For these, it's only a prop.
      return true;
  }
}

function pushUpdate(
  updates: DirectUpdates,
  fiber: Fiber,
  nextProps: any,
  work: Fiber | null,
  childChanges: ChildChanges | null,
  nextRef: any,
): void {
  updates[endOfUpdates++] = fiber;
  updates[endOfUpdates++] = nextProps;
  updates[endOfUpdates++] = work;
  updates[endOfUpdates++] = childChanges;
  if (fiber.ref !== nextRef) {
    updates[endOfUpdates++] = nextRef;
    flagsOfUpdates |= Callback;
    if (nextRef !== null) {
      staticFlagsOfUpdates |= RefStatic & ~fiber.flags;
    }
  } else {
    updates[endOfUpdates++] = undefined;
  }
  if (work !== null) {
    const flags = work.flags;
    if ((flags & Update) !== NoFlags) {
      flagsOfUpdates |= Callback | HostUpdate;
    }
    flagsOfUpdates |= flags & Passive;
    staticFlagsOfUpdates |= flags & StaticMask & ~fiber.flags;
  }
  if (childChanges !== null) {
    flagsOfUpdates |= HostUpdate;
    markChildChanges(childChanges);
  }
}

function updateChangedElement(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  nextRef: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  if (
    fiber.memoizedState !== null ||
    prevProps.dangerouslySetInnerHTML != null ||
    nextProps.dangerouslySetInnerHTML != null
  ) {
    return AlwaysNeedsFiber;
  }

  const prevChildren = prevProps.children;
  const nextChildren = nextProps.children;
  let didChildrenChange = false;
  let childChanges: ChildChanges | null = null;
  if (
    isText(prevChildren) !== isText(nextChildren) ||
    shouldSetTextContent(fiber.type, prevProps) !==
      shouldSetTextContent(fiber.type, nextProps)
  ) {
    return NeedsFiber;
  }
  if (
    isText(nextChildren) &&
    fiber.child === null &&
    shouldSetTextContent(fiber.type, nextProps)
  ) {
    // It's a property of the element. In other renderers, it's a child.
    didChildrenChange = prevChildren !== nextChildren;
  } else if (prevChildren !== nextChildren) {
    const status = updateChildren(fiber, nextChildren, updates);
    if (status > UpdatedDirectly) {
      return status;
    }
    didChildrenChange = status === UpdatedDirectly;
    childChanges = lastChildChanges;
  } else if (getStatusOfUnchanged(fiber) !== Unchanged) {
    return NeedsFiber;
  }
  // If something below it changed, it needs the next props as well. Otherwise, it
  // would look unchanged if the previous ones are rendered again.
  if (
    didChildrenChange ||
    fiber.ref !== nextRef ||
    // It does more than to update its attributes.
    !canSkipUpdate(fiber.type) ||
    !hasSameAttributes(prevProps, nextProps)
  ) {
    if (maySuspendCommit(fiber.type, nextProps)) {
      return AlwaysNeedsFiber;
    }
    pushUpdate(updates, fiber, nextProps, null, childChanges, nextRef);
    if (
      (flagsOfUpdates & HostUpdate) === NoFlags &&
      (mayAnimateMoves || needsHostUpdate(fiber.type, prevProps, nextProps))
    ) {
      flagsOfUpdates |= HostUpdate;
    }
    return UpdatedDirectly;
  }
  if (hasViewTransitions) {
    // It's not in the list, so this is the only chance to remember these. They're the
    // same as the previous ones. But if they render again, it has to know that nothing
    // rendered since, or that would count as an update.
    fiber.pendingProps = fiber.memoizedProps = nextProps;
    if (mayAnimateMoves) {
      flagsOfUpdates |= HostUpdate;
    }
  }
  return Unchanged;
}

function updateComponent(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  nextRef: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  if (!canRenderEarly(fiber)) {
    return AlwaysNeedsFiber;
  }
  if (includesSomeLane(fiber.lanes | fiber.childLanes, renderLanes)) {
    return NeedsFiber;
  }
  if (fiber.tag === SimpleMemoComponent && shallowEqual(prevProps, nextProps)) {
    return getStatusOfUnchanged(fiber);
  }
  const work = renderEarly(
    fiber,
    nextProps,
    nextRef,
    renderLanes,
    canRenderNow,
  );
  if (work === null) {
    return NeedsFiber;
  }
  if (needsFiberAfterRender(work)) {
    return NeedsFiber;
  }
  let status: DirectUpdateStatus = Unchanged;
  let childChanges: ChildChanges | null = null;
  if (didBailOut(work)) {
    status = getStatusOfUnchanged(fiber);
  } else {
    status = updateChildren(fiber, getEarlyRenderedChildren(work), updates);
    childChanges = lastChildChanges;
  }
  if (status > UpdatedDirectly) {
    return status;
  }
  // It isn't a part of the tree.
  fiber.alternate = null;
  pushUpdate(updates, fiber, work.pendingProps, work, childChanges, nextRef);
  return UpdatedDirectly;
}

// It renders the component in it, unless the props are the same.
function updateMemo(
  fiber: Fiber,
  newProps: any,
  nextRef: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  let nextProps = newProps;
  const component = fiber.child;
  if (component === null || !isEarlyRenderedType(component)) {
    return AlwaysNeedsFiber;
  }
  if (includesSomeLane(fiber.lanes | fiber.childLanes, renderLanes)) {
    return NeedsFiber;
  }
  const compare = fiber.type.compare;
  if (compare !== null && !didCompareProps) {
    // It's called when the parent compares its children, or when it begins. Not both.
    return NeedsFiber;
  }
  if (
    compare === null &&
    fiber.ref === nextRef &&
    shallowEqual(component.memoizedProps, nextProps)
  ) {
    return getStatusOfUnchanged(fiber);
  }
  didCompareProps = false;
  // If it finished before a pause, that's what these have to be the same as.
  const finishedProps = getEarlyRenderedProps(component);
  if (
    finishedProps !== null &&
    (compare || shallowEqual)(finishedProps, nextProps)
  ) {
    nextProps = finishedProps;
  }
  const status = updateElement(component, nextProps, nextRef, updates);
  if (status > UpdatedDirectly) {
    return status;
  }
  pushUpdate(updates, fiber, nextProps, null, null, nextRef);
  return UpdatedDirectly;
}

// Its props are its children.
function updateFragment(
  fiber: Fiber,
  nextChildren: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  if (fiber.ref !== null) {
    return AlwaysNeedsFiber;
  }
  const status = updateChildren(fiber, nextChildren, updates);
  if (status === UpdatedDirectly) {
    pushUpdate(updates, fiber, nextChildren, null, lastChildChanges, null);
  }
  return status;
}

// The components inside of it read the value while they render here.
function updateProvider(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  if (__DEV__ && !('value' in nextProps)) {
    // The normal way warns about this.
    return AlwaysNeedsFiber;
  }
  const context: ReactContext<any> = fiber.type;
  const didContextChangeAbove = didContextChange;
  didContextChange =
    didContextChangeAbove || !is(prevProps.value, nextProps.value);
  let status: DirectUpdateStatus = NeedsFiber;
  pushProvider(fiber, context, nextProps.value);
  try {
    status = updateChildrenOfProps(fiber, prevProps, nextProps, updates);
  } finally {
    popProvider(context, fiber);
    didContextChange = didContextChangeAbove;
  }
  if (status > UpdatedDirectly) {
    return status;
  }
  pushUpdate(updates, fiber, nextProps, null, lastChildChanges, null);
  return UpdatedDirectly;
}

// If nothing in it suspends, a boundary that shows its content has nothing to do. If
// something does, it needs a fiber to show its fallback.
function updateBoundary(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  const content = fiber.child;
  if (
    fiber.memoizedState !== null ||
    content === null ||
    content.sibling !== null ||
    content.memoizedState !== null ||
    nextProps.defer === true ||
    nextProps.unstable_throttle !== undefined ||
    (__DEV__ && shouldSuspend(fiber))
  ) {
    return NeedsFiber;
  }
  if (includesSomeLane(fiber.lanes | fiber.childLanes, renderLanes)) {
    return NeedsFiber;
  }
  const status = updateChildrenOfProps(content, prevProps, nextProps, updates);
  if (status > UpdatedDirectly) {
    return status;
  }
  pushUpdate(
    updates,
    content,
    {mode: 'visible', children: nextProps.children},
    null,
    lastChildChanges,
    null,
  );
  pushUpdate(updates, fiber, nextProps, null, null, null);
  return UpdatedDirectly;
}

function updateChildrenOfProps(
  parent: Fiber,
  prevProps: any,
  nextProps: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  lastChildChanges = null;
  return prevProps.children === nextProps.children
    ? getStatusOfUnchanged(parent)
    : updateChildren(parent, nextProps.children, updates);
}

// Whether a child still is the fragment or nested array that has this fiber.
export function isSameFragment(fiber: Fiber, nextChild: any): boolean {
  if (
    fiber.tag !== Fragment ||
    typeof nextChild !== 'object' ||
    nextChild === null
  ) {
    return false;
  }
  if (isArray(nextChild)) {
    return fiber.key === null;
  }
  const element: any = nextChild;
  return (
    element.$$typeof === REACT_ELEMENT_TYPE &&
    element.type === REACT_FRAGMENT_TYPE &&
    element.key === fiber.key &&
    element.props.ref === undefined
  );
}

// If all that something returns is a fragment without a key, its children are the
// children of the parent. They don't have a fiber in between.
export function unwrapTopLevelFragment(children: any): any {
  return typeof children === 'object' &&
    children !== null &&
    children.type === REACT_FRAGMENT_TYPE &&
    children.key === null &&
    children.props.ref === undefined
    ? children.props.children
    : children;
}

export function getChildrenOfFragment(nextChild: any): any {
  return isArray(nextChild) ? nextChild : nextChild.props.children;
}

// What updateChildren added or removed.
let lastChildChanges: ChildChanges | null = null;

function canChangeChildrenDirectly(parent: Fiber): boolean {
  return getHostParentInList(parent, ownerOfList) !== null;
}

// The normal way to add a child warns if it has no key, or the same as another one.
function needsKeyWarning(nextChildren: Array<any>, index: number): boolean {
  if (__DEV__) {
    const child = nextChildren[index];
    if (typeof child !== 'object' || child === null) {
      return false;
    }
    if (child.key === null) {
      return child._store != null && !child._store.validated;
    }
    for (let i = 0; i < index; i++) {
      const other = nextChildren[i];
      if (
        typeof other === 'object' &&
        other !== null &&
        other.key === child.key
      ) {
        return true;
      }
    }
  }
  return false;
}

// Whether this is another node than the one that was there. If it has a key, it can
// also have moved, so that needs the whole list.
function isReplaced(child: Fiber, nextChild: any): boolean {
  return (
    child.key === null &&
    (typeof nextChild !== 'object'
      ? child.tag !== HostText
      : nextChild.$$typeof === REACT_ELEMENT_TYPE &&
        nextChild.key === null &&
        child.elementType !== nextChild.type &&
        nextChild.type !== REACT_FRAGMENT_TYPE)
  );
}

function updateChildren(
  parent: Fiber,
  children: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  const nextChildren = unwrapTopLevelFragment(children);
  const isList = isArray(nextChildren);
  const count = isList ? nextChildren.length : 1;
  let status: DirectUpdateStatus = Unchanged;
  let child = parent.child;
  let changes: ChildChanges | null = null;
  const start = endOfUpdates;
  let removedWithEffects = false;
  let endBeforeAdded = -1;
  for (let i = 0; i < count; i++) {
    const nextChild = isList ? nextChildren[i] : nextChildren;
    const isEmpty = rendersNothing(nextChild) || nextChild === '';
    if (child === null || child.index !== i) {
      if (isEmpty) {
        continue;
      }
      if (
        !canChangeChildrenDirectly(parent) ||
        // It can be one that's still in the list, and moved.
        (child !== null &&
          typeof nextChild === 'object' &&
          nextChild.key !== null)
      ) {
        return NeedsFiber;
      }
      if (__DEV__ && isList && needsKeyWarning(nextChildren, i)) {
        return NeedsFiber;
      }
      const added = create(parent, nextChild, i);
      if (added === null) {
        return NeedsFiber;
      }
      if (endBeforeAdded === -1 && hasMountEffects(added)) {
        endBeforeAdded = endOfUpdates;
      }
      changes = changes || [];
      changes.push(null, added);
      status = UpdatedDirectly;
      continue;
    }
    if (isEmpty || isReplaced(child, nextChild)) {
      const kind: RemovalKind =
        child.key === null && canChangeChildrenDirectly(parent)
          ? getRemovalKind(child)
          : CannotRemove;
      if (kind === CannotRemove) {
        return NeedsFiber;
      }
      removedWithEffects = removedWithEffects || kind === CanRemoveWithEffects;
      const added = isEmpty ? null : create(parent, nextChild, i);
      if (!isEmpty && added === null) {
        return NeedsFiber;
      }
      if (added !== null && endBeforeAdded === -1 && hasMountEffects(added)) {
        endBeforeAdded = endOfUpdates;
      }
      changes = changes || [];
      changes.push(child, added);
      status = UpdatedDirectly;
      child = child.sibling;
      continue;
    }
    if (
      child.alternate !== null &&
      child.alternate.renderId !== currentRenderId &&
      !isPausedRenderId(child.alternate.renderId)
    ) {
      // From a render that was abandoned. It would stay in memory.
      releaseWork(child);
    }
    let childStatus: DirectUpdateStatus = Unchanged;
    if (child.tag === HostText) {
      if (!isText(nextChild) || nextChild === '') {
        return NeedsFiber;
      }
      // It's a string or a number.
      // eslint-disable-next-line react-internal/safe-string-coercion
      const nextText = '' + nextChild;
      if (child.memoizedProps !== nextText) {
        pushUpdate(updates, child, nextText, null, null, null);
        flagsOfUpdates |= HostUpdate;
        childStatus = UpdatedDirectly;
      }
    } else if (
      child.tag === HostComponent ||
      child.tag === MemoComponent ||
      child.tag === ContextProvider ||
      child.tag === SuspenseComponent ||
      isEarlyRenderedType(child)
    ) {
      if (
        typeof nextChild !== 'object' ||
        nextChild.$$typeof !== REACT_ELEMENT_TYPE ||
        child.key !== nextChild.key ||
        child.elementType !== nextChild.type
      ) {
        return NeedsFiber;
      }
      if (__DEV__ && nextChild._debugInfo != null) {
        // The fiber has a copy of this.
        return NeedsFiber;
      }
      const nextRef = nextChild.props.ref;
      childStatus = updateElement(
        child,
        nextChild.props,
        nextRef !== undefined ? nextRef : null,
        updates,
      );
      if (childStatus > UpdatedDirectly) {
        return childStatus;
      }
    } else if (child.tag === Fragment) {
      if (
        !isSameFragment(child, nextChild) ||
        (__DEV__ && nextChild._debugInfo != null)
      ) {
        return NeedsFiber;
      }
      childStatus = updateElement(
        child,
        getChildrenOfFragment(nextChild),
        null,
        updates,
      );
      if (childStatus > UpdatedDirectly) {
        return childStatus;
      }
    } else {
      return AlwaysNeedsFiber;
    }
    if (childStatus === UpdatedDirectly) {
      status = UpdatedDirectly;
    }
    child = child.sibling;
  }
  // All of the next ones are there already, so what's left was removed.
  while (child !== null) {
    const kind: RemovalKind = canChangeChildrenDirectly(parent)
      ? getRemovalKind(child)
      : CannotRemove;
    if (kind === CannotRemove) {
      return NeedsFiber;
    }
    removedWithEffects = removedWithEffects || kind === CanRemoveWithEffects;
    changes = changes || [];
    changes.push(child, null);
    status = UpdatedDirectly;
    child = child.sibling;
  }
  if (
    // Effects of what's removed run before all others in the parent, and those of what's
    // added in between. But the list has the parent after all of them.
    (removedWithEffects && hasEffectsInList(updates, start)) ||
    (endBeforeAdded !== -1 && hasEffectsInList(updates, endBeforeAdded))
  ) {
    return NeedsFiber;
  }
  lastChildChanges = changes;
  return status;
}

// What was added since the last child of the parent began. If that needs a fiber, these
// are created again, but their components don't have to render again.
let addedFibers: Array<Fiber> = [];

function create(parent: Fiber, nextChild: any, index: number): Fiber | null {
  const added = createDirectly(
    parent,
    nextChild,
    index,
    ownerOfList,
    renderLanes,
    canRenderNow,
  );
  if (added !== null) {
    addedFibers.push(added);
  }
  return added;
}

function hasMountEffects(added: Fiber): boolean {
  return (getFlagsOfTree(added) & (Update | Passive | Ref)) !== NoFlags;
}

function hasEffectsInList(updates: DirectUpdates, start: number): boolean {
  for (let i = start; i < endOfUpdates; i += DirectUpdateLength) {
    const work: Fiber | null = updates[i + 2];
    const childChanges: ChildChanges | null = updates[i + 3];
    if (
      updates[i + 4] !== undefined ||
      (work !== null && (work.flags & (Update | Passive)) !== NoFlags) ||
      (childChanges !== null && haveEffects(childChanges))
    ) {
      return true;
    }
  }
  return false;
}

// Called if a child was added, removed or moved. That often happens in every update,
// for example if something is shown every other time. So the next time, everything
// around it gets a fiber without comparing what's in it first.
export function markStructureChanged(permanentParent: Fiber): void {
  let fiber: Fiber | null = permanentParent;
  while (
    fiber !== null &&
    canHaveDirectUpdates(fiber) &&
    (fiber.mode & (NeedsFiberMode | NeedsFiberOnceMode)) === NoMode
  ) {
    fiber.mode |= NeedsFiberOnceMode;
    fiber = fiber.return;
  }
}

// A list that isn't used is only written over, so that this doesn't allocate for what
// turns out to need a fiber. Making it shorter would give its memory back.
let unusedList: DirectUpdates = [];

// Called when a commit is done. These are only for comparing, but what they point to would
// stay in memory until the next update, even if its root is gone.
export function releaseComparedFibers(): void {
  if (unusedList.length !== 0) {
    unusedList = [];
  }
  if (addedFibers.length !== 0) {
    addedFibers = [];
  }
  lastChildChanges = null;
  ownerOfList = null as any;
}

// If a child is an element or text that can be updated without a fiber, adds that
// to the list of the parent. Returns false if it needs one. The caller has made
// sure that it has the same type, key and ref.
export function updateDirectly(
  workInProgress: Fiber,
  child: Fiber,
  nextProps: any,
  nextRef: any,
  lanes: Lanes,
  isBeforeFibers: boolean,
  mayHaveContextChange: boolean,
  areDifferent: boolean,
): boolean {
  renderLanes = lanes;
  canRenderNow = isBeforeFibers;
  didContextChange = mayHaveContextChange;
  didCompareProps = areDifferent;
  ownerOfList = workInProgress.alternate as any;
  const isFirst = !hasDirectUpdates(workInProgress);
  const updates = isFirst ? unusedList : getDirectUpdates(workInProgress);
  const length = isFirst ? 0 : updates.length;
  endOfUpdates = length;
  flagsOfUpdates = staticFlagsOfUpdates = NoFlags;
  if (addedFibers.length !== 0) {
    addedFibers = [];
  }
  let status: DirectUpdateStatus = NeedsFiber;
  if (child.tag === HostText) {
    status = UpdatedDirectly;
    pushUpdate(updates, child, nextProps, null, null, null);
    flagsOfUpdates |= HostUpdate;
  } else if (
    child.tag === HostComponent ||
    child.tag === Fragment ||
    child.tag === MemoComponent ||
    child.tag === ContextProvider ||
    child.tag === SuspenseComponent ||
    isEarlyRenderedType(child)
  ) {
    status = updateElement(child, nextProps, nextRef, updates);
    // This one gets its fiber right away.
    child.mode &= ~NeedsFiberOnceMode;
  }
  if (status > UpdatedDirectly) {
    keepEarlyRenders(updates, length, endOfUpdates);
    if (addedFibers.length !== 0) {
      addedFibers.forEach(keepMounts);
      addedFibers = [];
    }
    if (!isFirst && updates.length !== length) {
      updates.length = length;
    }
    return false;
  }
  if (updates.length !== endOfUpdates && status === UpdatedDirectly) {
    updates.length = endOfUpdates;
  }
  if (isFirst && status === UpdatedDirectly) {
    setDirectUpdates(workInProgress, updates);
    workInProgress.flags |= DirectUpdate;
    unusedList = [];
  }
  if (flagsOfUpdates !== NoFlags) {
    workInProgress.flags |= flagsOfUpdates;
  }
  if (staticFlagsOfUpdates !== NoFlags) {
    workInProgress.subtreeFlags |= staticFlagsOfUpdates;
  }
  return true;
}

function markChildChanges(changes: ChildChanges): void {
  for (let i = 0; i < changes.length; i++) {
    const fiber = changes[i];
    if (fiber === null) {
      continue;
    }
    const flags = getFlagsOfTree(fiber);
    if (i % 2 === 0) {
      if ((flags & PassiveStatic) !== NoFlags) {
        flagsOfUpdates |= Passive;
      }
    } else {
      if ((flags & (Update | Ref)) !== NoFlags) {
        flagsOfUpdates |= Callback;
      }
      flagsOfUpdates |= flags & Passive;
      staticFlagsOfUpdates |= flags & StaticMask;
    }
  }
}

// These say what has to be done when something is hidden or unmounted. So everything
// around it has to know about them.
export function getAddedStaticFlags(
  fiber: Fiber,
  work: Fiber | null,
  nextRef: any,
): Flags {
  let flags: Flags = work !== null ? work.flags & StaticMask : NoFlags;
  if (nextRef != null) {
    flags |= RefStatic;
  }
  return flags & ~fiber.flags;
}

// While a component is in the list, updates inside of it only reach its permanent fiber.
function connectWork(fiber: Fiber, work: Fiber): void {
  work.childLanes = fiber.childLanes;
  fiber.alternate = work;
}

// The components in the list are compared again, but they don't have to render again.
function keepEarlyRenders(
  updates: DirectUpdates,
  start: number,
  end: number,
): void {
  for (let i = start; i < end; i += DirectUpdateLength) {
    const work: Fiber | null = updates[i + 2];
    if (work !== null) {
      connectWork(updates[i], work);
    }
    const childChanges: ChildChanges | null = updates[i + 3];
    if (childChanges !== null) {
      for (let j = 1; j < childChanges.length; j += 2) {
        const added = childChanges[j];
        if (added !== null) {
          keepMounts(added);
        }
      }
    }
  }
}

// The children of a node that need a fiber after all, with what they render next.
export type OutdatedChildren = Map<Fiber, {props: any, ref: any}>;

// Removes what's outdated from the list. Returns the children that need a fiber for
// that, or null if there are none. The others stay updated.
export function takeOutdatedUpdates(
  workInProgress: Fiber,
  isOutdated: (fiber: Fiber) => boolean,
): OutdatedChildren | null {
  if (!hasDirectUpdates(workInProgress)) {
    return null;
  }
  const permanentParent = workInProgress.alternate;
  const updates = getDirectUpdates(workInProgress);
  let outdated: OutdatedChildren | null = null;
  for (let i = 0; i < updates.length; i += DirectUpdateLength) {
    if (isOutdated(updates[i])) {
      outdated = outdated || new Map();
      const child = getChildOf(permanentParent, updates[i]);
      outdated.set(child, {props: child.memoizedProps, ref: child.ref});
    }
  }
  if (outdated === null) {
    return null;
  }
  const outdatedChildren: OutdatedChildren = outdated;
  const remaining: DirectUpdates = [];
  for (let i = 0; i < updates.length; i += DirectUpdateLength) {
    const fiber: Fiber = updates[i];
    const child = getChildOf(permanentParent, fiber);
    if (child.return !== permanentParent) {
      // It was removed since, or something around it was.
      continue;
    }
    const next = outdatedChildren.get(child);
    if (next === undefined) {
      for (let j = i; j < i + DirectUpdateLength; j++) {
        remaining.push(updates[j]);
      }
      continue;
    }
    if (fiber === child) {
      // If something in it changed, it's always in the list itself.
      next.props = updates[i + 1];
      if (updates[i + 4] !== undefined) {
        next.ref = updates[i + 4];
      }
    }
    if (updates[i + 2] !== null) {
      connectWork(fiber, updates[i + 2]);
    }
  }
  if (remaining.length > 0) {
    setDirectUpdates(workInProgress, remaining);
  } else {
    clearDirectUpdates(workInProgress);
  }
  return outdatedChildren;
}

// The child that something in the list is in.
export function getChildOf(permanentParent: Fiber | null, fiber: Fiber): Fiber {
  let child = fiber;
  while (child.return !== null && child.return !== permanentParent) {
    child = child.return;
  }
  return child;
}

export function discardDirectUpdates(workInProgress: Fiber): void {
  if (hasDirectUpdates(workInProgress)) {
    const updates = getDirectUpdates(workInProgress);
    keepEarlyRenders(updates, 0, updates.length);
    clearDirectUpdates(workInProgress);
  }
}

// If a node is inside of something that this list removes, returns that.
export function findRemovedParent(
  finishedWork: Fiber,
  node: Fiber,
): Fiber | null {
  const updates = getDirectUpdates(finishedWork);
  for (let i = 0; i < updates.length; i += DirectUpdateLength) {
    const childChanges: ChildChanges | null = updates[i + 3];
    if (childChanges !== null) {
      for (let j = 0; j < childChanges.length; j += 2) {
        const removed = childChanges[j];
        let parent: Fiber | null = removed !== null ? node : null;
        while (parent !== null) {
          if (parent === removed) {
            return removed;
          }
          parent = parent.return;
        }
      }
    }
  }
  return null;
}

export function clearDirectUpdates(workInProgress: Fiber): void {
  if (hasDirectUpdates(workInProgress)) {
    setDirectUpdates(workInProgress, null);
    workInProgress.flags &= ~(DirectUpdate | HostUpdate | Callback);
  }
}

// Once this has committed, it's the previous props instead of the next ones, and the
// second fiber has the previous state. DevTools calls this too.
export function forEachDirectUpdate(
  finishedWork: Fiber,
  callback: (
    fiber: Fiber,
    nextProps: any,
    work: Fiber | null,
    childChanges: ChildChanges | null,
  ) => void,
): void {
  if (hasDirectUpdates(finishedWork)) {
    const list = getDirectUpdates(finishedWork);
    for (let i = 0; i < list.length; i += DirectUpdateLength) {
      callback(list[i], list[i + 1], list[i + 2], list[i + 3]);
    }
  }
}
