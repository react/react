/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  performReactRefresh,
  register,
} from 'react-refresh/src/ReactFreshRuntime';
import {REACT_MEMO_TYPE} from 'shared/ReactSymbols';

describe('canPreserveStateBetween', () => {
  it('should treat an absent memo compare as equivalent to null', () => {
    const prevType = {
      $$typeof: REACT_MEMO_TYPE,
      type: function Foo() {},
    };
    const nextType = {
      $$typeof: REACT_MEMO_TYPE,
      type: function Foo() {},
      compare: null,
    };

    register(prevType, 'memo-compare-nullish-test');
    register(nextType, 'memo-compare-nullish-test');

    const update = performReactRefresh();
    expect(update.staleFamilies.size).toBe(0);
  });
});
