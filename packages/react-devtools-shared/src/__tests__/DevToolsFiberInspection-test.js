/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {areEqualRects} from 'react-devtools-shared/src/backend/fiber/shared/DevToolsFiberInspection';

describe('areEqualRects', () => {
  const rect = {x: 1, y: 2, width: 3, height: 4};

  it('should treat null and empty arrays as expected', () => {
    expect(areEqualRects(null, null)).toBe(true);
    expect(areEqualRects(null, [rect])).toBe(false);
    expect(areEqualRects([], [])).toBe(true);
  });

  it('should handle null rect entries without throwing', () => {
    expect(areEqualRects([null], [null])).toBe(true);
    expect(areEqualRects([null], [rect])).toBe(false);
    expect(areEqualRects([rect], [null])).toBe(false);
  });

  it('should compare rect coordinates', () => {
    expect(areEqualRects([rect], [{...rect}])).toBe(true);
    expect(areEqualRects([rect], [{...rect, x: 9}])).toBe(false);
  });
});
