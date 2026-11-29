/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {LRUCache} from '../src/shared/RunReactCompiler';

describe('LRUCache', () => {
  it('keeps other entries when a non-head entry is read', () => {
    const cache = new LRUCache<string, string>(10);
    cache.push('a', 'A');
    cache.push('b', 'B');
    cache.push('c', 'C');

    expect(cache.get('a')).toBe('A');
    expect(cache.get('b')).toBe('B');
    expect(cache.get('c')).toBe('C');
    expect(cache.get('a')).toBe('A');
  });

  it('keeps entries when reading across the end of the array', () => {
    const cache = new LRUCache<string, string>(3);
    cache.push('a', 'A');
    cache.push('b', 'B');
    cache.push('c', 'C');
    cache.push('d', 'D');

    expect(cache.get('a')).toBe(null);
    expect(cache.get('b')).toBe('B');
    expect(cache.get('c')).toBe('C');
    expect(cache.get('d')).toBe('D');
  });

  it('evicts the least recently used entry', () => {
    const cache = new LRUCache<string, string>(3);
    cache.push('a', 'A');
    cache.push('b', 'B');
    cache.push('c', 'C');
    cache.get('a');
    cache.push('d', 'D');

    expect(cache.get('b')).toBe(null);
    expect(cache.get('a')).toBe('A');
    expect(cache.get('c')).toBe('C');
    expect(cache.get('d')).toBe('D');
  });
});
