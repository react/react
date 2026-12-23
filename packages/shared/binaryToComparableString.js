/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Turns a TypedArray or ArrayBuffer into a string that can be used for comparison
// in a Map to see if the bytes are the same.
export default function binaryToComparableString(
  view: $ArrayBufferView,
): string {
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  let result = '';
  // String.fromCharCode.apply spreads every byte as a separate argument,
  // which hits the engine argument limit for large values. Convert in
  // chunks so large binary values can be compared too.
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    result += String.fromCharCode.apply(
      String,
      bytes.subarray(i, i + chunkSize),
    );
  }
  return result;
}
