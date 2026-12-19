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

// This doesn't import the rest of the reconciler, because some of what uses it
// is loaded before that.

// The renderId of a permanent fiber that a render has worked on. The fibers of a
// render have its id.
export const PermanentFiberId = 0;

// Something may still have a fiber that was only used for one render. Returns
// the one that stays.
export function getPermanentFiber(fiber: Fiber): Fiber {
  if (enablePermanentTree) {
    const alternate = fiber.alternate;
    if (alternate !== null && fiber.renderId !== PermanentFiberId) {
      return alternate;
    }
  }
  return fiber;
}

export function isSameNode(a: Fiber, b: Fiber): boolean {
  return (
    a === b || a.alternate === b || (enablePermanentTree && b.alternate === a)
  );
}
