/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

describe('Reconciler exceptions', () => {
  beforeEach(() => {
    jest.resetModules();
    require('react-dom/client');
  });

  it('does not capture exception stacks when loading the renderer', () => {
    const {
      SuspenseException,
      SuspenseActionException,
      SuspenseyCommitException,
    } = require('react-reconciler/src/ReactFiberThenable');
    const {
      HydrationMismatchException,
    } = require('react-reconciler/src/ReactFiberHydrationContext');
    const {
      SelectiveHydrationException,
    } = require('react-reconciler/src/ReactFiberBeginWork');

    const exceptions = [
      SuspenseException,
      SuspenseActionException,
      SuspenseyCommitException,
      HydrationMismatchException,
      SelectiveHydrationException,
    ];
    for (let i = 0; i < exceptions.length; i++) {
      const exception = exceptions[i];
      expect(exception).not.toBeInstanceOf(Error);
      expect(exception).not.toBe(null);
      expect(exception).not.toBe(undefined);
    }
    expect(new Set(exceptions).size).toBe(exceptions.length);
  });

  it('reuses the same error on subsequent suspensions', () => {
    const React = require('react');
    const Thenable = require('react-reconciler/src/ReactFiberThenable');
    const pending = new Promise(() => {});
    const Lazy = React.lazy(() => pending);

    function suspend() {
      try {
        Thenable.resolveLazy(Lazy);
      } catch (error) {
        expect(Thenable.getSuspendedThenable()).toBe(pending);
        return error;
      }
    }

    const first = suspend();
    expect(first).toBeInstanceOf(Error);
    expect(first).toBe(Thenable.SuspenseException);
    expect(suspend()).toBe(first);
  });
});
