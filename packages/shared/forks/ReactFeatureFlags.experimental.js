/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import typeof * as FeatureFlagsType from 'shared/ReactFeatureFlags';
import typeof * as ExportsType from './ReactFeatureFlags.experimental';

// Rollup bundles the host module when present, otherwise it inlines the defaults.
export {
  disableClientCache,
  enableAsyncIterableChildren,
  enableFlightWeakThenables,
  enableFlightTee,
  enableFlightObjectReferences,
  enableFlightLedgers,
  enableTaint,
  enableViewTransitionParentEnterExit,
  enableGestureTransition,
  enableScrollEndPolyfill,
  enableFizzBlockingRender,
  enableSrcObject,
  enableHydrationChangeEvent,
  enableDefaultTransitionIndicator,
  enableSuspenseThrottleConfig,
  enableOptimisticKey,
  enableCPUSuspense,
  enableFizzExternalRuntime,
} from 'ReactFeatureFlagsDynamic';

// Static flags can be edited here for a custom experimental build.
export const disableSchedulerTimeoutInWorkLoop: boolean = false;
export const enableSuspenseCallback: boolean = false;
export const enableScopeAPI: boolean = false;
export const enableCreateEventHandleAPI: boolean = false;
export const enableLegacyFBSupport: boolean = false;
export const enableYieldingBeforePassive: boolean = false;
export const enableThrottledScheduling: boolean = false;
export const enableViewTransition: boolean = true;
export const enableSuspenseyImages: boolean = false;
export const enableObjectFiber: boolean = false;
export const enableTransitionTracing: boolean = false;
export const enableLegacyHidden: boolean = false;
export const enableSuspenseAvoidThisFallback: boolean = false;
export const enableNoCloningMemoCache: boolean = false;
export const enablePermanentTree: boolean = false;
export const enableResumingInterruptedRenders: boolean = false;
export const alwaysThrottleRetries: boolean = true;
export const passChildrenWhenCloningPersistedNodes: boolean = false;
export const enableRetryLaneExpiration: boolean = false;
export const retryLaneExpirationMs = 5000;
export const syncLaneExpirationMs = 250;
export const transitionLaneExpirationMs = 5000;
export const enableInfiniteRenderLoopDetection: boolean = false;
export const enableInfiniteRenderLoopDetectionForceThrow: boolean = false;
export const enableConditionalUseWarning: boolean = true;
export const enableInternalInstanceMap: boolean = false;
export const disableLegacyContext: boolean = true;
export const disableLegacyContextForFunctionComponents: boolean = true;
export const enableMoveBefore: boolean = false;
export const enableReactTestRendererWarning: boolean = true;
export const disableCommentsAsDOMContainers: boolean = true;
export const disableInputAttributeSyncing: boolean = false;
export const disableTextareaChildren: boolean = false;
export const enableProfilerTimer = __PROFILE__;
export const enableComponentPerformanceTrack: boolean = true;
export const enablePerformanceIssueReporting: boolean = false;
export const enableSchedulingProfiler: boolean =
  !enableComponentPerformanceTrack && __PROFILE__;
export const enableProfilerCommitHooks = __PROFILE__;
export const enableProfilerNestedUpdatePhase = __PROFILE__;
export const enableUpdaterTracking = __PROFILE__;
export const ownerStackLimit = 1e4;
export const eprh_enableUseKeyedStateCompilerLint: boolean = false;
export const eprh_enableVerboseNoSetStateInEffectCompilerLint: boolean = false;
export const eprh_enableExhaustiveEffectDependenciesCompilerLint:
  | 'off'
  | 'all'
  | 'extra-only'
  | 'missing-only' = 'off';

// Verify that this fork exports the same flags as the shared implementation.
null as any as ExportsType as FeatureFlagsType as ExportsType;
