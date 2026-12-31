/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {dehydrate} from 'react-devtools-shared/src/hydration';

describe('dehydrate', () => {
  function createNullPrototypeThenable() {
    const thenable = Object.create(null);
    thenable.then = () => {};
    return thenable;
  }

  it('should not throw for a null-prototype thenable beyond the depth threshold', () => {
    const thenable = createNullPrototypeThenable();
    const cleaned = [];
    const unserializable = [];

    const result = dehydrate(
      thenable,
      cleaned,
      unserializable,
      [],
      () => false,
      2,
    );

    expect(result.type).toBe('thenable');
    expect(result.name).toBe('Thenable');
    expect(result.inspectable).toBe(false);
  });

  it('should not throw for a pending null-prototype thenable', () => {
    const thenable = createNullPrototypeThenable();
    const cleaned = [];
    const unserializable = [];

    const result = dehydrate(
      thenable,
      cleaned,
      unserializable,
      [],
      () => false,
    );

    expect(result.type).toBe('thenable');
    expect(result.name).toBe('Thenable');
  });

  it('should dehydrate a null-prototype thenable property without an exception', () => {
    const thenable = createNullPrototypeThenable();
    const cleaned = [];
    const unserializable = [];

    const result = dehydrate(
      {value: thenable},
      cleaned,
      unserializable,
      [],
      () => false,
    );

    expect(result.value.type).toBe('thenable');
    expect(result.value.name).toBe('Thenable');
    expect(result.value.preview_short).toBe('Thenable');
  });

  it('should preserve toString() for thenables that have one', () => {
    const thenable = {
      then() {},
      toString() {
        return 'CustomThenable';
      },
    };
    const cleaned = [];
    const unserializable = [];

    const result = dehydrate(
      thenable,
      cleaned,
      unserializable,
      [],
      () => false,
    );

    expect(result.type).toBe('thenable');
    expect(result.name).toBe('CustomThenable');
  });
});
