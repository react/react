/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

describe('ReactSuspenseThrottle', () => {
  it('validates throttle values without throwing in stable DEV builds', () => {
    const {
      getValidSuspenseThrottle,
      validateSuspenseThrottle,
    } = require('shared/ReactSuspenseThrottle');
    const {enableSuspenseThrottleConfig} = require('shared/ReactFeatureFlags');

    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(getValidSuspenseThrottle(0)).toBe(0);
      expect(getValidSuspenseThrottle(300)).toBe(300);
      expect(getValidSuspenseThrottle(-1)).toBe(null);
      expect(getValidSuspenseThrottle(NaN)).toBe(null);
      expect(getValidSuspenseThrottle(Infinity)).toBe(null);
      expect(getValidSuspenseThrottle('100')).toBe(null);

      expect(() => validateSuspenseThrottle(-1, 'test source')).not.toThrow();
      expect(spy).toHaveBeenCalledTimes(enableSuspenseThrottleConfig ? 1 : 0);

      // Warnings are deduplicated per source.
      validateSuspenseThrottle('invalid', 'test source');
      expect(spy).toHaveBeenCalledTimes(enableSuspenseThrottleConfig ? 1 : 0);
    } finally {
      spy.mockRestore();
    }
  });
});
