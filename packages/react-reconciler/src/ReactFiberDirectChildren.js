/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';
import type {Container, HostContext, Instance} from './ReactFiberConfig';
import type {FunctionComponentUpdateQueue} from './ReactFiberHooks';
import type {Lanes} from './ReactFiberLane';

import {enableProfilerTimer} from 'shared/ReactFeatureFlags';
import {REACT_ELEMENT_TYPE} from 'shared/ReactSymbols';

import {runWithFiberInDEV} from './ReactCurrentFiber';
import {mountChildFibers} from './ReactChildFiber';
import {createFiberFromElement, createFiberFromText} from './ReactFiber';
import {
  commitHostRemoveChild,
  insertDirectly,
} from './ReactFiberCommitHostEffects';
import {detachFiberAfterEffects} from './ReactFiberCommitWork';
import {
  appendInitialChild,
  createInstance,
  createTextInstance,
  finalizeInitialChildren,
  getChildHostContext,
  isHostHoistableType,
  maySuspendCommit,
  shouldSetTextContent,
  supportsResources,
} from './ReactFiberConfig';
import {NoFlags, Placement, StaticMask} from './ReactFiberFlags';
import {getHostContext, getRootHostContainer} from './ReactFiberHostContext';
import {forgetMounts, keepMounts, mountEarly} from './ReactFiberEarlyRender';
import {NoLanes} from './ReactFiberLane';
import {NoMode, ProfileMode} from './ReactTypeOfMode';
import {
  ClassComponent,
  ContextProvider,
  ForwardRef,
  Fragment,
  FunctionComponent,
  HostComponent,
  HostText,
  MemoComponent,
  OffscreenComponent,
  SimpleMemoComponent,
  SuspenseComponent,
} from './ReactWorkTags';

// Things like `{isOpen ? <b>open</b> : null}` add or remove an element in an update.
// If it's only made of elements, text and components without effects, that's all there
// is to do. So it doesn't
// need fibers for the elements around it. The new ones are created while comparing,
// and added to the permanent tree and the page when that commits.

// What changed in the children of an element, in their order: the child that was
// removed, or null, and the one that was added, or null.
export type ChildChanges = Array<Fiber | null>;

// The element that has the DOM nodes of these children. It has to be inside of the one
// with the list. Everything in there is in the permanent tree, so that's where to find
// what comes after them. Further up, this commit may have changed it.
export function getHostParentInList(
  parent: Fiber,
  parentWithFiber: Fiber | null,
): Fiber | null {
  let node: Fiber | null = parent;
  while (node !== null && node !== parentWithFiber) {
    switch (node.tag) {
      case HostComponent:
        return node;
      case FunctionComponent:
      case SimpleMemoComponent:
      case MemoComponent:
      case ForwardRef:
      case ClassComponent:
      case Fragment:
      case ContextProvider:
      case SuspenseComponent:
      case OffscreenComponent:
        node = node.return;
        break;
      default:
        return null;
    }
  }
  return null;
}

function hasEffects(fiber: Fiber): boolean {
  const updateQueue: FunctionComponentUpdateQueue | null =
    fiber.updateQueue as any;
  return updateQueue !== null && updateQueue.lastEffect !== null;
}

// Whether nothing has to be told that this is removed.
export function canRemoveDirectly(fiber: Fiber): boolean {
  if (fiber.ref !== null || (fiber.flags & StaticMask) !== NoFlags) {
    return false;
  }
  switch (fiber.tag) {
    case HostText:
    case Fragment:
      break;
    case HostComponent:
      if (fiber.memoizedState !== null) {
        return false;
      }
      break;
    case FunctionComponent:
    case SimpleMemoComponent:
      if (hasEffects(fiber)) {
        return false;
      }
      break;
    default:
      return false;
  }
  let child = fiber.child;
  while (child !== null) {
    if (!canRemoveDirectly(child)) {
      return false;
    }
    child = child.sibling;
  }
  return true;
}

// The host context inside of an element that has no fiber in this render. The stack
// only has the one of the parent that does.
function getHostContextInside(
  element: Fiber,
  parentWithFiber: Fiber,
): HostContext {
  const types = [];
  let node: Fiber | null = element;
  while (node !== null && node !== parentWithFiber) {
    if (node.tag === HostComponent) {
      types.push(node.type);
    }
    node = node.return;
  }
  let context = getHostContext();
  while (types.length > 0) {
    context = getChildHostContext(context, types.pop() as any);
  }
  return context;
}

function appendToInstance(instance: Instance, node: Fiber | null): void {
  let child = node;
  while (child !== null) {
    if (child.tag === Fragment || child.tag === FunctionComponent) {
      appendToInstance(instance, child.child);
    } else {
      appendInitialChild(instance, child.stateNode);
    }
    child = child.sibling;
  }
}

// Creates the children and instances of a new fiber. Returns false if it's made of
// anything else than elements and text.
function mount(
  fiber: Fiber,
  hostContext: HostContext,
  container: Container,
  renderLanes: Lanes,
): boolean {
  if (!mountNode(fiber, hostContext, container, renderLanes)) {
    return false;
  }
  if (enableProfilerTimer && (fiber.mode & ProfileMode) !== NoMode) {
    const ownDuration =
      fiber.tag === FunctionComponent ? (fiber.selfBaseDuration as any) : 0;
    let duration = ownDuration;
    let child = fiber.child;
    while (child !== null) {
      duration += child.actualDuration as any;
      child = child.sibling;
    }
    fiber.actualDuration = fiber.treeBaseDuration = duration;
  }
  return true;
}

function mountNode(
  fiber: Fiber,
  hostContext: HostContext,
  container: Container,
  renderLanes: Lanes,
): boolean {
  const props = fiber.pendingProps;
  fiber.memoizedProps = props;
  fiber.flags = NoFlags;
  if (fiber.ref !== null) {
    return false;
  }
  switch (fiber.tag) {
    case HostText:
      fiber.stateNode = createTextInstance(
        props,
        container,
        hostContext,
        fiber,
      );
      return true;
    case Fragment:
      return mountChildren(fiber, props, hostContext, container, renderLanes);
    case FunctionComponent: {
      const render = mountEarly(fiber, renderLanes);
      return (
        render !== null &&
        mountChildren(
          fiber,
          render.children,
          hostContext,
          container,
          renderLanes,
        )
      );
    }
    case HostComponent: {
      const type = fiber.type;
      if (
        // Its tag comes from the host context of the closest parent with a fiber. But
        // in here, it can be one that's hoisted, like a title in a foreignObject.
        (supportsResources && isHostHoistableType(type, props, hostContext)) ||
        maySuspendCommit(type, props) ||
        (!shouldSetTextContent(type, props) &&
          !mountChildren(
            fiber,
            props.children,
            getChildHostContext(hostContext, type),
            container,
            renderLanes,
          ))
      ) {
        return false;
      }
      const instance = createInstance(
        type,
        props,
        container,
        hostContext,
        fiber,
      );
      appendToInstance(instance, fiber.child);
      fiber.stateNode = instance;
      // If this is true, there's more to do when it commits, like to focus it.
      return !finalizeInitialChildren(instance, type, props, hostContext);
    }
    default:
      return false;
  }
}

function mountChildren(
  fiber: Fiber,
  children: any,
  hostContext: HostContext,
  container: Container,
  renderLanes: Lanes,
): boolean {
  let child = mountChildFibers(fiber, null, children, NoLanes);
  fiber.child = child;
  while (child !== null) {
    if (
      !(__DEV__
        ? runWithFiberInDEV(
            child,
            mount,
            child,
            hostContext,
            container,
            renderLanes,
          )
        : mount(child, hostContext, container, renderLanes))
    ) {
      return false;
    }
    child = child.sibling;
  }
  return true;
}

// Returns null if it needs more than that.
export function createDirectly(
  parent: Fiber,
  nextChild: any,
  index: number,
  parentWithFiber: Fiber,
  renderLanes: Lanes,
  // Components have to wait if one before them does, so that they render in order.
  canRenderNow: boolean,
): Fiber | null {
  let fiber;
  if (typeof nextChild !== 'object') {
    // It's a string or a number.
    // eslint-disable-next-line react-internal/safe-string-coercion
    fiber = createFiberFromText('' + nextChild, parent.mode, NoLanes);
  } else if (
    nextChild.$$typeof === REACT_ELEMENT_TYPE &&
    (typeof nextChild.type === 'string' || canRenderNow) &&
    nextChild.props.ref === undefined &&
    (!__DEV__ || nextChild._debugInfo == null)
  ) {
    fiber = createFiberFromElement(nextChild, parent.mode, NoLanes);
  } else {
    return null;
  }
  fiber.return = parent;
  fiber.index = index;
  const hostContext = getHostContextInside(parent, parentWithFiber);
  const container = getRootHostContainer();
  let didMount = false;
  try {
    didMount = __DEV__
      ? runWithFiberInDEV(
          fiber,
          mount,
          fiber,
          hostContext,
          container,
          renderLanes,
        )
      : mount(fiber, hostContext, container, renderLanes);
  } catch {
    // It throws again when it renders with a fiber.
  }
  if (!didMount) {
    keepMounts(fiber);
    return null;
  }
  return fiber;
}

// What it rendered with isn't needed anymore.
function finishMount(fiber: Fiber): void {
  if (fiber.tag === FunctionComponent) {
    fiber.stateNode = null;
  }
  let child = fiber.child;
  while (child !== null) {
    finishMount(child);
    child = child.sibling;
  }
}

function removeHostNodes(parent: Fiber, fiber: Fiber, hostParent: Fiber): void {
  if (fiber.tag === HostComponent || fiber.tag === HostText) {
    commitHostRemoveChild(fiber, parent, hostParent.stateNode, fiber.stateNode);
    return;
  }
  let child = fiber.child;
  while (child !== null) {
    removeHostNodes(parent, child, hostParent);
    child = child.sibling;
  }
}

function detachTree(fiber: Fiber): void {
  let child = fiber.child;
  while (child !== null) {
    const sibling = child.sibling;
    detachTree(child);
    child = sibling;
  }
  detachFiberAfterEffects(fiber);
}

// DevTools looks at what was removed when it's told about the commit.
const removedTrees: Array<Fiber> = [];

// Called after everything has seen the commit.
export function detachRemovedTrees(): void {
  forgetMounts();
  while (removedTrees.length > 0) {
    detachTree(removedTrees.pop() as any);
  }
}

// How much longer it takes to render everything with these changes.
export function getDurationOfChanges(changes: ChildChanges): number {
  let duration = 0;
  for (let i = 0; i < changes.length; i++) {
    const fiber = changes[i];
    if (fiber !== null) {
      const ownDuration: number = fiber.treeBaseDuration as any;
      duration += i % 2 === 0 ? -ownDuration : ownDuration;
    }
  }
  return duration;
}

export function commitChildChanges(
  parent: Fiber,
  changes: ChildChanges,
  parentWithFiber: Fiber | null,
): void {
  const hostParent: Fiber = getHostParentInList(parent, parentWithFiber) as any;
  // Both are in the order of the children, so this goes through them once.
  let previous: Fiber | null = null;
  let child = parent.child;
  for (let i = 0; i < changes.length; i += 2) {
    const removed = changes[i];
    const added = changes[i + 1];
    const index = ((removed || added) as any as Fiber).index;
    while (child !== null && child.index < index) {
      previous = child;
      child = child.sibling;
    }
    if (removed !== null) {
      child = removed.sibling;
      removeHostNodes(parent, removed, hostParent);
      removedTrees.push(removed);
    }
    let next = child;
    if (added !== null) {
      added.sibling = child;
      // So that it isn't used as the sibling of another one that's added.
      added.flags |= Placement;
      next = added;
    }
    if (previous === null) {
      parent.child = next;
    } else {
      previous.sibling = next;
    }
    if (added !== null) {
      previous = added;
    }
  }
  if (enableProfilerTimer && (parent.mode & ProfileMode) !== NoMode) {
    const difference = getDurationOfChanges(changes);
    let node: Fiber | null = parent;
    while (node !== null && node !== parentWithFiber) {
      (node as any).treeBaseDuration += difference;
      node = node.return;
    }
  }
  for (let i = 1; i < changes.length; i += 2) {
    const added = changes[i];
    if (added !== null) {
      finishMount(added);
      insertDirectly(added, parent, hostParent);
      added.flags &= ~Placement;
    }
  }
}
