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
let Scheduler;
let container;
let Suspense;

describe('ReactDOMResumingIssues', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    Suspense = React.Suspense;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  async function settle(rounds = 20) {
    for (let i = 0; i < rounds; i++) {
      for (let j = 0; j < 5; j++) {
        await null;
      }
      Scheduler.unstable_flushNumberOfYields(1000);
      Scheduler.unstable_advanceTime(100);
      jest.advanceTimersByTime(100);
    }
    Scheduler.unstable_clearLog();
  }

  // Without this, what it waits for commits right away.
  // @gate alwaysThrottleRetries
  it('#37762: a throttled commit that flushes effects which update its root', async () => {
    let value = 0;
    const listeners = new Set();
    function Value() {
      return React.useSyncExternalStore(
        l => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        () => value,
      );
    }
    let resolve;
    const Lazy = React.lazy(() => new Promise(r => (resolve = r)));
    function Writer() {
      React.useEffect(() => {
        value = 1;
        listeners.forEach(l => l());
      }, []);
      return 'b';
    }
    const containerB = document.createElement('div');
    const rootA = ReactDOMClient.createRoot(container);
    const rootB = ReactDOMClient.createRoot(containerB);
    rootA.render(
      <>
        <Value />
        <Suspense fallback="loading">
          <Lazy />
        </Suspense>
      </>,
    );
    await null;
    Scheduler.unstable_flushAllWithoutAsserting();
    resolve({default: () => 'content'});
    for (let i = 0; i < 5; i++) {
      await null;
    }
    Scheduler.unstable_flushAllWithoutAsserting();
    expect(container.textContent).toBe('0loading');
    rootB.render(<Writer />);
    await null;
    Scheduler.unstable_flushUntilNextPaint();
    jest.advanceTimersByTime(400);
    await settle();
    expect(container.textContent).toBe('1content');
  });

  // Without this, what it waits for commits right away.
  // @gate alwaysThrottleRetries
  it('#37762: the update is above the boundary', async () => {
    let value = 0;
    const listeners = new Set();
    let resolve;
    const Lazy = React.lazy(() => new Promise(r => (resolve = r)));
    let setCount;
    const seen = [];
    function App() {
      const v = React.useSyncExternalStore(
        l => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        () => value,
      );
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      React.useLayoutEffect(() => {
        seen.push(v + ' ' + count);
      });
      return (
        <>
          {v + ' ' + count + ' '}
          <Suspense fallback="loading">
            <Lazy />
          </Suspense>
        </>
      );
    }
    function Writer() {
      React.useEffect(() => {
        value = 1;
        // Both are in the same render.
        setCount(1);
        listeners.forEach(l => l());
      }, []);
      return 'b';
    }
    const containerB = document.createElement('div');
    const rootA = ReactDOMClient.createRoot(container);
    const rootB = ReactDOMClient.createRoot(containerB);
    rootA.render(<App />);
    await null;
    Scheduler.unstable_flushAllWithoutAsserting();
    resolve({default: () => 'content'});
    for (let i = 0; i < 5; i++) {
      await null;
    }
    Scheduler.unstable_flushAllWithoutAsserting();
    expect(container.textContent).toBe('0 0 loading');
    rootB.render(<Writer />);
    await null;
    Scheduler.unstable_flushUntilNextPaint();
    const mutations = [];
    const observer = new MutationObserver(() => {});
    observer.observe(container, {
      childList: true,
      characterData: true,
      subtree: true,
      characterDataOldValue: true,
    });
    jest.advanceTimersByTime(400);
    observer.takeRecords().forEach(r => mutations.push(r.oldValue));
    const right = container.textContent;
    await settle();
    expect({right, end: container.textContent, seen, mutations}).toEqual({
      right: expect.stringMatching(/^1 /),
      end: '1 1 content',
      seen: expect.arrayContaining(['0 0', '1 1']),
      mutations: expect.anything(),
    });
  });
});
