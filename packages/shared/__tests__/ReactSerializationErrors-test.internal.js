/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {describeValueForErrorMessage} from 'shared/ReactSerializationErrors';

describe('describeValueForErrorMessage', () => {
  it('should not throw when a function has a non-string displayName', () => {
    const fn = function Named() {};
    fn.displayName = Symbol('myComponent');

    expect(describeValueForErrorMessage(fn)).toBe('function');
  });

  it('should still show string displayName and function names', () => {
    const fn = function Named() {};
    expect(describeValueForErrorMessage(fn)).toBe('function Named');

    fn.displayName = 'CustomName';
    expect(describeValueForErrorMessage(fn)).toBe('function CustomName');
  });

  it('should handle unnamed functions', () => {
    expect(describeValueForErrorMessage(() => {})).toBe('function');
  });
});
