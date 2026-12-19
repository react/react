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

import {isDevToolsPresent} from './ReactFiberDevToolsHook';
import {HostUpdate, NoFlags} from './ReactFiberFlags';
import {NoMode, ProfileMode} from './ReactTypeOfMode';
import {
  ForwardRef,
  FunctionComponent,
  HostComponent,
  HostText,
  SimpleMemoComponent,
} from './ReactWorkTags';

// Most of what changes are elements without children, like a cell with a number.
// They have no state and no effects, so there's nothing to work on. All that a
// render has to remember are their next props. That's a list on the parent, with
// the permanent fiber of each one and its props, instead of a fiber with a begin
// and a complete phase. The parent updates them when it commits.

type LeafUpdates = Array<any>;

// Host components have no update queue, and function components no instance.
function getLeafUpdates(workInProgress: Fiber): LeafUpdates {
  return workInProgress.tag === HostComponent
    ? (workInProgress.updateQueue as any)
    : workInProgress.stateNode;
}

function setLeafUpdates(
  workInProgress: Fiber,
  updates: LeafUpdates | null,
): void {
  if (workInProgress.tag === HostComponent) {
    workInProgress.updateQueue = updates;
  } else {
    workInProgress.stateNode = updates;
  }
}

export function hasLeafUpdates(workInProgress: Fiber): boolean {
  return (
    enablePermanentTree &&
    (workInProgress.flags & HostUpdate) !== NoFlags &&
    canHaveLeafUpdates(workInProgress) &&
    getLeafUpdates(workInProgress) !== null
  );
}

export function canHaveLeafUpdates(parent: Fiber): boolean {
  switch (parent.tag) {
    case HostComponent:
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent:
      // These want to know about every element.
      return !isDevToolsPresent && (parent.mode & ProfileMode) === NoMode;
    default:
      return false;
  }
}

function isText(children: mixed): boolean {
  return typeof children === 'string' || typeof children === 'number';
}

// Whether the next props are all there is to know about the update of a child. The
// caller has made sure that it has the same type, key and ref.
export function isLeafUpdate(child: Fiber, nextProps: any): boolean {
  if (child.child !== null) {
    return false;
  }
  if (child.tag === HostText) {
    return true;
  }
  if (child.tag !== HostComponent || child.memoizedState !== null) {
    return false;
  }
  switch (child.type) {
    // These have more to do than to update their attributes.
    case 'input':
    case 'textarea':
    case 'select':
    case 'option':
    case 'form':
    case 'img':
      return false;
  }
  const prevProps: any = child.memoizedProps;
  // Otherwise, it may get children, or its text may have to be removed.
  return isText(prevProps.children) && isText(nextProps.children);
}

export function addLeafUpdate(
  workInProgress: Fiber,
  child: Fiber,
  nextProps: any,
): void {
  if (hasLeafUpdates(workInProgress)) {
    getLeafUpdates(workInProgress).push(child, nextProps);
  } else {
    setLeafUpdates(workInProgress, [child, nextProps]);
    workInProgress.flags |= HostUpdate;
  }
}

export function clearLeafUpdates(workInProgress: Fiber): void {
  if (hasLeafUpdates(workInProgress)) {
    setLeafUpdates(workInProgress, null);
    workInProgress.flags &= ~HostUpdate;
  }
}

export function forEachLeafUpdate(
  finishedWork: Fiber,
  callback: (leaf: Fiber, nextProps: any) => void,
): void {
  if (hasLeafUpdates(finishedWork)) {
    const updates = getLeafUpdates(finishedWork);
    for (let i = 0; i < updates.length; i += 2) {
      callback(updates[i], updates[i + 1]);
    }
  }
}

function settleLeaf(leaf: Fiber, nextProps: any): void {
  leaf.pendingProps = nextProps;
  leaf.memoizedProps = nextProps;
}

export function settleLeafUpdates(finishedWork: Fiber): void {
  forEachLeafUpdate(finishedWork, settleLeaf);
  clearLeafUpdates(finishedWork);
}
