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
  });

  function capture(fn) {
    try {
      fn();
    } catch (error) {
      return error;
    }
    throw new Error('Expected an exception.');
  }

  it('creates each error on first throw and reuses it', () => {
    const OriginalError = global.Error;
    const startupErrors = new Set();
    let exceptions;
    try {
      global.Error = new Proxy(OriginalError, {
        construct(target, args, newTarget) {
          const error = Reflect.construct(target, args, newTarget);
          startupErrors.add(error);
          return error;
        },
      });
      require('react-dom/client');
      const Thenable = require('react-reconciler/src/ReactFiberThenable');
      const Hydration = require('react-reconciler/src/ReactFiberHydrationContext');
      const BeginWork = require('react-reconciler/src/ReactFiberBeginWork');
      exceptions = [
        [Thenable.throwSuspenseException, Thenable.isSuspenseException],
        [
          Thenable.throwSuspenseActionException,
          Thenable.isSuspenseActionException,
        ],
        [
          Thenable.throwSuspenseyCommitException,
          Thenable.isSuspenseyCommitException,
        ],
        [
          Hydration.throwHydrationMismatchException,
          Hydration.isHydrationMismatchException,
        ],
        [
          BeginWork.throwSelectiveHydrationException,
          BeginWork.isSelectiveHydrationException,
        ],
      ];
      exceptions.forEach(([, matches]) => {
        expect(matches(null)).toBe(false);
        expect(matches(undefined)).toBe(false);
        expect(matches(new Error())).toBe(false);
      });
    } finally {
      global.Error = OriginalError;
    }

    const errors = exceptions.map(([raise]) => capture(raise));
    exceptions.forEach(([raise, matches], i) => {
      expect(errors[i]).toBeInstanceOf(Error);
      expect(startupErrors.has(errors[i])).toBe(false);
      expect(capture(raise)).toBe(errors[i]);
      errors.forEach((error, j) => {
        expect(matches(error)).toBe(i === j);
      });
    });
  });

  it('reuses the same error on subsequent suspensions', () => {
    require('react-dom/client');
    const React = require('react');
    const Thenable = require('react-reconciler/src/ReactFiberThenable');
    const pending = new Promise(() => {});
    const Lazy = React.lazy(() => pending);

    function suspend() {
      const error = capture(() => Thenable.resolveLazy(Lazy));
      expect(Thenable.getSuspendedThenable()).toBe(pending);
      return error;
    }

    const first = suspend();
    expect(Thenable.isSuspenseException(first)).toBe(true);
    expect(suspend()).toBe(first);
  });
});
