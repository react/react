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

  it('bug 1: Fragment ref updates when children stay the same', async () => {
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

  it('bug 3: nested deferred context propagation does not corrupt permanent return pointers', async () => {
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
    // Render a transition that changes theme AND updates section (so section is a work fiber
    // whose child Inner is a work fiber sharing permanent innerChildren), and Async suspends
    // so Suspense propagates context into primaryChildFragment!
    // Urgent render: section renders (work fiber), Inner bails out (work fiber sharing permanent <b>),
    // Async suspends -> Suspense unwinds & commits fallback -> calls propagateParentContextChangesToDeferredTree!
    // Wait: first test with an Activity that stays visible OR Suspense that unwinds and resumes:
    await act(() => {
      setTheme('dark');
      setBump(1);
      setSuspend(true);
    });
    // Now unsuspend without touching Inner so Inner's permanent children still have corrupted .return!
    await act(() => {
      setSuspend(false);
    });
    // Now move mouse between <b> (inside Inner, still on screen because transition suspended!) and <em>!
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
