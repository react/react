/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// data-* and aria-* attributes accept boolean values, which are stringified
// ("true"/"false") rather than treated as boolean attribute presence.
export default function isDataOrAriaAttribute(name: string): boolean {
  const prefix = name.slice(0, 5).toLowerCase();
  return prefix === 'data-' || prefix === 'aria-';
}
