/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from 'react-reconciler/src/ReactInternalTypes';

import {getInstanceFromNode} from './ReactDOMComponentTree';
import {disableCommentsAsDOMContainers} from 'shared/ReactFeatureFlags';
import {findCurrentFiberUsingSlowPath} from 'react-reconciler/src/ReactFiberTreeReflection';
import {
  HostComponent,
  HostHoistable,
  HostPortal,
  HostRoot,
  HostSingleton,
  HostText,
  SuspenseComponent,
} from 'react-reconciler/src/ReactWorkTags';
import {
  COMMENT_NODE,
  DOCUMENT_NODE,
  ELEMENT_NODE,
  TEXT_NODE,
} from './HTMLNodeType';

type ExpectedDOMChildMutations = {
  added: Set<Node>,
  removed: Set<Node>,
};

type ExternalChildListMutation = {
  target: Node,
  addedNodes: Array<Node>,
  removedNodes: Array<Node>,
  previousSibling: Node | null,
  nextSibling: Node | null,
};

type ExternalDOMMutationObserver = {
  rootNode: Node,
  observer: MutationObserver,
  roots: Set<Node>,
  portalContainersByRoot: WeakMap<Node, Set<Node>>,
  expectedChildMutations: WeakMap<Node, ExpectedDOMChildMutations>,
  isFlushing: boolean,
};

export const supportsExternalDOMMutationObserver: boolean =
  typeof MutationObserver === 'function';

const observersByParent: WeakMap<Node, ExternalDOMMutationObserver> =
  new WeakMap();
const observersByRoot: WeakMap<
  Node,
  Set<ExternalDOMMutationObserver>,
> = new WeakMap();
const textNodeStandIns: WeakMap<Text, Element> = new WeakMap();
const standInTextNodes: WeakMap<Element, Text> = new WeakMap();
const standInDisplay: WeakMap<Element, {display: string, priority: string}> =
  new WeakMap();
const pendingPortalCleanups: WeakMap<Node, Set<Node>> = new WeakMap();

function getParentNodeFromContainer(container: Node): Node | null {
  if (container.nodeType === DOCUMENT_NODE) {
    return (container as any as Document).body;
  }
  if (!disableCommentsAsDOMContainers && container.nodeType === COMMENT_NODE) {
    return container.parentNode || null;
  }
  if ((container as any).nodeName === 'HTML') {
    return (container as any as HTMLElement).ownerDocument.body;
  }
  return container;
}

function getHostRootForFiber(fiber: Fiber): Fiber | null {
  let node: Fiber | null = fiber;
  while (node !== null && node.tag !== HostRoot) {
    node = node.return;
  }
  return node;
}

function getHostParentNodeForFiber(fiber: Fiber): Node | null {
  let node: Fiber | null = fiber;
  while (node !== null) {
    switch (node.tag) {
      case HostRoot:
      case HostPortal:
        return getParentNodeFromContainer(node.stateNode.containerInfo);
      case HostComponent:
      case HostHoistable:
      case HostSingleton:
        return node.stateNode;
    }
    node = node.return;
  }
  return null;
}

function isInContentEditableTree(fiber: Fiber): boolean {
  let node: Fiber | null = fiber.return;
  while (node !== null) {
    if (node.tag === HostComponent) {
      const value = (node.memoizedProps as any).contentEditable;
      if (value === true || value === '') {
        return true;
      }
      if (value === false || value === 'false') {
        return false;
      }
      if (typeof value === 'string') {
        const normalizedValue = value.toLowerCase();
        if (
          normalizedValue === 'true' ||
          normalizedValue === 'plaintext-only'
        ) {
          return true;
        }
      }
    }
    if (node.tag === HostRoot || node.tag === HostPortal) {
      break;
    }
    node = node.return;
  }
  return false;
}

function isInContentEditableDOMTree(parent: Node): boolean {
  let node: Node | null = parent;
  while (node !== null) {
    if (node.nodeType === ELEMENT_NODE) {
      const value = (node as any as Element).getAttribute('contenteditable');
      if (value != null) {
        const normalizedValue = value.toLowerCase();
        if (
          normalizedValue === '' ||
          normalizedValue === 'true' ||
          normalizedValue === 'plaintext-only'
        ) {
          return true;
        }
        if (normalizedValue === 'false') {
          return false;
        }
      }
    }
    node = node.parentNode || null;
  }
  return false;
}

function isInDehydratedTree(fiber: Fiber): boolean {
  let node: Fiber | null = fiber;
  while (node !== null) {
    if (node.tag === HostRoot) {
      const rootState = node.memoizedState as any;
      if (rootState !== null && rootState.isDehydrated) {
        return true;
      }
    } else if (node.tag === SuspenseComponent) {
      const suspenseState = node.memoizedState as any;
      if (suspenseState !== null && suspenseState.dehydrated !== null) {
        return true;
      }
    }
    node = node.return;
  }
  return false;
}

function getCurrentHostFiber(node: Node, parent: Node): Fiber | null {
  if (node.nodeType !== TEXT_NODE) {
    return null;
  }
  const fiber = getInstanceFromNode(node);
  if (fiber === null) {
    return null;
  }
  const currentFiber = findCurrentFiberUsingSlowPath(fiber);
  if (
    currentFiber === null ||
    currentFiber.tag !== HostText ||
    currentFiber.stateNode !== node ||
    currentFiber.return === null ||
    getHostParentNodeForFiber(currentFiber.return) !== parent ||
    isInContentEditableTree(currentFiber) ||
    isInContentEditableDOMTree(parent) ||
    isInDehydratedTree(currentFiber)
  ) {
    return null;
  }
  return currentFiber;
}

function getOwnerDocument(node: Node): Document | null {
  return node.nodeType === DOCUMENT_NODE
    ? (node as any as Document)
    : node.ownerDocument;
}

function ensureExternalMutationObserver(
  parent: Node,
  rootContainer: Node,
): ExternalDOMMutationObserver {
  let controller = observersByParent.get(parent);
  if (controller === undefined) {
    const ownerDocument = getOwnerDocument(parent);
    const Observer =
      ownerDocument !== null &&
      ownerDocument.defaultView !== null &&
      typeof ownerDocument.defaultView.MutationObserver === 'function'
        ? ownerDocument.defaultView.MutationObserver
        : MutationObserver;
    const newController: ExternalDOMMutationObserver = {
      rootNode: parent,
      observer: null as any,
      roots: new Set(),
      portalContainersByRoot: new WeakMap(),
      expectedChildMutations: new WeakMap(),
      isFlushing: false,
    };
    newController.observer = new Observer(records => {
      flushExternalMutationRecords(newController, records);
    });
    newController.observer.observe(parent, {childList: true, subtree: true});
    observersByParent.set(parent, newController);
    controller = newController;
  }

  addExternalMutationObserverToRoot(controller, rootContainer);
  return controller;
}

function addExternalMutationObserverToRoot(
  controller: ExternalDOMMutationObserver,
  rootContainer: Node,
): void {
  let controllers = observersByRoot.get(rootContainer);
  if (controllers === undefined) {
    controllers = new Set();
    observersByRoot.set(rootContainer, controllers);
  }
  controllers.add(controller);
  controller.roots.add(rootContainer);
}

function trackPortalContainerForRoot(
  controller: ExternalDOMMutationObserver,
  rootContainer: Node,
  portalContainer: Node,
): void {
  let portalContainers = controller.portalContainersByRoot.get(rootContainer);
  if (portalContainers === undefined) {
    portalContainers = new Set();
    controller.portalContainersByRoot.set(rootContainer, portalContainers);
  }
  portalContainers.add(portalContainer);
}

export function trackExternalMutationRoot(containerInfo: Node): void {
  if (!supportsExternalDOMMutationObserver) {
    return;
  }
  const parent = getParentNodeFromContainer(containerInfo);
  if (parent !== null) {
    ensureExternalMutationObserver(parent, containerInfo);
  }
}

export function trackExternalMutationPortal(portalFiber: Fiber): void {
  if (!supportsExternalDOMMutationObserver) {
    return;
  }
  const rootFiber = getHostRootForFiber(portalFiber);
  if (rootFiber === null) {
    return;
  }
  const rootContainer: Node = rootFiber.stateNode.containerInfo;
  const rootParent = getParentNodeFromContainer(rootContainer);
  const portalContainer: Node = portalFiber.stateNode.containerInfo;
  const portalParent = getParentNodeFromContainer(portalContainer);
  if (portalParent === null || portalParent === rootParent) {
    return;
  }

  if (rootParent !== null && (rootParent as any).contains(portalParent)) {
    // The root observer covers this portal container unless a nested root has
    // a closer observer that owns mutations in the target subtree.
    const nestedController = getObserverForNode(portalParent);
    if (nestedController === null || nestedController.rootNode === rootParent) {
      return;
    }
    addExternalMutationObserverToRoot(nestedController, rootContainer);
    trackPortalContainerForRoot(
      nestedController,
      rootContainer,
      portalContainer,
    );
    return;
  }
  const controller = ensureExternalMutationObserver(
    portalParent,
    rootContainer,
  );
  trackPortalContainerForRoot(controller, rootContainer, portalContainer);
}

function releaseExternalMutationObserverFromRoot(
  rootContainer: Node,
  controller: ExternalDOMMutationObserver,
): void {
  controller.roots.delete(rootContainer);
  controller.portalContainersByRoot.delete(rootContainer);
  const controllers = observersByRoot.get(rootContainer);
  if (controllers !== undefined) {
    controllers.delete(controller);
    if (controllers.size === 0) {
      observersByRoot.delete(rootContainer);
    }
  }
  if (controller.roots.size === 0) {
    controller.observer.disconnect();
    observersByParent.delete(controller.rootNode);
  }
}

export function releaseExternalMutationRoot(rootContainer: Node): void {
  const controllers = observersByRoot.get(rootContainer);
  if (controllers === undefined) {
    return;
  }
  Array.from(controllers).forEach(controller => {
    releaseExternalMutationObserverFromRoot(rootContainer, controller);
  });
}

function rootUsesPortalContainer(
  rootContainer: Node,
  portalContainer: Node,
): boolean {
  const rootFiber = getInstanceFromNode(rootContainer);
  if (rootFiber === null) {
    return false;
  }
  const currentRoot = findCurrentFiberUsingSlowPath(rootFiber);
  if (currentRoot === null || currentRoot.tag !== HostRoot) {
    return false;
  }
  const stack = [currentRoot];
  while (stack.length > 0) {
    const fiber = stack.pop();
    if (fiber === undefined) {
      continue;
    }
    if (
      fiber.tag === HostPortal &&
      fiber.stateNode.containerInfo === portalContainer
    ) {
      return true;
    }
    let child = fiber.child;
    while (child !== null) {
      stack.push(child);
      child = child.sibling;
    }
  }
  return false;
}

export function untrackExternalMutationPortal(portalFiber: Fiber): void {
  if (!supportsExternalDOMMutationObserver) {
    return;
  }
  const rootFiber = getHostRootForFiber(portalFiber);
  if (rootFiber === null) {
    return;
  }
  const rootContainer: Node = rootFiber.stateNode.containerInfo;
  const portalContainer: Node = portalFiber.stateNode.containerInfo;
  let pending = pendingPortalCleanups.get(rootContainer);
  if (pending === undefined) {
    pending = new Set();
    pendingPortalCleanups.set(rootContainer, pending);
  }
  pending.add(portalContainer);
  Promise.resolve().then(() => {
    const portalContainers = pendingPortalCleanups.get(rootContainer);
    if (portalContainers === undefined) {
      return;
    }
    pendingPortalCleanups.delete(rootContainer);
    portalContainers.forEach(container => {
      if (rootUsesPortalContainer(rootContainer, container)) {
        return;
      }
      const controllers = observersByRoot.get(rootContainer);
      if (controllers !== undefined) {
        Array.from(controllers).forEach(controller => {
          const trackedContainers =
            controller.portalContainersByRoot.get(rootContainer);
          if (trackedContainers !== undefined) {
            trackedContainers.delete(container);
            if (trackedContainers.size === 0) {
              releaseExternalMutationObserverFromRoot(
                rootContainer,
                controller,
              );
            }
          }
        });
      }
    });
  });
}

function getExpectedChildMutations(
  controller: ExternalDOMMutationObserver,
  parent: Node,
): ExpectedDOMChildMutations {
  let mutations = controller.expectedChildMutations.get(parent);
  if (mutations === undefined) {
    mutations = {added: new Set(), removed: new Set()};
    controller.expectedChildMutations.set(parent, mutations);
  }
  return mutations;
}

export function markExpectedDOMChildMutation(
  parent: Node,
  child: Node,
  isAdded: boolean,
): void {
  if (!supportsExternalDOMMutationObserver) {
    return;
  }
  let ancestor: Node | null = parent;
  while (ancestor !== null) {
    const controller = observersByParent.get(ancestor);
    if (controller !== undefined) {
      const mutations = getExpectedChildMutations(controller, parent);
      (isAdded ? mutations.added : mutations.removed).add(child);
    }
    ancestor = ancestor.parentNode || null;
  }
}

function getObserverForNode(node: Node): ExternalDOMMutationObserver | null {
  let parent: Node | null = node;
  while (parent !== null) {
    const controller = observersByParent.get(parent);
    if (controller !== undefined) {
      return controller;
    }
    parent = parent.parentNode || null;
  }
  return null;
}

export function markExpectedDOMInsertion(parent: Node, child: Node): void {
  const oldParent = child.parentNode;
  if (oldParent != null) {
    markExpectedDOMChildMutation(oldParent, child, false);
  }
  markExpectedDOMChildMutation(parent, child, true);
}

function isExpectedMutationForNode(
  controller: ExternalDOMMutationObserver,
  parent: Node,
  child: Node,
  isAdded: boolean,
): boolean {
  const mutations = controller.expectedChildMutations.get(parent);
  return (
    mutations !== undefined &&
    (isAdded ? mutations.added : mutations.removed).has(child)
  );
}

function consumeExpectedMutations(
  controller: ExternalDOMMutationObserver,
  records: Array<MutationRecord>,
): void {
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (record.type !== 'childList') {
      continue;
    }
    const mutations = controller.expectedChildMutations.get(record.target);
    if (mutations === undefined) {
      continue;
    }
    for (let j = 0; j < record.addedNodes.length; j++) {
      mutations.added.delete(record.addedNodes[j]);
    }
    for (let j = 0; j < record.removedNodes.length; j++) {
      mutations.removed.delete(record.removedNodes[j]);
    }
    if (mutations.added.size === 0 && mutations.removed.size === 0) {
      controller.expectedChildMutations.delete(record.target);
    }
  }
}

function getExternalChildListMutations(
  controller: ExternalDOMMutationObserver,
  records: Array<MutationRecord>,
): Array<ExternalChildListMutation> {
  const externalRecords: Array<ExternalChildListMutation> = [];
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (record.type !== 'childList') {
      continue;
    }
    // Ancestor observers also receive mutations from nested roots. Let the
    // closest observer recover each mutation once, at the owning root boundary.
    if (getObserverForNode(record.target) !== controller) {
      continue;
    }
    const addedNodes: Array<Node> = [];
    const removedNodes: Array<Node> = [];
    for (let j = 0; j < record.addedNodes.length; j++) {
      const node = record.addedNodes[j];
      if (!isExpectedMutationForNode(controller, record.target, node, true)) {
        addedNodes.push(node);
      }
    }
    for (let j = 0; j < record.removedNodes.length; j++) {
      const node = record.removedNodes[j];
      if (!isExpectedMutationForNode(controller, record.target, node, false)) {
        removedNodes.push(node);
      }
    }
    if (addedNodes.length > 0 || removedNodes.length > 0) {
      externalRecords.push({
        target: record.target,
        addedNodes,
        removedNodes,
        previousSibling: record.previousSibling || null,
        nextSibling: record.nextSibling || null,
      });
    }
  }
  return externalRecords;
}

function isGoogleTranslateStandIn(node: Node): boolean {
  if (node.nodeType !== ELEMENT_NODE) {
    return false;
  }
  const element = node as any as Element;
  const inner = element.firstElementChild;
  return (
    element.localName === 'font' && inner != null && inner.localName === 'font'
  );
}

function addTranslateCandidate(
  candidates: Map<Node, Map<Text, Set<Element>>>,
  parent: Node,
  textNode: Text,
  standIn: Element,
): void {
  let byText = candidates.get(parent);
  if (byText === undefined) {
    byText = new Map();
    candidates.set(parent, byText);
  }
  let standIns = byText.get(textNode);
  if (standIns === undefined) {
    standIns = new Set();
    byText.set(textNode, standIns);
  }
  standIns.add(standIn);
}

function recognizeGoogleTranslateMutations(
  records: Array<ExternalChildListMutation>,
): void {
  const candidates: Map<Node, Map<Text, Set<Element>>> = new Map();
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    for (let j = 0; j < record.addedNodes.length; j++) {
      const addedNode = record.addedNodes[j];
      if (
        isGoogleTranslateStandIn(addedNode) &&
        record.nextSibling !== null &&
        record.nextSibling.nodeType === TEXT_NODE
      ) {
        addTranslateCandidate(
          candidates,
          record.target,
          record.nextSibling as any as Text,
          addedNode as any as Element,
        );
      }
    }
    if (record.removedNodes.length === 1 && record.addedNodes.length === 1) {
      const removedNode = record.removedNodes[0];
      const addedNode = record.addedNodes[0];
      if (
        removedNode.nodeType === TEXT_NODE &&
        isGoogleTranslateStandIn(addedNode)
      ) {
        addTranslateCandidate(
          candidates,
          record.target,
          removedNode as any as Text,
          addedNode as any as Element,
        );
      }
    }
  }

  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    const byText = candidates.get(record.target);
    if (byText === undefined) {
      continue;
    }
    for (let j = 0; j < record.removedNodes.length; j++) {
      const node = record.removedNodes[j];
      if (node.nodeType !== TEXT_NODE) {
        continue;
      }
      const textNode = node as any as Text;
      const standIns = byText.get(textNode);
      if (standIns === undefined || standIns.size !== 1) {
        continue;
      }
      const standIn = standIns.values().next().value;
      if (
        standIn == null ||
        standIn.parentNode !== record.target ||
        getCurrentHostFiber(textNode, record.target) === null
      ) {
        continue;
      }
      const existingStandIn = textNodeStandIns.get(textNode);
      if (existingStandIn !== undefined && existingStandIn !== standIn) {
        continue;
      }
      textNodeStandIns.set(textNode, standIn);
      standInTextNodes.set(standIn, textNode);
    }
  }
}

function restoreNodeAtMutationPosition(
  parent: Node,
  node: Node,
  previousSibling: Node | null,
  nextSibling: Node | null,
  removedInBatch: Set<Node>,
  addedInBatch: Set<Node>,
): void {
  let before: Node | null = null;
  if (nextSibling !== null && nextSibling.parentNode === parent) {
    before = nextSibling;
  } else if (
    previousSibling !== null &&
    previousSibling.parentNode === parent
  ) {
    before = previousSibling.nextSibling || null;
  } else if (previousSibling === null && nextSibling === null) {
    let child: Node | null = parent.firstChild || null;
    while (child !== null) {
      if (addedInBatch.has(child)) {
        before = child;
        break;
      }
      if (removedInBatch.has(child)) {
        child = child.nextSibling || null;
        continue;
      }
      throw new Error(
        'React could not safely recover a text node after an external DOM mutation.',
      );
    }
    if (child === null) {
      before = parent.firstChild || null;
    }
  } else {
    throw new Error(
      'React could not safely recover a text node after an external DOM mutation.',
    );
  }

  if (node.parentNode === parent && node.nextSibling === before) {
    return;
  }
  markExpectedDOMInsertion(parent, node);
  parent.insertBefore(node, before);
}

function flushExternalMutationRecords(
  controller: ExternalDOMMutationObserver,
  records: Array<MutationRecord>,
): void {
  if (controller.isFlushing) {
    return;
  }
  controller.isFlushing = true;
  try {
    let pendingRecords = records;
    let attempts = 0;
    while (pendingRecords.length > 0 && attempts < 10) {
      attempts++;
      const externalRecords = getExternalChildListMutations(
        controller,
        pendingRecords,
      );
      // Consume React's own mutations before recovery creates more records for
      // the same node. Otherwise a move can consume the recovery's markers.
      consumeExpectedMutations(controller, pendingRecords);
      recognizeGoogleTranslateMutations(externalRecords);

      if (externalRecords.length === 0) {
        pendingRecords = controller.observer.takeRecords();
        continue;
      }

      const removedInBatch: Set<Node> = new Set();
      const addedInBatchByParent: Map<Node, Set<Node>> = new Map();
      for (let i = 0; i < externalRecords.length; i++) {
        const record = externalRecords[i];
        for (let j = 0; j < record.removedNodes.length; j++) {
          removedInBatch.add(record.removedNodes[j]);
        }
        let addedInBatch = addedInBatchByParent.get(record.target);
        for (let j = 0; j < record.addedNodes.length; j++) {
          if (addedInBatch === undefined) {
            addedInBatch = new Set();
            addedInBatchByParent.set(record.target, addedInBatch);
          }
          addedInBatch.add(record.addedNodes[j]);
        }
      }

      for (let i = externalRecords.length - 1; i >= 0; i--) {
        const record = externalRecords[i];
        for (let j = 0; j < record.removedNodes.length; j++) {
          const node = record.removedNodes[j];
          if (node.nodeType === TEXT_NODE) {
            const textNode = node as any as Text;
            if (textNodeStandIns.has(textNode)) {
              continue;
            }
            if (getCurrentHostFiber(textNode, record.target) === null) {
              continue;
            }
            restoreNodeAtMutationPosition(
              record.target,
              textNode,
              record.previousSibling,
              record.nextSibling,
              removedInBatch,
              addedInBatchByParent.get(record.target) || new Set(),
            );
            continue;
          }
          if (node.nodeType === ELEMENT_NODE) {
            const sourceText = standInTextNodes.get(node as any as Element);
            if (
              sourceText === undefined ||
              textNodeStandIns.get(sourceText) !== node ||
              getCurrentHostFiber(sourceText, record.target) === null
            ) {
              continue;
            }
            restoreNodeAtMutationPosition(
              record.target,
              node,
              record.previousSibling,
              record.nextSibling,
              removedInBatch,
              addedInBatchByParent.get(record.target) || new Set(),
            );
          }
        }
      }
      pendingRecords = controller.observer.takeRecords();
    }
    if (pendingRecords.length > 0) {
      throw new Error(
        'React could not safely recover a text node after an external DOM mutation.',
      );
    }
  } finally {
    controller.isFlushing = false;
  }
}

export function flushExternalMutationRecordsForParent(parent: Node): void {
  if (!supportsExternalDOMMutationObserver) {
    return;
  }
  const controllers: Set<ExternalDOMMutationObserver> = new Set();
  let node: Node | null = parent;
  while (node !== null) {
    const controller = observersByParent.get(node);
    if (controller !== undefined) {
      controllers.add(controller);
    }
    node = node.parentNode || null;
  }
  controllers.forEach(controller => {
    const records = controller.observer.takeRecords();
    if (records.length > 0) {
      flushExternalMutationRecords(controller, records);
    }
  });
}

export function flushExternalMutationObserversForRoot(
  rootContainer: Node,
): void {
  if (!supportsExternalDOMMutationObserver) {
    return;
  }
  const controllers = observersByRoot.get(rootContainer);
  if (controllers === undefined) {
    return;
  }
  controllers.forEach(controller => {
    const records = controller.observer.takeRecords();
    if (records.length > 0) {
      flushExternalMutationRecords(controller, records);
    }
  });
}

export function flushExpectedDOMMutationsForRoot(rootContainer: Node): void {
  flushExternalMutationObserversForRoot(rootContainer);
}

export function getExternalMutationHostNode(node: Node): Node {
  if (node.nodeType === TEXT_NODE) {
    return textNodeStandIns.get(node as any as Text) || node;
  }
  return node;
}

export function getExternalTextStandIn(textNode: Text): Element | null {
  return textNodeStandIns.get(textNode) || null;
}

export function clearExternalTextStandIn(textNode: Text): void {
  const standIn = textNodeStandIns.get(textNode);
  if (standIn !== undefined) {
    textNodeStandIns.delete(textNode);
    standInTextNodes.delete(standIn);
    standInDisplay.delete(standIn);
  }
}

export function hideExternalTextStandIn(textNode: Text): boolean {
  const standIn = textNodeStandIns.get(textNode);
  if (standIn === undefined) {
    return false;
  }
  const style = (standIn as any as HTMLElement).style;
  if (!standInDisplay.has(standIn)) {
    standInDisplay.set(standIn, {
      display: style.getPropertyValue('display'),
      priority: style.getPropertyPriority('display'),
    });
  }
  style.setProperty('display', 'none', 'important');
  return true;
}

export function unhideExternalTextStandIn(textNode: Text): boolean {
  const standIn = textNodeStandIns.get(textNode);
  if (standIn === undefined) {
    return false;
  }
  const previousDisplay = standInDisplay.get(standIn);
  if (previousDisplay !== undefined) {
    const style = (standIn as any as HTMLElement).style;
    if (previousDisplay.display === '') {
      style.removeProperty('display');
    } else {
      style.setProperty(
        'display',
        previousDisplay.display,
        previousDisplay.priority,
      );
    }
    standInDisplay.delete(standIn);
  }
  return true;
}

export function getHostParentForTextInstance(textNode: Text): Node | null {
  const fiber = getInstanceFromNode(textNode);
  if (fiber === null) {
    return null;
  }
  const currentFiber = findCurrentFiberUsingSlowPath(fiber);
  if (
    currentFiber === null ||
    currentFiber.tag !== HostText ||
    currentFiber.stateNode !== textNode ||
    currentFiber.return === null ||
    currentFiber.alternate === null
  ) {
    return null;
  }
  return getHostParentNodeForFiber(currentFiber.return);
}

export function cleanupExternalMutationRootIfEmpty(rootContainer: Node): void {
  // resetAfterCommit runs before the root switches to the finished tree.
  // Defer cleanup so an initial mount is not mistaken for an unmount.
  Promise.resolve().then(() => {
    const rootFiber = getInstanceFromNode(rootContainer);
    const currentRoot =
      rootFiber === null ? null : findCurrentFiberUsingSlowPath(rootFiber);
    if (
      currentRoot !== null &&
      currentRoot.tag === HostRoot &&
      currentRoot.child === null
    ) {
      releaseExternalMutationRoot(rootContainer);
    }
  });
}
