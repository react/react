/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

import {getChangedHooksIndices} from 'react-devtools-shared/src/backend/fiber/shared/DevToolsFiberChangeDetection';

describe('getChangedHooksIndices', () => {
  it('does not throw when the next hooks tree is shorter', () => {
    const prevHooks = [
      {name: 'State', isStateEditable: true, value: 1, subHooks: []},
      {name: 'State', isStateEditable: true, value: 2, subHooks: []},
    ];

    expect(getChangedHooksIndices(prevHooks, [])).toEqual([]);
    expect(getChangedHooksIndices(prevHooks, [prevHooks[0]])).toEqual([]);
  });

  it('returns changed stateful hook indices for matching trees', () => {
    const prevHooks = [
      {name: 'State', isStateEditable: true, value: 1, subHooks: []},
      {name: 'Memo', isStateEditable: false, value: 1, subHooks: []},
      {name: 'State', isStateEditable: true, value: 3, subHooks: []},
    ];
    const nextHooks = [
      {...prevHooks[0], value: 2},
      {...prevHooks[1], value: 99},
      {...prevHooks[2], value: 3},
    ];

    expect(getChangedHooksIndices(prevHooks, nextHooks)).toEqual([0]);
  });
});
