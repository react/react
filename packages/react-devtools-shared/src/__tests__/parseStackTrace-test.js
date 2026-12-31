/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {extractLocationFromOwnerStack} from 'react-devtools-shared/src/backend/utils/parseStackTrace';

describe('extractLocationFromOwnerStack', () => {
  it('should return null when error.stack is undefined', () => {
    const error = new Error('test');
    error.stack = undefined;

    expect(extractLocationFromOwnerStack(error)).toBe(null);
  });

  it('should return null when error.stack is null', () => {
    const error = new Error('test');
    error.stack = null;

    expect(extractLocationFromOwnerStack(error)).toBe(null);
  });

  it('should return null when error.stack is not a string', () => {
    const error = new Error('test');
    error.stack = {toString() {}};

    expect(extractLocationFromOwnerStack(error)).toBe(null);
  });

  it('should extract the location from a valid owner stack', () => {
    const error = new Error('test');
    error.stack =
      'Error: test\n' +
      '    at Foo (http://example.com/App.js:10:5)\n' +
      '    at react_stack_bottom_frame';

    expect(extractLocationFromOwnerStack(error)).toEqual([
      'Foo',
      'http://example.com/App.js',
      10,
      5,
    ]);
  });
});
