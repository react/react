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

// React calls back with each thing that an update changed without creating a fiber for
// it: the permanent fiber, its props from before, a fiber with the state from before if
// it's a component, and which children were removed and added, if any. What's inside
// of something comes before it.
export type ForEachDirectUpdate = (
  fiber: Fiber,
  callback: (
    permanent: Fiber,
    previousProps: any,
    previousFiber: Fiber | null,
    childChanges: Array<Fiber | null> | null,
  ) => void,
) => void;

type DirectUpdate = {
  previousFiber: Fiber,
  // Whether something inside of it changed as well.
  didChildrenChange: boolean,
  // With what's inside of it, like for other fibers.
  actualDuration: number,
};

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
  // If something was updated without a fiber, its previous fiber is the same one. This
  // returns one with what it had before then, and the previous fiber otherwise.
  getPreviousVersion: (previousFiber: Fiber, fiber: Fiber) => Fiber,
  // Whether anything below a fiber may be different from before.
  didChildrenChange: (previousFiber: Fiber, fiber: Fiber) => boolean,
  getActualDuration: (fiber: Fiber) => number | null,
  getFirstChild: (fiber: Fiber) => Fiber | null,
  getSibling: (fiber: Fiber) => Fiber | null,
};

// Each renderer has its own, because it's them who number the renders.
export function createCommittedTree(
  forEachDirectUpdate: ForEachDirectUpdate | void,
): CommittedTree {
  let committedId: number | null = null;
  const directUpdates: Map<Fiber, DirectUpdate> = new Map();

  function markCommitted(root: Fiber): void {
    committedId = typeof root.renderId === 'number' ? root.renderId : null;
    directUpdates.clear();
  }

  function wasWorkedOn(fiber: Fiber): boolean {
    return (
      committedId === null ||
      fiber.renderId === committedId ||
      directUpdates.has(fiber)
    );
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

  // Remembers what a fiber of this commit updated. Returns whether there was anything.
  function trackDirectUpdates(fiber: Fiber): boolean {
    if (
      forEachDirectUpdate === undefined ||
      committedId === null ||
      fiber.renderId !== committedId
    ) {
      return false;
    }
    const parent = getPermanentFiber(fiber);
    // What's inside of something comes first, so this has the sum when we get to it.
    const durations: Map<Fiber, number> = new Map();
    let didUpdate = false;
    forEachDirectUpdate(
      fiber,
      (permanent, previousProps, previousFiber, childChanges) => {
        didUpdate = true;
        const durationInside = durations.get(permanent);
        let actualDuration =
          (durationInside || 0) +
          (previousFiber !== null ? previousFiber.actualDuration || 0 : 0);
        if (childChanges !== null) {
          for (let i = 1; i < childChanges.length; i += 2) {
            const added = childChanges[i];
            actualDuration += added !== null ? added.actualDuration || 0 : 0;
          }
        }
        let previous = previousFiber;
        if (previous === null) {
          // It has everything that didn't change.
          previous = Object.create(permanent) as any as Fiber;
          previous.memoizedProps = previousProps;
          // This isn't known, so that it's always sent.
          previous.treeBaseDuration = -1;
          if (childChanges !== null) {
            previous.child = null;
          }
        }
        directUpdates.set(permanent, {
          previousFiber: previous,
          didChildrenChange:
            durationInside !== undefined || childChanges !== null,
          actualDuration,
        });
        const returnFiber = permanent.return;
        if (returnFiber !== null && returnFiber !== parent) {
          durations.set(
            returnFiber,
            (durations.get(returnFiber) || 0) + actualDuration,
          );
        }
      },
    );
    return didUpdate;
  }

  function getPreviousVersion(previousFiber: Fiber, fiber: Fiber): Fiber {
    const update = directUpdates.get(fiber);
    return update !== undefined ? update.previousFiber : previousFiber;
  }

  function didChildrenChange(previousFiber: Fiber, fiber: Fiber): boolean {
    const update = directUpdates.get(fiber);
    if (update !== undefined) {
      return update.didChildrenChange;
    }
    const didUpdate = trackDirectUpdates(fiber);
    return didUpdate || fiber.child !== previousFiber.child;
  }

  function getActualDuration(fiber: Fiber): number | null {
    const update = directUpdates.get(fiber);
    const actualDuration =
      update !== undefined ? update.actualDuration : fiber.actualDuration;
    return actualDuration != null ? actualDuration : null;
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
    getPreviousVersion,
    didChildrenChange,
    getActualDuration,
    getFirstChild,
    getSibling,
  };
}
