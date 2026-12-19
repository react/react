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

// Cases that ReactResumingFuzz found, reduced and written out.

let React;
let ReactNoop;
let Scheduler;
let act;
let assertLog;
let waitFor;
let waitForAll;
let startTransition;
let useState;
let useEffect;

describe('ReactResumingRegressions', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    startTransition = React.startTransition;
    useState = React.useState;
    useEffect = React.useEffect;

    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    assertLog = InternalTestUtils.assertLog;
    waitFor = InternalTestUtils.waitFor;
    waitForAll = InternalTestUtils.waitForAll;
  });

  it('does not include a waiting update in an urgent one to the same state', async () => {
    let setLog;
    let setCount;
    let setInput;
    function Counter() {
      const [count, _setCount] = useState(0);
      const [input, _setInput] = useState('');
      setCount = _setCount;
      setInput = _setInput;
      return `${count}${input}`;
    }
    function Page() {
      const [log, _setLog] = useState('');
      setLog = _setLog;
      Scheduler.log('Page:' + log);
      return (
        <>
          {log + ' '}
          <Counter />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Page />));
    assertLog(['Page:']);

    startTransition(() => {
      setLog(s => s + 'A');
      setCount(1);
    });
    // Commits the alternate of the page, so the transition works on the fiber
    // that it mounted with. That's the one that `setLog` knows.
    ReactNoop.flushSync(() => setInput('x'));
    await waitFor(['Page:A']);
    // That fiber belongs to the paused tree now, so this creates a third one.
    ReactNoop.flushSync(() => setInput('y'));
    // This has to render together with the first transition, so that starts
    // over. It works on the second fiber.
    startTransition(() => setCount(2));
    await waitFor(['Page:A']);
    // Both fibers that `setLog` knows look like nothing is waiting.
    ReactNoop.flushSync(() => setLog(s => s + 'B'));
    assertLog(['Page:B']);
    expect(root).toMatchRenderedOutput('B 0y');
    await waitForAll(['Page:AB']);
    expect(root).toMatchRenderedOutput('AB 2y');
  });

  it('unmounts what was mounted while the deletion of its parent was paused', async () => {
    let setPage;
    let setShown;
    function Child() {
      useEffect(() => {
        Scheduler.log('mount');
        return () => Scheduler.log('unmount');
      }, []);
      return 'Child';
    }
    function Section() {
      const [shown, _setShown] = useState(false);
      setShown = _setShown;
      return shown ? <Child /> : null;
    }
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      Scheduler.log('Page' + page);
      return page === 0 ? (
        <div>
          <Section />
        </div>
      ) : (
        'empty'
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Page />));
    assertLog(['Page0']);

    // This deletes the section.
    startTransition(() => setPage(1));
    await waitFor(['Page1']);
    ReactNoop.flushSync(() => setShown(true));
    assertLog(['mount']);
    expect(root).toMatchRenderedOutput(<div>Child</div>);
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['unmount']
        : ['Page1', 'unmount'],
    );
    expect(root).toMatchRenderedOutput('empty');
  });
});
