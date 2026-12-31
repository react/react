/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  didStatefulHookChange,
  getChangedHooksIndices,
} from 'react-devtools-shared/src/backend/fiber/shared/DevToolsFiberChangeDetection';

function createHooksNode(name, value) {
  return {
    name,
    value,
    subHooks: [],
    isStateEditable: name === 'State',
  };
}

describe('DevToolsFiberChangeDetection', () => {
  describe('didStatefulHookChange', () => {
    it('should not report a change when a stateful value is NaN in both trees', () => {
      const prev = createHooksNode('State', NaN);
      const next = createHooksNode('State', NaN);

      expect(didStatefulHookChange(prev, next)).toBe(false);
    });

    it('should report a change when a stateful value changes from NaN to a number', () => {
      const prev = createHooksNode('State', NaN);
      const next = createHooksNode('State', 1);

      expect(didStatefulHookChange(prev, next)).toBe(true);
    });

    it('should report a change when a stateful value changes', () => {
      const prev = createHooksNode('State', 1);
      const next = createHooksNode('State', 2);

      expect(didStatefulHookChange(prev, next)).toBe(true);
    });

    it('should not report a change for non-stateful hooks', () => {
      const prev = createHooksNode('Context', NaN);
      const next = createHooksNode('Context', 1);

      expect(didStatefulHookChange(prev, next)).toBe(false);
    });
  });

  describe('getChangedHooksIndices', () => {
    it('should not include a hook whose NaN state did not change', () => {
      const prevHooks = [createHooksNode('State', NaN)];
      const nextHooks = [createHooksNode('State', NaN)];

      expect(getChangedHooksIndices(prevHooks, nextHooks)).toEqual([]);
    });

    it('should include a hook whose state changed', () => {
      const prevHooks = [
        createHooksNode('State', NaN),
        createHooksNode('State', 1),
      ];
      const nextHooks = [
        createHooksNode('State', NaN),
        createHooksNode('State', 2),
      ];

      expect(getChangedHooksIndices(prevHooks, nextHooks)).toEqual([1]);
    });
  });
});
