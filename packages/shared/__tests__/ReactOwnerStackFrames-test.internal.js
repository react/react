/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

describe('formatOwnerStack', () => {
  const implementations = [
    ['shared', () => require('shared/ReactOwnerStackFrames').formatOwnerStack],
    [
      'DevTools',
      () =>
        require('react-devtools-shared/src/backend/shared/DevToolsOwnerStack')
          .formatOwnerStack,
    ],
  ];

  implementations.forEach(([name, getFormatOwnerStack]) => {
    it(`${name} restores Error.prepareStackTrace when reading stack throws`, () => {
      const formatOwnerStack = getFormatOwnerStack();
      const customPrepareStackTrace = () => 'custom';
      const prevPrepareStackTrace = Error.prepareStackTrace;
      Error.prepareStackTrace = customPrepareStackTrace;

      const error = new Error('boom');
      Object.defineProperty(error, 'stack', {
        get() {
          throw new Error('stack getter failed');
        },
      });

      try {
        expect(() => formatOwnerStack(error)).toThrow('stack getter failed');
        expect(Error.prepareStackTrace).toBe(customPrepareStackTrace);
      } finally {
        Error.prepareStackTrace = prevPrepareStackTrace;
      }
    });
  });
});
