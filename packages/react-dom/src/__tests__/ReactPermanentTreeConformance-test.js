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
let ReactDOMClient;
let act;
let container;

describe('ReactPermanentTreeConformance', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    ({act} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  it('updates the ref of a Fragment with the same children', async () => {
    const calls = [];
    const refA = inst => calls.push(['A', inst !== null]);
    const refB = inst => calls.push(['B', inst !== null]);
    const children = <p>same</p>;
    function App({useB}) {
      return (
        <React.Fragment ref={useB ? refB : refA}>{children}</React.Fragment>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App useB={false} />));
    expect(calls).toEqual([['A', true]]);
    await act(() => root.render(<App useB={true} />));
    expect(calls).toEqual([
      ['A', true],
      ['A', false],
      ['B', true],
    ]);
  });

  it('keeps the parents of what bails out below a changed context', async () => {
    const Theme = React.createContext('light');
    const log = [];
    let setTheme;
    let setBump;
    let setSuspend;
    const data = new Promise(() => {});
    // Inner shares its children when it bails out inside a work fiber parent.
    const innerChildren = (
      <>
        <b>inside</b>
        <i>also</i>
      </>
    );
    const Inner = React.memo(function Inner() {
      return innerChildren;
    });
    function Async() {
      const [s, _s] = React.useState(false);
      setSuspend = _s;
      return s ? React.use(data) : null;
    }
    const inner = <Inner />;
    function App() {
      const [theme, _setTheme] = React.useState('light');
      const [bump, _setBump] = React.useState(0);
      setTheme = _setTheme;
      setBump = _setBump;
      return (
        <div
          onMouseEnter={() => log.push('enter')}
          onMouseLeave={() => log.push('leave')}>
          <Theme value={theme}>
            <React.Suspense fallback="loading">
              <section data-bump={bump}>
                {inner}
                <Async />
              </section>
            </React.Suspense>
          </Theme>
          <em>outside</em>
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    // The section renders again and Inner bails out, so it shares its children.
    // Then Async suspends, and the new theme is passed on to everything in the
    // boundary.
    await act(() => {
      setTheme('dark');
      setBump(1);
      setSuspend(true);
    });
    await act(() => {
      setSuspend(false);
    });
    // The common parent is found through those pointers.
    const b = container.querySelector('b');
    const em = container.querySelector('em');
    b.dispatchEvent(
      new MouseEvent('mouseout', {
        bubbles: true,
        cancelable: true,
        relatedTarget: em,
      }),
    );
    em.dispatchEvent(
      new MouseEvent('mouseout', {
        bubbles: true,
        cancelable: true,
        relatedTarget: b,
      }),
    );
    expect(log).toEqual([]);
  });
});
