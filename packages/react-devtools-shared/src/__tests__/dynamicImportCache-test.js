/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Exercise the non-React.use path of readRecord, where pending thenables are
// thrown and fulfilled thenables return their value directly.
jest.mock('react', () => ({}));

const {loadModule} = require('react-devtools-shared/src/dynamicImportCache');

describe('loadModule', () => {
  it('should handle a loader that settles synchronously', () => {
    jest.useFakeTimers();

    const moduleValue = {foo: 42};
    const loader = () => ({
      status: 'fulfilled',
      value: moduleValue,
      then(callback) {
        callback(this.value);
      },
    });

    expect(loadModule(loader)).toBe(moduleValue);

    // The timeout should have been cleared when the loader settled.
    expect(jest.getTimerCount()).toBe(0);

    jest.useRealTimers();
  });

  it('should handle a loader that rejects synchronously', () => {
    jest.useFakeTimers();

    const loader = () => ({
      status: 'rejected',
      reason: new Error('load failed'),
      then(callback, reject) {
        reject(this.reason);
      },
    });

    expect(loadModule(loader)).toBe(null);
    expect(jest.getTimerCount()).toBe(0);

    jest.useRealTimers();
  });

  it('should still load asynchronously resolved modules', async () => {
    jest.useFakeTimers();

    const moduleValue = {bar: 1};
    let settle;
    const loader = () => {
      const thenable = {
        status: 'pending',
        value: null,
        reason: null,
        then(callback) {
          settle = () => {
            thenable.status = 'fulfilled';
            thenable.value = moduleValue;
            callback(moduleValue);
          };
        },
      };
      return thenable;
    };

    let result;
    try {
      loadModule(loader);
    } catch (thenable) {
      result = new Promise(resolve => {
        thenable.then(() => resolve(loadModule(loader)));
      });
    }

    settle();
    expect(await result).toBe(moduleValue);
    expect(jest.getTimerCount()).toBe(0);

    jest.useRealTimers();
  });
});
