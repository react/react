/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {addValueToProperties} from 'shared/ReactPerformanceTrackProperties';

describe('ReactPerformanceTrackProperties', () => {
  it('should ignore a non-string prototype constructor name', () => {
    const proto = {};
    const Ctor = function () {};
    Object.defineProperty(Ctor, 'name', {value: Symbol('Ctor')});
    proto.constructor = Ctor;
    const value = Object.create(proto);

    const properties = [];
    addValueToProperties('value', value, properties, 0, '');

    expect(properties[0][1]).toBe('');
  });

  it('should still show a string prototype constructor name', () => {
    const value = new (class MyInstance {})();

    const properties = [];
    addValueToProperties('value', value, properties, 0, '');

    expect(properties[0][1]).toBe('MyInstance');
  });
});
