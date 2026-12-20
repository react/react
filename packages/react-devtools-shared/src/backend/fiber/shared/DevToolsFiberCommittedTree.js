/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from 'react-reconciler/src/ReactInternalTypes';

// A node used to have two fibers that took turns being the current one. With
// enablePermanentTree, it has one that stays. A render creates another one for
// each node that it works on, and that's only used until its result has moved
// into the permanent one, after the effects have run.
//
// DevTools is told about a commit before that. So the tree that it gets is made
// of fibers that won't be used again. And if only some of the children of a node
// have changed, it only has those. The others are in the permanent fibers.
//
// With other versions of React, all of these return what the fiber says.

// These are the same as in ReactFiberPermanentFiber and ReactTypeOfMode.
const PermanentFiberId = 0;
const PartialChildrenMode = 0b1000000;

// Returns the fiber of a node that stays. That's the only one to remember, or to
// compare with.
export function getPermanentFiber(fiber: Fiber): Fiber {
  return typeof fiber.renderId === 'number' &&
    fiber.renderId !== PermanentFiberId &&
    fiber.alternate !== null
    ? fiber.alternate
    : fiber;
}

// Before something suspends, some of what's next to it may have rendered. That's
// abandoned when the fallback shows, but the permanent fibers still point to it.
// What's in the tree has parents that didn't go back to their previous children.
function isInCommittedTree(work: Fiber): boolean {
  let parent = work.return;
  while (parent !== null) {
    const permanent = parent.alternate;
    if (
      permanent !== null &&
      (permanent.child === parent.child ||
        // The render continued after a pause without this one.
        permanent.alternate !== parent)
    ) {
      return false;
    }
    parent = parent.return;
  }
  return true;
}

export type CommittedTree = {
  // Called with the root fiber of each commit.
  markCommitted: (root: Fiber) => void,
  // Whether the last commit worked on this fiber.
  wasWorkedOn: (fiber: Fiber) => boolean,
  // Returns the fiber with what's on the screen, for any fiber of a node.
  getLatestFiber: (fiber: Fiber) => Fiber,
  // Returns the fiber with what was there before the last commit, or null if it
  // was mounted.
  getPreviousFiber: (fiber: Fiber) => Fiber | null,
  getFirstChild: (fiber: Fiber) => Fiber | null,
  getSibling: (fiber: Fiber) => Fiber | null,
};

// Each renderer has its own, because it's them who number the renders.
export function createCommittedTree(): CommittedTree {
  let committedId: number | null = null;

  function markCommitted(root: Fiber): void {
    committedId = typeof root.renderId === 'number' ? root.renderId : null;
  }

  function wasWorkedOn(fiber: Fiber): boolean {
    return committedId === null || fiber.renderId === committedId;
  }

  function getLatestFiber(fiber: Fiber): Fiber {
    if (committedId === null) {
      return fiber;
    }
    const permanent = getPermanentFiber(fiber);
    const work = permanent.alternate;
    return work !== null &&
      work.renderId === committedId &&
      isInCommittedTree(work)
      ? work
      : permanent;
  }

  function getPreviousFiber(fiber: Fiber): Fiber | null {
    if (committedId === null) {
      return fiber.alternate;
    }
    if (fiber.alternate === null) {
      return fiber.renderId === committedId ? null : fiber;
    }
    return getPermanentFiber(fiber);
  }

  function hasPartialChildren(fiber: Fiber): boolean {
    return (
      committedId !== null &&
      fiber.alternate !== null &&
      (fiber.mode & PartialChildrenMode) !== 0
    );
  }

  function getFirstChild(fiber: Fiber): Fiber | null {
    const parent = getLatestFiber(fiber);
    if (hasPartialChildren(parent)) {
      const child = getPermanentFiber(parent).child;
      return child === null ? null : getLatestFiber(child);
    }
    return parent.child;
  }

  function getSibling(fiber: Fiber): Fiber | null {
    if (committedId !== null && fiber.return !== null) {
      const parent = getLatestFiber(fiber.return);
      if (hasPartialChildren(parent)) {
        const sibling = getPermanentFiber(fiber).sibling;
        return sibling === null ? null : getLatestFiber(sibling);
      }
      return getLatestFiber(fiber).sibling;
    }
    return fiber.sibling;
  }

  return {
    markCommitted,
    wasWorkedOn,
    getLatestFiber,
    getPreviousFiber,
    getFirstChild,
    getSibling,
  };
}
