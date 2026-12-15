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
let Suspense;
let waitForAll;
let assertConsoleErrorDev;

let textCache;

describe('ReactSuspenseThrottle', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    Suspense = React.Suspense;

    const InternalTestUtils = require('internal-test-utils');
    waitForAll = InternalTestUtils.waitForAll;
    assertConsoleErrorDev = InternalTestUtils.assertConsoleErrorDev;

    textCache = new Map();
  });

  function resolveText(text) {
    const record = textCache.get(text);
    if (record === undefined) {
      textCache.set(text, {status: 'resolved', value: text});
    } else if (record.status === 'pending') {
      record.status = 'resolved';
      record.resolve();
    }
  }

  function readText(text) {
    let record = textCache.get(text);
    if (record === undefined) {
      let resolve;
      const promise = new Promise(r => (resolve = r));
      record = {status: 'pending', value: promise, resolve};
      textCache.set(text, record);
    }
    if (record.status === 'pending') {
      Scheduler.log(`Suspend! [${text}]`);
      throw record.value;
    }
    return text;
  }

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  function AsyncText({text}) {
    readText(text);
    Scheduler.log(text);
    return text;
  }

  // Advance both the Scheduler clock, which React reads with `now()`, and the
  // fake timers, which React uses to schedule throttled work.
  function advanceTimers(ms) {
    Scheduler.unstable_advanceTime(ms);
    jest.advanceTimersByTime(ms);
  }

  // The outer boundary's content reveals the inner boundary's fallback. That
  // commit is throttled from when the outer fallback appeared, whether or not
  // retries are always throttled.
  function App() {
    return (
      <Suspense fallback={<Text text="Loading..." />}>
        <AsyncText text="A" />
        <Suspense fallback={<Text text="Loading B..." />}>
          <AsyncText text="B" />
        </Suspense>
      </Suspense>
    );
  }

  async function renderFallback(root) {
    root.render(<App />);
    await waitForAll([
      'Suspend! [A]',
      'Loading...',
      // pre-warming
      'Suspend! [A]',
      'Suspend! [B]',
      'Loading B...',
    ]);
    expect(root).toMatchRenderedOutput('Loading...');
  }

  async function resolveA() {
    advanceTimers(100);
    resolveText('A');
    await waitForAll(['A', 'Suspend! [B]', 'Loading B...']);
  }

  // @gate enableSuspenseThrottleConfig
  it('throttles reveals by the unstable_suspenseThrottle root option', async () => {
    const root = ReactNoop.createRoot({unstable_suspenseThrottle: 1000});
    await renderFallback(root);

    await resolveA();
    expect(root).toMatchRenderedOutput('Loading...');

    // Without the option, A would reveal 300ms after the fallback appeared.
    advanceTimers(200);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('Loading...');

    advanceTimers(650);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('Loading...');

    advanceTimers(50);
    await waitForAll([
      // pre-warming
      'Suspend! [B]',
    ]);
    expect(root).toMatchRenderedOutput('ALoading B...');
  });

  // @gate enableSuspenseThrottleConfig
  it('does not throttle reveals when unstable_suspenseThrottle is 0', async () => {
    const root = ReactNoop.createRoot({unstable_suspenseThrottle: 0});
    await renderFallback(root);

    // A reveals as soon as it's ready.
    advanceTimers(100);
    resolveText('A');
    await waitForAll([
      'A',
      'Suspend! [B]',
      'Loading B...',
      // pre-warming
      'Suspend! [B]',
    ]);
    expect(root).toMatchRenderedOutput('ALoading B...');
  });

  // @gate enableSuspenseThrottleConfig || !__DEV__
  it('warns about an invalid unstable_suspenseThrottle root option and uses the default', async () => {
    const root = ReactNoop.createRoot({unstable_suspenseThrottle: -1});
    assertConsoleErrorDev(
      [
        'The `unstable_suspenseThrottle` root option must be a finite number greater ' +
          'than or equal to 0, but received `-1`. The default throttle will ' +
          'be used instead.',
      ],
      {withoutStack: true},
    );
    await renderFallback(root);

    await resolveA();
    expect(root).toMatchRenderedOutput('Loading...');

    advanceTimers(150);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('Loading...');

    advanceTimers(50);
    await waitForAll([
      // pre-warming
      'Suspend! [B]',
    ]);
    expect(root).toMatchRenderedOutput('ALoading B...');
  });

  // @gate !enableSuspenseThrottleConfig
  it('ignores the unstable_suspenseThrottle root option without enableSuspenseThrottleConfig', async () => {
    const root = ReactNoop.createRoot({unstable_suspenseThrottle: 1000});
    await renderFallback(root);

    await resolveA();
    expect(root).toMatchRenderedOutput('Loading...');

    advanceTimers(150);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('Loading...');

    advanceTimers(50);
    await waitForAll([
      // pre-warming
      'Suspend! [B]',
    ]);
    expect(root).toMatchRenderedOutput('ALoading B...');
  });

  function Siblings({throttleA}) {
    return (
      <>
        <Suspense
          unstable_throttle={throttleA}
          fallback={<Text text="Loading A..." />}>
          <AsyncText text="A" />
        </Suspense>
        <Suspense fallback={<Text text="Loading B..." />}>
          <AsyncText text="B" />
        </Suspense>
      </>
    );
  }

  async function renderFallbacks(root, throttleA) {
    root.render(<Siblings throttleA={throttleA} />);
    await waitForAll([
      'Suspend! [A]',
      'Loading A...',
      'Suspend! [B]',
      'Loading B...',
      // pre-warming
      'Suspend! [A]',
      'Suspend! [B]',
    ]);
    expect(root).toMatchRenderedOutput('Loading A...Loading B...');
  }

  // When the throttles match the default, this is the same as the behavior
  // without enableSuspenseThrottleConfig, as long as reveals are throttled.
  // @gate alwaysThrottleRetries || enableSuspenseThrottleConfig
  it('reveals a configured and an unconfigured sibling together when their throttles match', async () => {
    // No root option, so B uses the 300ms default, the same as A.
    const root = ReactNoop.createRoot();
    await renderFallbacks(root, 300);

    // Both resolve 100ms after their fallbacks appeared. Both are throttled
    // until 300ms.
    advanceTimers(100);
    resolveText('A');
    resolveText('B');
    await waitForAll(['A', 'B']);
    expect(root).toMatchRenderedOutput('Loading A...Loading B...');

    advanceTimers(150);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('Loading A...Loading B...');

    // They're ready at the same time, so they reveal in a single commit,
    // without rendering again.
    advanceTimers(50);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('AB');
  });

  // @gate enableSuspenseThrottleConfig && alwaysThrottleRetries
  it('reveals an unconfigured sibling according to the root throttle', async () => {
    // B uses the root's 1000ms throttle. A has its own 300ms throttle.
    const root = ReactNoop.createRoot({unstable_suspenseThrottle: 1000});
    await renderFallbacks(root, 300);

    advanceTimers(100);
    resolveText('A');
    resolveText('B');
    await waitForAll(['A', 'B']);
    expect(root).toMatchRenderedOutput('Loading A...Loading B...');

    // A commits and B immediately renders again, preparing its pending commit.
    advanceTimers(200);
    await waitForAll(['A', 'B']);
    expect(root).toMatchRenderedOutput('ALoading B...');

    // The sibling reveal did not move B's deadline.
    advanceTimers(650);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('ALoading B...');

    advanceTimers(50);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('AB');
  });

  // @gate enableSuspenseThrottleConfig && alwaysThrottleRetries
  it('reveals a sibling with unstable_throttle={0} without waiting for an unconfigured sibling', async () => {
    const root = ReactNoop.createRoot();
    await renderFallbacks(root, 0);

    advanceTimers(100);
    resolveText('A');
    resolveText('B');
    // Both render, but only A is ready. React renders again right away so that
    // only A reveals.
    await waitForAll(['A', 'B', 'A', 'B']);
    expect(root).toMatchRenderedOutput('ALoading B...');

    // A opted out, so B still reveals at 300ms.
    advanceTimers(100);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('ALoading B...');

    advanceTimers(100);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('AB');
  });

  // @gate enableSuspenseList
  it('reveals a "together" list whose fallbacks appeared at different times', async () => {
    const SuspenseList = React.unstable_SuspenseList;
    const root = ReactNoop.createRoot();
    let resolve;
    const data = new Promise(r => (resolve = r));

    const a = data.then(() => 'A');
    const b = data.then(() => 'B');

    function List({showB}) {
      return (
        <SuspenseList revealOrder="together">
          <Suspense fallback="a">{a}</Suspense>
          {showB && <Suspense fallback="b">{b}</Suspense>}
        </SuspenseList>
      );
    }

    root.render(<List showB={false} />);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('a');

    advanceTimers(100);
    root.render(<List showB={true} />);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('ab');

    advanceTimers(50);
    resolve();
    await waitForAll([]);

    // A's default throttle expires at 300ms, B's at 400ms. Neither
    // boundary will ping the list again after the first deadline.
    advanceTimers(150);
    await waitForAll([]);
    if (gate(flags => flags.enableSuspenseThrottleConfig)) {
      expect(root).toMatchRenderedOutput('ab');
    }

    advanceTimers(100);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('AB');
  });

  // @gate enableSuspenseList && enableSuspenseThrottleConfig
  it('keeps a "together" list pending while an independent sibling reveals', async () => {
    const SuspenseList = React.unstable_SuspenseList;
    const root = ReactNoop.createRoot();
    let resolve;
    const data = new Promise(r => (resolve = r));

    root.render(
      <>
        <SuspenseList revealOrder="together">
          <Suspense unstable_throttle={100} fallback="a">
            {data.then(() => 'A')}
          </Suspense>
          <Suspense unstable_throttle={500} fallback="b">
            {data.then(() => 'B')}
          </Suspense>
        </SuspenseList>
        <Suspense unstable_throttle={200} fallback="c">
          {data.then(() => 'C')}
        </Suspense>
      </>,
    );
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('abc');

    advanceTimers(50);
    resolve();
    await waitForAll([]);
    advanceTimers(50);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('abc');

    advanceTimers(100);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('abC');

    advanceTimers(300);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('ABC');
  });

  // @gate enableSuspenseList && enableSuspenseThrottleConfig
  it('reveals nested content independently inside visible rows of a "together" list', async () => {
    const SuspenseList = React.unstable_SuspenseList;
    const root = ReactNoop.createRoot();
    let resolve;
    const data = new Promise(r => (resolve = r));

    root.render(
      <SuspenseList revealOrder="together">
        <Suspense fallback="Loading row 1">
          1
          <Suspense fallback="a" unstable_throttle={100}>
            {data.then(() => 'A')}
          </Suspense>
        </Suspense>
        <Suspense fallback="Loading row 2">
          2
          <Suspense fallback="b" unstable_throttle={500}>
            {data.then(() => 'B')}
          </Suspense>
        </Suspense>
      </SuspenseList>,
    );
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('1a2b');

    advanceTimers(50);
    resolve();
    await waitForAll([]);

    // Only the outer boundaries participate in the list's reveal.
    advanceTimers(50);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('1A2b');

    advanceTimers(400);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('1A2B');
  });

  // @gate enableSuspenseList && enableSuspenseThrottleConfig
  it('coordinates rows through an intervening "independent" list', async () => {
    const SuspenseList = React.unstable_SuspenseList;
    const root = ReactNoop.createRoot();
    let resolve;
    const data = new Promise(r => (resolve = r));
    root.render(
      <SuspenseList revealOrder="together">
        <Suspense fallback="a" unstable_throttle={300}>
          {data.then(() => 'A')}
        </Suspense>
        <SuspenseList revealOrder="independent">
          <Suspense fallback="b" unstable_throttle={0}>
            {data.then(() => 'B')}
          </Suspense>
          <Suspense fallback="c" unstable_throttle={100}>
            {data.then(() => 'C')}
          </Suspense>
        </SuspenseList>
      </SuspenseList>,
    );
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('abc');

    advanceTimers(50);
    resolve();
    await waitForAll([]);
    advanceTimers(50);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('abc');

    advanceTimers(200);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('ABC');
  });

  // @gate enableSuspenseThrottleConfig
  it('ignores the deadline of a fallback hidden by a revealing parent', async () => {
    let resolveOuter;
    let resolveInner;
    const outer = new Promise(resolve => (resolveOuter = resolve));
    const inner = new Promise(resolve => (resolveInner = resolve));
    function Content({suspend}) {
      if (suspend) {
        React.use(outer);
        Scheduler.log('Outer');
      }
      return (
        <Suspense unstable_throttle={0} fallback="Loading inner">
          {inner}
        </Suspense>
      );
    }
    const root = ReactNoop.createRoot({unstable_suspenseThrottle: 0});
    function render(suspend) {
      root.render(
        <Suspense unstable_throttle={500} fallback="Loading outer">
          <Content suspend={suspend} />
        </Suspense>,
      );
    }
    render(false);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('Loading inner');

    advanceTimers(200);
    render(true);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('Loading outer');

    advanceTimers(100);
    resolveOuter();
    resolveInner('Ready');
    // Prepare the whole tree once. Only the outer fallback is visible.
    await waitForAll(['Outer']);
    expect(root).toMatchRenderedOutput('Loading outer');
    advanceTimers(380);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('Loading outer');
    advanceTimers(20);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('Ready');
  });

  // @gate enableSuspenseThrottleConfig
  it('cancels the remaining timer when a selective retry is unmounted', async () => {
    const root = ReactNoop.createRoot();
    const timers = jest.getTimerCount();
    await renderFallbacks(root, 0);
    resolveText('A');
    resolveText('B');
    await waitForAll(['A', 'B', 'A', 'B']);
    expect(root).toMatchRenderedOutput('ALoading B...');
    expect(jest.getTimerCount()).toBe(timers + 1);
    root.render(null);
    await waitForAll([]);
    expect(jest.getTimerCount()).toBe(timers);
  });

  // @gate enableSuspenseThrottleConfig
  it('reveals boundaries with different throttles after an unrelated transition interrupts them and suspends again', async () => {
    let setOtherText;
    function Other() {
      const [text, setText] = React.useState('O1');
      setOtherText = setText;
      return (
        <>
          <AsyncText text={text} />
          {text === 'O2' ? <AsyncText text="O2 (more)" /> : null}
        </>
      );
    }
    resolveText('O1');
    const root = ReactNoop.createRoot();
    root.render(
      <>
        <Suspense
          unstable_throttle={500}
          fallback={<Text text="Loading A..." />}>
          <AsyncText text="A" />
        </Suspense>
        <Suspense
          unstable_throttle={1000}
          fallback={<Text text="Loading B..." />}>
          <AsyncText text="B" />
        </Suspense>
        <Suspense fallback={<Text text="Loading other..." />}>
          <Other />
        </Suspense>
      </>,
    );
    await waitForAll([
      'Suspend! [A]',
      'Loading A...',
      'Suspend! [B]',
      'Loading B...',
      'O1',
      'Suspend! [A]',
      'Suspend! [B]',
    ]);
    expect(root).toMatchRenderedOutput('Loading A...Loading B...O1');

    // A transition that suspends, so it doesn't commit.
    React.startTransition(() => setOtherText('O2'));
    await waitForAll([
      'Suspend! [O2]',
      'Suspend! [O2 (more)]',
      'Loading other...',
      'Suspend! [A]',
      'Suspend! [B]',
    ]);

    // A and B are ready to reveal at different times, so React waits for A's
    // throttle and then renders again so that only A reveals.
    advanceTimers(100);
    resolveText('A');
    resolveText('B');
    await waitForAll([
      'Suspend! [O2]',
      'Suspend! [O2 (more)]',
      'Loading other...',
      'A',
      'B',
    ]);
    expect(root).toMatchRenderedOutput('Loading A...Loading B...O1');

    // Before A's throttle expires, the transition's first piece of data
    // resolves. Rendering it cancels the wait for A's throttle, then suspends
    // on more data and doesn't commit. A and B still need to render again,
    // even though nothing will ping them, since their data already resolved.
    advanceTimers(100);
    resolveText('O2');
    await waitForAll([
      'O2',
      'Suspend! [O2 (more)]',
      'Loading other...',
      'A',
      'B',
    ]);
    expect(root).toMatchRenderedOutput('Loading A...Loading B...O1');

    advanceTimers(300);
    await waitForAll([
      'A',
      'O2',
      'Suspend! [O2 (more)]',
      'Loading other...',
      'B',
    ]);
    expect(root).toMatchRenderedOutput('ALoading B...O1');

    advanceTimers(500);
    await waitForAll(['O2', 'Suspend! [O2 (more)]', 'Loading other...']);
    expect(root).toMatchRenderedOutput('ABO1');

    resolveText('O2 (more)');
    await waitForAll(['O2', 'O2 (more)']);
    expect(root).toMatchRenderedOutput('ABO2O2 (more)');
  });

  // @gate enableSuspenseThrottleConfig || !__DEV__
  it('warns about an invalid throttle prop when the boundary renders', async () => {
    const root = ReactNoop.createRoot();
    root.render(
      <Suspense unstable_throttle={-1} fallback={<Text text="Loading..." />}>
        <Text text="A" />
      </Suspense>,
    );
    await waitForAll(['A']);
    assertConsoleErrorDev([
      'The `unstable_throttle` prop on <Suspense> must be a finite number greater than ' +
        'or equal to 0, but received `-1`. The default throttle will be used ' +
        'instead.\n' +
        '    in Suspense (at **)',
    ]);
    expect(root).toMatchRenderedOutput('A');
  });
});
