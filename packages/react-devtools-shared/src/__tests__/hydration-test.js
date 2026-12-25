/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import {dehydrate, hydrate, meta} from 'react-devtools-shared/src/hydration';

describe('hydration', () => {
  function dehydrateAndHydrate(value) {
    const cleaned = [];
    const unserializable = [];
    const dehydrated = dehydrate(
      value,
      cleaned,
      unserializable,
      [],
      () => false,
    );
    return hydrate(dehydrated, cleaned, unserializable);
  }

  it('rehydrates dehydrated functions and special numeric values', () => {
    const result = dehydrateAndHydrate({
      callback: function myCallback() {},
      posInfinity: Infinity,
      negInfinity: -Infinity,
      nan: NaN,
      undefinedValue: undefined,
    });

    expect(result.callback[meta.type]).toBe('function');
    expect(result.callback[meta.name]).toBe('myCallback');
    expect(result.posInfinity).toBe(Infinity);
    expect(result.negInfinity).toBe(-Infinity);
    expect(Number.isNaN(result.nan)).toBe(true);
    expect('undefinedValue' in result).toBe(true);
    expect(result.undefinedValue).toBe(undefined);
  });

  it('handles objects with an own "hasOwnProperty" key during hydration', () => {
    for (const shadow of ['shadowed', 123, null, false]) {
      const value = {
        hasOwnProperty: shadow,
        nested: {
          hasOwnProperty: 'nested shadow',
          innerCallback: () => {},
        },
        topCallback: () => {},
      };

      let result;
      expect(() => {
        result = dehydrateAndHydrate(value);
      }).not.toThrow();

      expect(result.hasOwnProperty).toBe(shadow);
      expect(result.topCallback[meta.type]).toBe('function');
      expect(result.nested.hasOwnProperty).toBe('nested shadow');
      expect(result.nested.innerCallback[meta.type]).toBe('function');
    }
  });

  it('handles null-prototype containers passed directly to hydrate', () => {
    const obj = Object.create(null);
    obj.child = {type: 'infinity'};
    obj.fn = {
      inspectable: false,
      type: 'function',
      name: 'fn',
      preview_long: 'fn',
      preview_short: 'fn',
    };

    expect(() => hydrate(obj, [['child'], ['fn']], [])).not.toThrow();
    expect(obj.child).toBe(Infinity);
    expect(obj.fn[meta.type]).toBe('function');
  });
});
