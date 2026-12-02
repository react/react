/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

const estimateBandwidth = require('../estimateBandwidth').default;

describe('estimateBandwidth', () => {
  let originalGetEntriesByType;
  let originalConnectionDescriptor;

  beforeEach(() => {
    originalGetEntriesByType = global.performance.getEntriesByType;
    global.performance.getEntriesByType = () => [];
    originalConnectionDescriptor = Object.getOwnPropertyDescriptor(
      global.navigator,
      'connection',
    );
  });

  afterEach(() => {
    global.performance.getEntriesByType = originalGetEntriesByType;
    if (originalConnectionDescriptor) {
      Object.defineProperty(
        global.navigator,
        'connection',
        originalConnectionDescriptor,
      );
    } else {
      delete global.navigator.connection;
    }
  });

  function setConnection(getter) {
    Object.defineProperty(global.navigator, 'connection', {
      configurable: true,
      get: getter,
    });
  }

  it('reads navigator.connection only once', () => {
    let reads = 0;
    setConnection(() => {
      reads++;
      return {downlink: 3.2};
    });

    expect(estimateBandwidth()).toBe(3.2);
    expect(reads).toBe(1);
  });

  it('falls back to the default when the connection disappears', () => {
    let reads = 0;
    setConnection(() => {
      reads++;
      return reads === 1 ? {downlink: 3.2} : null;
    });

    expect(estimateBandwidth()).toBe(3.2);
    expect(reads).toBe(1);
  });

  it('falls back to the default when the connection is null', () => {
    setConnection(() => null);

    expect(estimateBandwidth()).toBe(5);
  });
});
