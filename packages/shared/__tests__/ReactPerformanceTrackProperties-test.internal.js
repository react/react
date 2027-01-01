/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {addObjectDiffToProperties} from 'shared/ReactPerformanceTrackProperties';

describe('ReactPerformanceTrackProperties', () => {
  it('should not throw when diffing functions with a Symbol name', () => {
    const name = Symbol('fn');
    const fn1 = () => {};
    const fn2 = () => {};
    Object.defineProperty(fn1, 'name', {value: name});
    Object.defineProperty(fn2, 'name', {value: name});

    const properties = [];
    expect(() => {
      addObjectDiffToProperties({fn: fn1}, {fn: fn2}, properties, 0);
    }).not.toThrow();

    expect(properties.some(([, desc]) => desc.includes('() => {}'))).toBe(true);
  });

  it('should still show named function closures', () => {
    const fn1 = function MyClosure() {};
    const fn2 = function MyClosure() {};
    const properties = [];

    addObjectDiffToProperties({fn: fn1}, {fn: fn2}, properties, 0);

    expect(properties.some(([, desc]) => desc.includes('MyClosure() {}'))).toBe(
      true,
    );
  });
});
