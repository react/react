/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

jest.mock('error-stack-parser', () => ({}), {virtual: true});

const {installHook} = require('react-devtools-shared/src/hook');

describe('installHook', () => {
  const consoleMethods = ['error', 'warn', 'trace'];
  let originalConsoleMethods;

  beforeEach(() => {
    originalConsoleMethods = consoleMethods.map(method => console[method]);
  });

  afterEach(() => {
    consoleMethods.forEach((method, i) => {
      console[method] = originalConsoleMethods[i];
    });
  });

  it('should install on a target without a prototype', () => {
    const target = Object.create(null);

    const hook = installHook(target, [], null);

    expect(hook).not.toBe(null);
    expect(target.__REACT_DEVTOOLS_GLOBAL_HOOK__).toBe(hook);

    // Installing again on the same target should still be a no-op.
    expect(installHook(target, [], null)).toBe(null);
  });

  it('should not install when the hook already exists on the target', () => {
    const target = {};
    const existingHook = {supportsFiber: true};
    target.__REACT_DEVTOOLS_GLOBAL_HOOK__ = existingHook;

    expect(installHook(target, [], null)).toBe(null);
    expect(target.__REACT_DEVTOOLS_GLOBAL_HOOK__).toBe(existingHook);
  });
});
