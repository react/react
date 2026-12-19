/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';

import {enablePermanentTree} from 'shared/ReactFeatureFlags';
import hasOwnProperty from 'shared/hasOwnProperty';
import isArray from 'shared/isArray';
import is from 'shared/objectIs';
import {REACT_ELEMENT_TYPE} from 'shared/ReactSymbols';

import {maySuspendCommit} from './ReactFiberConfig';
import {isDevToolsPresent} from './ReactFiberDevToolsHook';
import {HostUpdate, NoFlags} from './ReactFiberFlags';
import {NeedsFiberMode, NoMode} from './ReactTypeOfMode';
import {
  ForwardRef,
  FunctionComponent,
  HostComponent,
  HostText,
  SimpleMemoComponent,
} from './ReactWorkTags';

// Most of what components return are elements like `<div><b /><i /></div>`. They
// have no state and no effects. If only their props and text change, there's
// nothing to work on. All that a render has to remember is the next props of the
// ones that changed. So instead of creating fibers for them, it compares them
// with the permanent ones, and keeps a list on the nearest fiber that it does
// work on. That one updates them when it commits.

// The permanent fiber of an element or text, followed by its next props.
type DirectUpdates = Array<any>;

// Host components have no update queue, and function components no instance.
function getDirectUpdates(workInProgress: Fiber): DirectUpdates {
  return workInProgress.tag === HostComponent
    ? (workInProgress.updateQueue as any)
    : workInProgress.stateNode;
}

function setDirectUpdates(
  workInProgress: Fiber,
  updates: DirectUpdates | null,
): void {
  if (workInProgress.tag === HostComponent) {
    workInProgress.updateQueue = updates;
  } else {
    workInProgress.stateNode = updates;
  }
}

export function hasDirectUpdates(workInProgress: Fiber): boolean {
  return (
    enablePermanentTree &&
    (workInProgress.flags & HostUpdate) !== NoFlags &&
    canHaveDirectUpdates(workInProgress) &&
    getDirectUpdates(workInProgress) !== null
  );
}

export function canHaveDirectUpdates(parent: Fiber): boolean {
  switch (parent.tag) {
    case HostComponent:
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent:
      // DevTools wants to know about every element that changes.
      return !isDevToolsPresent;
    default:
      return false;
  }
}

// Whether all props are the same, except for the children.
export function hasSameAttributes(prevProps: any, nextProps: any): boolean {
  let count = 0;
  for (const name in nextProps) {
    if (name !== 'children' && hasOwnProperty.call(nextProps, name)) {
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
    if (name !== 'children' && hasOwnProperty.call(prevProps, name)) {
      count--;
    }
  }
  return count === 0;
}

export const Unchanged = 0;
export const UpdatedDirectly = 1;
export const NeedsFiber = 2;
// It will need one the next time as well.
const AlwaysNeedsFiber = 3;

type DirectUpdateStatus = 0 | 1 | 2 | 3;

function isText(children: mixed): boolean {
  return typeof children === 'string' || typeof children === 'number';
}

function rendersNothing(children: mixed): boolean {
  return (
    children === null || children === undefined || typeof children === 'boolean'
  );
}

// What changed so far. A list that isn't used is only cleared, so this doesn't
// allocate for what turns out to need a fiber.
let updates: DirectUpdates = [];

// Compares an element with its permanent fiber. The caller has made sure that it
// has the same type, key and ref.
function updateElement(fiber: Fiber, nextProps: any): DirectUpdateStatus {
  const prevProps: any = fiber.memoizedProps;
  if (prevProps === nextProps) {
    return Unchanged;
  }
  if ((fiber.mode & NeedsFiberMode) !== NoMode) {
    return NeedsFiber;
  }
  const status = updateChangedElement(fiber, prevProps, nextProps);
  if (status === AlwaysNeedsFiber) {
    fiber.mode |= NeedsFiberMode;
  }
  return status;
}

function updateChangedElement(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
): DirectUpdateStatus {
  switch (fiber.type) {
    // These have more to do than to update their attributes.
    case 'input':
    case 'textarea':
    case 'select':
    case 'option':
    case 'form':
      return AlwaysNeedsFiber;
  }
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
  if (isText(prevChildren) || isText(nextChildren)) {
    if (!isText(prevChildren) || !isText(nextChildren)) {
      return NeedsFiber;
    }
    didChildrenChange = prevChildren !== nextChildren;
  } else if (prevChildren !== nextChildren) {
    const status = updateChildren(fiber, nextChildren);
    if (status > UpdatedDirectly) {
      return status;
    }
    didChildrenChange = status === UpdatedDirectly;
  }
  // If something below it changed, it needs the next props as well. Otherwise, it
  // would look unchanged if the previous ones are rendered again.
  if (didChildrenChange || !hasSameAttributes(prevProps, nextProps)) {
    if (maySuspendCommit(fiber.type, nextProps)) {
      return AlwaysNeedsFiber;
    }
    updates.push(fiber, nextProps);
    return UpdatedDirectly;
  }
  return Unchanged;
}

function updateChildren(parent: Fiber, nextChildren: any): DirectUpdateStatus {
  const isList = isArray(nextChildren);
  const count = isList ? nextChildren.length : 1;
  let status: DirectUpdateStatus = Unchanged;
  let child = parent.child;
  for (let i = 0; i < count; i++) {
    const nextChild = isList ? nextChildren[i] : nextChildren;
    if (rendersNothing(nextChild)) {
      continue;
    }
    if (child === null || child.index !== i) {
      return NeedsFiber;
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
        updates.push(child, nextText);
        childStatus = UpdatedDirectly;
      }
    } else if (child.tag === HostComponent) {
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
      if (child.ref !== (nextRef !== undefined ? nextRef : null)) {
        return AlwaysNeedsFiber;
      }
      childStatus = updateElement(child, nextChild.props);
      if (childStatus > UpdatedDirectly) {
        return childStatus === NeedsFiber &&
          (child.mode & NeedsFiberMode) !== NoMode
          ? AlwaysNeedsFiber
          : childStatus;
      }
    } else {
      return AlwaysNeedsFiber;
    }
    if (childStatus === UpdatedDirectly) {
      status = UpdatedDirectly;
    }
    child = child.sibling;
  }
  return child === null ? status : NeedsFiber;
}

// If a child is an element or text that can be updated without a fiber, adds that
// to the list of the parent. The caller has made sure that it has the same type,
// key and ref.
export function updateDirectly(
  workInProgress: Fiber,
  child: Fiber,
  nextProps: any,
): 0 | 1 | 2 {
  const isFirst = !hasDirectUpdates(workInProgress);
  if (!isFirst) {
    updates = getDirectUpdates(workInProgress);
  } else if (updates.length !== 0) {
    // Something threw.
    updates = [];
  }
  const length = updates.length;
  let status: DirectUpdateStatus;
  if (child.tag === HostText) {
    status = UpdatedDirectly;
    updates.push(child, nextProps);
  } else {
    status = child.tag === HostComponent ? updateElement(child, nextProps) : 2;
  }
  if (status > UpdatedDirectly) {
    updates.length = length;
  }
  if (isFirst) {
    if (status === UpdatedDirectly) {
      setDirectUpdates(workInProgress, updates);
      workInProgress.flags |= HostUpdate;
      updates = [];
    }
  } else {
    updates = [];
  }
  return status === AlwaysNeedsFiber ? NeedsFiber : status;
}

export function clearDirectUpdates(workInProgress: Fiber): void {
  if (hasDirectUpdates(workInProgress)) {
    setDirectUpdates(workInProgress, null);
    workInProgress.flags &= ~HostUpdate;
  }
}

export function forEachDirectUpdate(
  finishedWork: Fiber,
  callback: (fiber: Fiber, nextProps: any) => void,
): void {
  if (hasDirectUpdates(finishedWork)) {
    const list = getDirectUpdates(finishedWork);
    for (let i = 0; i < list.length; i += 2) {
      callback(list[i], list[i + 1]);
    }
  }
}

function settleDirectUpdate(fiber: Fiber, nextProps: any): void {
  fiber.pendingProps = nextProps;
  fiber.memoizedProps = nextProps;
}

export function settleDirectUpdates(finishedWork: Fiber): void {
  forEachDirectUpdate(finishedWork, settleDirectUpdate);
  clearDirectUpdates(finishedWork);
}
