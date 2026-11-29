/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const {getChunkFiles} = require(
  'react-server-dom-webpack/src/ReactFlightWebpackPlugin',
);

describe('ReactFlightWebpackPlugin', () => {
  it('skips non-JavaScript assets before the chunk JavaScript file', () => {
    expect(
      getChunkFiles({id: 'client0', files: ['client0.css', 'client0.js']}),
    ).toEqual(['client0', 'client0.js']);
  });

  it('skips hot-update files before the chunk JavaScript file', () => {
    expect(
      getChunkFiles({
        id: 'client0',
        files: ['client0.hot-update.js', 'client0.js'],
      }),
    ).toEqual(['client0', 'client0.js']);
  });

  it('returns no files when a chunk has no JavaScript file', () => {
    expect(getChunkFiles({id: 'client0', files: ['client0.css']})).toEqual([]);
  });
});
