/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// The default amount of time a Suspense boundary waits after its fallback
// appears or disappears before it's allowed to change again. This can be
// configured with the `unstable_suspenseThrottle` root option or per boundary
// with `<Suspense unstable_throttle={ms}>` when `enableSuspenseThrottleConfig`
// is on.
export const DEFAULT_SUSPENSE_THROTTLE_MS: number = 300;

const didWarnAboutInvalidThrottle: Set<string> = __DEV__
  ? new Set()
  : (null as any);

// Returns the throttle if it's a valid value (a finite number >= 0), otherwise
// null.
export function getValidSuspenseThrottle(value: mixed): number | null {
  if (typeof value === 'number' && value >= 0 && value !== Infinity) {
    // NaN fails the `>= 0` check.
    return value;
  }
  return null;
}

// In DEV, warns once per `source` about values that are set but invalid.
export function validateSuspenseThrottle(value: mixed, source: string): void {
  if (__DEV__) {
    if (
      value !== undefined &&
      value !== null &&
      getValidSuspenseThrottle(value) === null &&
      !didWarnAboutInvalidThrottle.has(source)
    ) {
      didWarnAboutInvalidThrottle.add(source);
      console.error(
        '%s must be a finite number greater than or equal to 0, but received `%s`. ' +
          'The default throttle will be used instead.',
        source,
        typeof value === 'number' ? value : typeof value,
      );
    }
  }
}

// Validates the throttle and returns it if it's valid, otherwise null.
export function resolveSuspenseThrottle(
  value: mixed,
  source: string,
): number | null {
  validateSuspenseThrottle(value, source);
  return getValidSuspenseThrottle(value);
}
