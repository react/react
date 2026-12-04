/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment node
 */

'use strict';

let React;
let ReactNoop;
let Scheduler;
let act;
let waitFor;
let Activity;
let Suspense;
let useState;
let startTransition;

describe('async action that settles before the fallback commits', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    waitFor = InternalTestUtils.waitFor;
    Activity = React.Activity;
    Suspense = React.Suspense;
    useState = React.useState;
    startTransition = React.startTransition;
  });

  it('retries the boundary', async () => {
    let setCount;
    let setMode;
    function Counter() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      Scheduler.log('Counter ' + count);
      return <span prop={count} />;
    }
    function Fallback() {
      Scheduler.log('Fallback');
      return <span prop="loading" />;
    }
    const content = (
      <Suspense fallback={<Fallback />}>
        <Counter />
      </Suspense>
    );
    function App() {
      const [mode, _setMode] = useState('hidden');
      setMode = _setMode;
      return <Activity mode={mode}>{content}</Activity>;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();

    // Start an async action and keep it pending
    let finishAction;
    startTransition(async () => {
      setCount(1);
      await new Promise(resolve => (finishAction = resolve));
    });

    // The hidden content suspends on the action. Yield after the fallback has
    // rendered but before it commits, and let the action finish in that gap.
    await waitFor(['Fallback']);
    finishAction();
    for (let i = 0; i < 10; i++) {
      await null;
    }
    await act(() => {});
    Scheduler.unstable_clearLog();

    await act(() => setMode('visible'));
    Scheduler.unstable_clearLog();

    expect(root).toMatchRenderedOutput(<span prop={1} />);
  });

  it('retries a boundary that suspended on useTransition state', async () => {
    let setMode;
    let start;
    function Counter() {
      const [count] = useState(0);
      start = React.useTransition()[1];
      Scheduler.log('Counter ' + count);
      return <span prop={count} />;
    }
    function Fallback() {
      Scheduler.log('Fallback');
      return <span prop="loading" />;
    }
    const content = (
      <Suspense fallback={<Fallback />}>
        <Counter />
      </Suspense>
    );
    function App() {
      const [mode, _setMode] = useState('hidden');
      setMode = _setMode;
      return <Activity mode={mode}>{content}</Activity>;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();

    // Start an async action and keep it pending
    let finishAction;
    start(async () => {
      await new Promise(resolve => (finishAction = resolve));
    });

    // The hidden content suspends on the action. Yield after the fallback has
    // rendered but before it commits, and let the action finish in that gap.
    await waitFor(['Counter 0', 'Fallback']);
    finishAction();
    for (let i = 0; i < 10; i++) {
      await null;
    }
    await act(() => {});
    Scheduler.unstable_clearLog();

    await act(() => setMode('visible'));
    Scheduler.unstable_clearLog();

    expect(root).toMatchRenderedOutput(<span prop={0} />);
  });
});
