/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */
'use strict';

it('uses the selected gesture transition flag when initializing React', () => {
  const React = require('react');
  const internals =
    React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  expect(internals.G).toBe(
    gate(flags => flags.enableGestureTransition) ? null : undefined,
  );
});

if (gate(flags => flags.source && flags.experimental && !flags.fb)) {
  it('uses the dynamic defaults without a host', () => {
    jest.resetModules();
    jest.doMock('ReactFeatureFlagsDynamic', () =>
      jest.requireActual('shared/forks/ReactFeatureFlagsDynamic.default'),
    );
    expect(require('shared/ReactFeatureFlags')).toMatchObject(
      jest.requireActual('shared/forks/ReactFeatureFlagsDynamic.default'),
    );
  });

  it('uses a host override and inherits the other defaults', () => {
    jest.resetModules();
    jest.doMock('ReactFeatureFlagsDynamic', () => ({
      ...jest.requireActual('shared/forks/ReactFeatureFlagsDynamic.default'),
      enableGestureTransition: false,
    }));
    expect(require('shared/ReactFeatureFlags')).toMatchObject({
      ...jest.requireActual('shared/forks/ReactFeatureFlagsDynamic.default'),
      enableGestureTransition: false,
    });
    const React = require('react');
    expect(
      React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.G,
    ).toBe(undefined);
    const key = Symbol.for('react.optimistic_key');
    expect(React.createElement('div', {key}).key).toBe(key);
  });
}
