/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {injectIntoGlobalHook} from 'react-refresh/src/ReactFreshRuntime';

describe('injectIntoGlobalHook', () => {
  it('should tolerate a shim hook without a renderers map', () => {
    const existingHook = {
      inject: () => 1,
      onCommitFiberRoot: () => {},
      supportsFiber: true,
    };
    const globalObject = {
      __REACT_DEVTOOLS_GLOBAL_HOOK__: existingHook,
    };

    expect(() => injectIntoGlobalHook(globalObject)).not.toThrow();
    expect(typeof existingHook.inject).toBe('function');
  });

  it('should still inspect already injected renderers', () => {
    const injected = {
      scheduleRefresh: () => {},
      setRefreshHandler: () => {},
    };
    const existingHook = {
      renderers: new Map([[1, injected]]),
      inject: () => 2,
      onCommitFiberRoot: () => {},
      supportsFiber: true,
    };

    expect(() =>
      injectIntoGlobalHook({__REACT_DEVTOOLS_GLOBAL_HOOK__: existingHook}),
    ).not.toThrow();
  });
});
