/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';

import {enableResumingInterruptedRenders} from 'shared/ReactFeatureFlags';

import {enablePermanentTree} from './ReactFiberPermanentTreeFlag';

// This doesn't import the rest of the reconciler, because some of what uses it
// is loaded before that.

// Shared by all fibers of a node, once it has more than two of them, or changes
// while a tree is paused.
export type FiberVersions = {
  // The current fiber or its alternate. Null if the node only has two fibers.
  // While a tree is paused, it's the current one.
  live: Fiber | null,
  // The number of the last change to this node, and to a node below it.
  lastChange: number,
  lastChangeBelow: number,
};

// Returns the current fiber of a node or its alternate. Something may still
// have an older one.
export function getLiveFiber(fiber: Fiber): Fiber {
  if (enableResumingInterruptedRenders) {
    const versions = fiber.versions;
    if (versions !== null && versions.live !== null) {
      return versions.live;
    }
  }
  if (enablePermanentTree) {
    const permanent = fiber.alternate;
    if (permanent !== null && permanent.alternate !== fiber) {
      // This was only used for one render, and that has committed.
      return permanent;
    }
  }
  return fiber;
}

export function isSameNode(a: Fiber, b: Fiber): boolean {
  return (
    a === b ||
    a.alternate === b ||
    (enableResumingInterruptedRenders &&
      a.versions !== null &&
      a.versions === b.versions)
  );
}
