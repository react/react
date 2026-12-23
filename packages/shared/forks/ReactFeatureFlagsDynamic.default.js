/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 */

// A host can re-export these defaults from ReactFeatureFlagsDynamic and
// override individual flags with explicit named exports.
export const disableClientCache: boolean = false;
export const enableHostSiblingCache: boolean = true;
export const enableAsyncIterableChildren: boolean = true;
export const enableFlightWeakThenables: boolean = true;
export const enableFlightTee: boolean = true;
export const enableFlightObjectReferences: boolean = true;
export const enableFlightLedgers: boolean = true;
export const enableTaint: boolean = true;
export const enableViewTransitionParentEnterExit: boolean = true;
export const enableGestureTransition: boolean = true;
export const enableScrollEndPolyfill: boolean = true;
export const enableFizzBlockingRender: boolean = true;
export const enableSrcObject: boolean = true;
export const enableHydrationChangeEvent: boolean = true;
export const enableDefaultTransitionIndicator: boolean = true;
export const enableSuspenseThrottleConfig: boolean = true;
export const enableOptimisticKey: boolean = true;
export const enableCPUSuspense: boolean = true;
export const enableFizzExternalRuntime: boolean = true;
