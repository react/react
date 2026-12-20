/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';
import type {FunctionComponentUpdateQueue} from './ReactFiberHooks';

import is from 'shared/objectIs';

import {NoFlags, StoreConsistency} from './ReactFiberFlags';
import {
  ForwardRef,
  FunctionComponent,
  SimpleMemoComponent,
} from './ReactWorkTags';

// What a component has read from an external store.
export type StoreSnapshot<T> = {
  value: T,
  getSnapshot: () => T,
};

// Whether an external store changed since a component read it.
export function readsChangedStore(fiber: Fiber): boolean {
  if (
    (fiber.flags & StoreConsistency) === NoFlags ||
    (fiber.tag !== FunctionComponent &&
      fiber.tag !== ForwardRef &&
      fiber.tag !== SimpleMemoComponent)
  ) {
    return false;
  }
  const updateQueue: FunctionComponentUpdateQueue | null =
    fiber.updateQueue as any;
  const checks = updateQueue !== null ? updateQueue.stores : null;
  return checks !== null && checks.some(checkIfSnapshotChanged);
}

export function checkIfSnapshotChanged<T>(inst: StoreSnapshot<T>): boolean {
  const latestGetSnapshot = inst.getSnapshot;
  const prevValue = inst.value;
  try {
    const nextValue = latestGetSnapshot();
    return !is(prevValue, nextValue);
  } catch (error) {
    // Render it again, so that the component throws.
    return true;
  }
}
