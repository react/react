/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

let binaryToComparableString;

describe('binaryToComparableString', () => {
  beforeEach(() => {
    binaryToComparableString =
      require('shared/binaryToComparableString').default;
  });

  it('converts bytes to a comparable string', () => {
    expect(binaryToComparableString(new Uint8Array([]))).toBe('');
    expect(binaryToComparableString(new Uint8Array([104, 105]))).toBe('hi');
    expect(binaryToComparableString(new Uint8Array([0, 255, 128]))).toBe(
      '\x00\xff\x80',
    );
  });

  it('respects byteOffset and byteLength of views', () => {
    const buffer = new Uint8Array([1, 2, 3, 4, 5]).buffer;
    expect(binaryToComparableString(new Uint8Array(buffer, 1, 3))).toBe(
      '\x02\x03\x04',
    );
    expect(binaryToComparableString(new DataView(buffer, 2, 2))).toBe(
      '\x03\x04',
    );
  });

  it('handles large buffers without overflowing the argument limit', () => {
    // Regression test: applying the whole view to String.fromCharCode passes
    // every byte as a separate argument and throws a RangeError for buffers
    // of this size.
    const bytes = new Uint8Array(1024 * 1024);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = i % 256;
    }
    const result = binaryToComparableString(bytes);
    expect(result.length).toBe(bytes.length);
    expect(result.charCodeAt(0)).toBe(0);
    expect(result.charCodeAt(255)).toBe(255);
    expect(result.charCodeAt(256)).toBe(0);
    expect(result.charCodeAt(bytes.length - 1)).toBe(255);
    // Equal bytes produce equal strings, so the result works as a Map key.
    expect(binaryToComparableString(new Uint8Array(bytes))).toBe(result);
  });
});
