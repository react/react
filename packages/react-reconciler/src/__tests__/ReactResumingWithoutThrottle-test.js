/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment node
 */

'use strict';

// Without the throttle config, a boundary that gets its data can commit in a render
// that was finished before, instead of one that starts from scratch. Stable releases
// have it off, but all the variants of www that resume renders have it on. So this runs
// the same tests again without it.
jest.mock('shared/ReactFeatureFlags', () => {
  if (!global.__WWW__) {
    return jest.requireActual('shared/ReactFeatureFlags');
  }
  jest.mock(
    'ReactFeatureFlags',
    () => jest.requireActual('shared/forks/ReactFeatureFlags.www-dynamic'),
    {virtual: true},
  );
  const flags = jest.requireActual('shared/forks/ReactFeatureFlags.www');
  flags.enableSuspenseThrottleConfig = false;
  return flags;
});

describe('without the throttle config', () => {
  // The other tests reset all modules, so this has to stay off after that.
  it('has the config off', () => {
    if (!global.__WWW__) {
      return;
    }
    jest.resetModules();
    const flags = require('shared/ReactFeatureFlags');
    expect(flags.enableSuspenseThrottleConfig).toBe(false);
    expect(flags.enableResumingInterruptedRenders).toBe(__VARIANT__);
  });

  // Only www can resume renders.
  if (global.__WWW__) {
    require('./ReactResuming-test');
    require('./ReactResumingFeatures-test');
    require('./ReactResumingRegressions-test');
  }
});
