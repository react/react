/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {addValueToProperties} from 'shared/ReactPerformanceTrackProperties';

describe('ReactPerformanceTrackProperties', () => {
  it('should not stringify Symbol elements in an array as null', () => {
    const properties = [];

    addValueToProperties('arr', [Symbol('x')], properties, 0, '');

    expect(properties.some(([, desc]) => desc.includes('Symbol(x)'))).toBe(
      true,
    );
  });

  it('should still serialize primitive arrays', () => {
    const properties = [];
    addValueToProperties('arr', [1, 'two', true], properties, 0, '');
    expect(properties).toEqual([['arr', '[1,"two",true]']]);
  });
});
