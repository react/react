/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

let React;
let ReactTestRenderer;
let act;

describe('ReactPermanentTreeConformanceTR', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactTestRenderer = require('react-test-renderer');
    ({act} = require('internal-test-utils'));
  });

  it('getPublicRootInstance returns first child during effects of partial root update', async () => {
    let setCount;
    let tr;
    let instInEffect = 'NOT_RUN';
    function Counter() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      React.useLayoutEffect(() => {
        if (count === 1) {
          instInEffect = tr.getInstance();
        }
      }, [count]);
      return <span count={count} />;
    }
    class First extends React.Component {
      render() {
        return <div />;
      }
    }
    await act(() => {
      tr = ReactTestRenderer.create([<First key="a" />, <Counter key="b" />]);
    });
    const initialInst = tr.getInstance();
    expect(initialInst).toBeInstanceOf(First);
    await act(() => setCount(1));
    expect(instInEffect).toBe(initialInst);
  });

  it('does not leak internal direct-updates array via getInstance or testInstance.instance', async () => {
    let setCount;
    let tr;
    let rootInstanceInEffect = 'NOT_RUN';
    let childInstanceInEffect = 'NOT_RUN';
    function Counter() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      React.useLayoutEffect(() => {
        if (count === 1) {
          rootInstanceInEffect = tr.getInstance();
          childInstanceInEffect = tr.root.instance;
        }
      }, [count]);
      return <span count={count} />;
    }
    await act(() => {
      tr = ReactTestRenderer.create(<Counter />);
    });
    expect(tr.getInstance()).toBe(null);
    expect(tr.root.instance).toBe(null);
    await act(() => setCount(1));
    expect(rootInstanceInEffect).toBe(null);
    expect(childInstanceInEffect).toBe(null);
  });
});
