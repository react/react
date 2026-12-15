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
});
