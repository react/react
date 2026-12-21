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
beforeEach(() => {
  jest.resetModules();
  require('shared/ReactFeatureFlags').enableSuspenseThrottleConfig = false;
});

describe('without the throttle config', () => {
  require('./ReactResuming-test');
  require('./ReactResumingFeatures-test');
  require('./ReactResumingRegressions-test');
});
