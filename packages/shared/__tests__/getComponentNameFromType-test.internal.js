/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails oncall+react_dom
 */

'use strict';

const getComponentNameFromType =
  require('shared/getComponentNameFromType').default;

const {
  REACT_CONSUMER_TYPE,
  REACT_FORWARD_REF_TYPE,
} = require('shared/ReactSymbols');

describe('getComponentNameFromType', () => {
  it('handles forwardRef types with a missing render function', () => {
    expect(
      getComponentNameFromType({
        $$typeof: REACT_FORWARD_REF_TYPE,
        render: null,
      }),
    ).toBe('ForwardRef');

    expect(
      getComponentNameFromType({
        $$typeof: REACT_FORWARD_REF_TYPE,
      }),
    ).toBe('ForwardRef');

    expect(
      getComponentNameFromType({
        $$typeof: REACT_FORWARD_REF_TYPE,
        displayName: 'MyForwardRef',
        render: null,
      }),
    ).toBe('MyForwardRef');
  });

  it('still describes forwardRef types with a named render function', () => {
    function MyRender() {}
    expect(
      getComponentNameFromType({
        $$typeof: REACT_FORWARD_REF_TYPE,
        render: MyRender,
      }),
    ).toBe('ForwardRef(MyRender)');
  });

  it('handles consumer types with a missing context', () => {
    expect(
      getComponentNameFromType({
        $$typeof: REACT_CONSUMER_TYPE,
        _context: null,
      }),
    ).toBe('Context.Consumer');
  });

  it('still describes consumer types with a named context', () => {
    expect(
      getComponentNameFromType({
        $$typeof: REACT_CONSUMER_TYPE,
        _context: {displayName: 'MyContext'},
      }),
    ).toBe('MyContext.Consumer');
  });

  it('handles consumer types with a non-string context displayName', () => {
    expect(
      getComponentNameFromType({
        $$typeof: REACT_CONSUMER_TYPE,
        _context: {displayName: Symbol('MyContext')},
      }),
    ).toBe('Context.Consumer');
  });
});
