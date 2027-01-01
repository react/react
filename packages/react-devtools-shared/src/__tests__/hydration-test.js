/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {dehydrate} from 'react-devtools-shared/src/hydration';

describe('dehydrate', () => {
  it('should fall back to Iterator for opaque iterators without a toStringTag', () => {
    const opaqueIterator = {};
    opaqueIterator[Symbol.iterator] = () => opaqueIterator;

    const cleaned = [];
    const unserializable = [];

    const result = dehydrate(
      opaqueIterator,
      cleaned,
      unserializable,
      [],
      () => false,
    );

    expect(result.type).toBe('opaque_iterator');
    expect(result.name).toBe('Iterator');
    expect(result.preview_short).toBe('Iterator');
  });

  it('should preserve a custom toStringTag on opaque iterators', () => {
    const opaqueIterator = {[Symbol.toStringTag]: 'CustomIterator'};
    opaqueIterator[Symbol.iterator] = () => opaqueIterator;

    const cleaned = [];
    const unserializable = [];

    const result = dehydrate(
      opaqueIterator,
      cleaned,
      unserializable,
      [],
      () => false,
    );

    expect(result.type).toBe('opaque_iterator');
    expect(result.name).toBe('CustomIterator');
  });
});
