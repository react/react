/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

describe('estimateBandwidth', () => {
  it('reads the connection once per estimate when resource timings are unavailable', () => {
    const estimateBandwidth =
      require('react-dom-bindings/src/client/estimateBandwidth').default;
    const getConnection = jest
      .fn()
      .mockReturnValueOnce({downlink: 3.2})
      .mockReturnValue(null);
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      get: getConnection,
    });
    try {
      expect(estimateBandwidth()).toBe(3.2);
      expect(estimateBandwidth()).toBe(5);
      expect(getConnection).toHaveBeenCalledTimes(2);
    } finally {
      delete navigator.connection;
    }
  });
});
