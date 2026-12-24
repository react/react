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
import type {Flags} from './ReactFiberFlags';

import {enableProfilerTimer} from 'shared/ReactFeatureFlags';
import {REACT_ELEMENT_TYPE} from 'shared/ReactSymbols';

import {runWithFiberInDEV} from './ReactCurrentFiber';
import {
  mountChildFibers,
  resetChildReconcilerOnUnwind,
} from './ReactChildFiber';
import {isText} from './ReactFiberDirectUpdates';
import {createFiberFromElement, createFiberFromText} from './ReactFiber';
import {
  commitMutationEffectsOfMount,
  commitHostRemoveChild,
  insertDirectly,
} from './ReactFiberCommitHostEffects';
import {
  commitDirectDeletion,
  detachFiberAfterEffects,
} from './ReactFiberCommitWork';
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
import {
  NoFlags,
  Passive,
  Placement,
  Ref,
  RefStatic,
  StaticMask,
  Update,
} from './ReactFiberFlags';
import {getHostContext, getRootHostContainer} from './ReactFiberHostContext';
import {
  finishEarlyMount,
  forgetMounts,
  isEarlyRenderedType,
  keepMounts,
  mountEarly,
  takeMount,
} from './ReactFiberEarlyRender';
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
// If it's only made of elements, text and components, that's all there is to do. So it
// doesn't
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

export type RemovalKind = 0 | 1 | 2;
export const CannotRemove = 0;
export const CanRemove = 1;
export const CanRemoveWithEffects = 2;

// Whether something can be removed without a fiber around it, and whether something has
// to be told about it.
export function getRemovalKind(fiber: Fiber): RemovalKind {
  if ((fiber.lanes | fiber.childLanes) !== NoLanes) {
    // Its parents have to forget these updates.
    return CannotRemove;
  }
  let kind: RemovalKind =
    fiber.ref !== null || (fiber.flags & StaticMask) !== NoFlags
      ? CanRemoveWithEffects
      : CanRemove;
  switch (fiber.tag) {
    case HostText:
    case MemoComponent:
    case ContextProvider:
      break;
    case Fragment:
      if (fiber.ref !== null) {
        return CannotRemove;
      }
      break;
    case HostComponent:
      if (fiber.memoizedState !== null) {
        return CannotRemove;
      }
      break;
    case FunctionComponent:
    case SimpleMemoComponent:
    case ForwardRef:
      if (hasEffects(fiber)) {
        kind = CanRemoveWithEffects;
      }
      break;
    case ClassComponent:
      kind = CanRemoveWithEffects;
      break;
    default:
      return CannotRemove;
  }
  let child = fiber.child;
  while (child !== null) {
    const childKind = getRemovalKind(child);
    if (childKind === CannotRemove) {
      return CannotRemove;
    }
    if (childKind === CanRemoveWithEffects) {
      kind = CanRemoveWithEffects;
    }
    child = child.sibling;
  }
  return kind;
}

export function getFlagsOfTree(fiber: Fiber): Flags {
  return fiber.flags | fiber.subtreeFlags;
}

// Whether adding or removing any of these runs an effect or changes a ref.
export function haveEffects(changes: ChildChanges): boolean {
  for (let i = 0; i < changes.length; i++) {
    const fiber = changes[i];
    if (
      fiber !== null &&
      (i % 2 === 0
        ? getRemovalKind(fiber) === CanRemoveWithEffects
        : (getFlagsOfTree(fiber) & (Update | Passive | Ref)) !== NoFlags)
    ) {
      return true;
    }
  }
  return false;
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
    if (child.tag === Fragment || isEarlyRenderedType(child)) {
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
  let node = fiber.child;
  let subtreeFlags: Flags = NoFlags;
  while (node !== null) {
    subtreeFlags |= getFlagsOfTree(node);
    node = node.sibling;
  }
  fiber.subtreeFlags = subtreeFlags;
  if (enableProfilerTimer && (fiber.mode & ProfileMode) !== NoMode) {
    const ownDuration = isEarlyRenderedType(fiber)
      ? (fiber.selfBaseDuration as any)
      : 0;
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
  if (!isEarlyRenderedType(fiber)) {
    fiber.flags = NoFlags;
  }
  if (fiber.ref !== null) {
    if (fiber.tag === HostComponent) {
      fiber.flags = Ref | RefStatic;
    } else if (fiber.tag !== ClassComponent) {
      return false;
    }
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
    case ClassComponent:
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent:
    case MemoComponent: {
      const render = mountEarly(fiber, renderLanes);
      if (fiber.ref !== null) {
        fiber.flags |= Ref | RefStatic;
      }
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
  if (isText(nextChild)) {
    // eslint-disable-next-line react-internal/safe-string-coercion
    fiber = createFiberFromText('' + nextChild, parent.mode, NoLanes);
  } else if (
    nextChild.$$typeof === REACT_ELEMENT_TYPE &&
    (typeof nextChild.type === 'string' || canRenderNow) &&
    (!__DEV__ || nextChild._debugInfo == null)
  ) {
    fiber =
      takeMount(nextChild, parent.mode, NoLanes) ||
      createFiberFromElement(nextChild, parent.mode, NoLanes);
    const ref = nextChild.props.ref;
    fiber.ref = ref !== undefined ? ref : null;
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
    // It may still have the promises that it unwrapped, for a next attempt. But the one
    // that comes next is for something else.
    resetChildReconcilerOnUnwind();
    keepMounts(fiber);
    return null;
  }
  return fiber;
}

function finishMount(fiber: Fiber): void {
  finishEarlyMount(fiber);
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
      if (getRemovalKind(removed) === CanRemove) {
        removeHostNodes(parent, removed, hostParent);
      } else {
        // It has effects, or got an update since it rendered.
        commitDirectDeletion(removed, parent);
      }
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
      const flags = getFlagsOfTree(added);
      if ((flags & Update) !== NoFlags) {
        commitMutationEffectsOfMount(added);
      }
      if ((flags & StaticMask) !== NoFlags) {
        let node: Fiber | null = parent;
        while (node !== null && node !== parentWithFiber) {
          node.subtreeFlags |= flags & StaticMask;
          node = node.return;
        }
      }
      insertDirectly(added, parent, hostParent);
      added.flags &= ~Placement;
    }
  }
}
