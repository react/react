/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

export * from 'react-test-renderer/src/ReactFiberConfigTestHost';
export * from 'react-client/src/ReactClientConsoleConfigPlain';

export const supportsExternalDOMMutationObserver: boolean = false;
export const trackHostParentForExternalMutationRecovery: (
  parentFiber: any,
) => void = (_parentFiber: any) => {};
export const untrackHostParentForExternalMutationRecovery: (
  parentFiber: any,
) => void = (_parentFiber: any) => {};
