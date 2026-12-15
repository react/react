/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment ./scripts/jest/ReactDOMServerIntegrationEnvironment
 */

'use strict';
import {
  insertNodesAndExecuteScripts,
  getVisibleChildren,
} from '../test-utils/FizzTestUtils';

let JSDOM;
let React;
let Suspense;
let ReactDOMFizzServer;
let Stream;
let document;
let writable;
let container;
let buffer = '';
let hasErrored = false;
let fatalError = undefined;
let pageTime;
let pageErrors;

describe('ReactDOMFizzSuspenseThrottle', () => {
  beforeEach(() => {
    jest.resetModules();
    JSDOM = require('jsdom').JSDOM;
    React = require('react');
    ReactDOMFizzServer = require('react-dom/server');
    Stream = require('stream');
    Suspense = React.Suspense;

    const jsdom = new JSDOM(
      '<!DOCTYPE html><html><head></head><body><div id="container">',
      {
        runScripts: 'dangerously',
      },
    );
    document = jsdom.window.document;
    container = document.getElementById('container');
    global.window = jsdom.window;

    // Fail on errors thrown by the page's scripts. Otherwise they're only
    // logged, and the console checks ignore logged errors in DEV.
    pageErrors = [];
    jsdom.window.addEventListener('error', event => {
      pageErrors.push(event.error);
    });

    // Control the page's clock and timers, so we can check exactly when the
    // runtime reveals each boundary. Start well after the runtime's target
    // metric so it doesn't shorten any throttles.
    pageTime = 10000;
    Object.defineProperty(jsdom.window.performance, 'now', {
      configurable: true,
      value: () => pageTime,
    });
    jsdom.window.clearTimeout = id => clearTimeout(id);
    jsdom.window.setTimeout = (cb, ms) => setTimeout(cb, ms);
    global.requestAnimationFrame = jsdom.window.requestAnimationFrame = cb =>
      setTimeout(cb);

    buffer = '';
    hasErrored = false;

    writable = new Stream.PassThrough();
    writable.setEncoding('utf8');
    writable.on('data', chunk => {
      buffer += chunk;
    });
    writable.on('error', error => {
      hasErrored = true;
      fatalError = error;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    expect(pageErrors).toEqual([]);
  });

  // Like the serverAct helper in other Fizz tests, but doesn't run the page's
  // timers, so that throttled boundaries don't reveal.
  async function serverAct(callback) {
    await callback();
    // Await one turn around the event loop.
    // This assumes that we'll flush everything we have so far.
    await new Promise(resolve => {
      setImmediate(resolve);
    });
    if (hasErrored) {
      throw fatalError;
    }
    const bufferedContent = buffer;
    buffer = '';
    const temp = document.createElement('body');
    temp.innerHTML = bufferedContent;
    await insertNodesAndExecuteScripts(temp, container, null);
    return bufferedContent;
  }

  // Advances the page's clock and runs its timers up to that time.
  function advancePageTimeTo(time) {
    const delta = time - pageTime;
    pageTime = time;
    jest.advanceTimersByTime(delta);
  }

  function createAsyncText(text) {
    let resolved = false;
    const Component = function () {
      if (!resolved) {
        throw promise;
      }
      return text;
    };
    const promise = new Promise(resolve => {
      Component.resolve = function () {
        resolved = true;
        return resolve();
      };
    });
    return Component;
  }

  // @gate enableSuspenseThrottleConfig
  it('throttles reveals by the unstable_suspenseThrottle option', async () => {
    const A = createAsyncText('A');
    const B = createAsyncText('B');

    function App() {
      return (
        <div>
          <Suspense fallback={<span>Loading A</span>}>
            <span>
              <A />
            </span>
          </Suspense>
          <Suspense fallback={<span>Loading B</span>}>
            <span>
              <B />
            </span>
          </Suspense>
        </div>
      );
    }

    await serverAct(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<App />, {
        unstable_suspenseThrottle: 1000,
      });
      pipe(writable);
    });
    // The shell paints.
    advancePageTimeTo(10000);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
      </div>,
    );

    pageTime = 10100;
    const html = await serverAct(() => {
      A.resolve();
      B.resolve();
    });
    expect(html).toContain('$RG=1000;');

    // Without the option, they would reveal 300ms after the shell painted.
    advancePageTimeTo(10980);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
      </div>,
    );
    advancePageTimeTo(11000);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>B</span>
      </div>,
    );
  });

  // @gate enableSuspenseThrottleConfig
  it('keeps the unstable_suspenseThrottle option when resuming a prerender', async () => {
    const ReactDOMFizzStatic = require('react-dom/static');
    const A = createAsyncText('A');

    function App() {
      return (
        <div>
          <Suspense fallback={<span>Loading A</span>}>
            <span>
              <A />
            </span>
          </Suspense>
        </div>
      );
    }

    const controller = new AbortController();
    let pendingResult;
    await serverAct(() => {
      pendingResult = ReactDOMFizzStatic.prerenderToNodeStream(<App />, {
        signal: controller.signal,
        unstable_suspenseThrottle: 1000,
        onError() {},
      });
    });
    await serverAct(() => controller.abort());
    const prerendered = await pendingResult;
    // Show the prerendered shell, like a page would before resuming.
    const prelude = await new Promise(resolve => {
      let content = '';
      prerendered.prelude.on('data', chunk => {
        content += Buffer.from(chunk).toString('utf8');
      });
      prerendered.prelude.on('end', () => resolve(content));
    });
    const temp = document.createElement('body');
    temp.innerHTML = prelude;
    await insertNodesAndExecuteScripts(temp, container, null);
    expect(prerendered.postponed).not.toBe(null);
    const postponedState = JSON.parse(JSON.stringify(prerendered.postponed));

    A.resolve();
    const html = await serverAct(() => {
      const {pipe} = ReactDOMFizzServer.resumeToPipeableStream(
        <App />,
        postponedState,
      );
      pipe(writable);
    });
    expect(html).toContain('$RG=1000;');
    expect(html).toMatch(/\$RC\("B:\d+","S:\d+"\)/);
  });

  it('omits throttle arguments when no throttles are configured', async () => {
    const A = createAsyncText('A');

    function App() {
      return (
        <div>
          <Suspense fallback={<span>Loading A</span>}>
            <span>
              <A />
            </span>
          </Suspense>
        </div>
      );
    }

    await serverAct(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<App />, {
        // The same as the default.
        unstable_suspenseThrottle: 300,
      });
      pipe(writable);
    });
    const html = await serverAct(() => A.resolve());
    expect(html).not.toContain('$RF');
    expect(html).not.toContain('$RG=');
    expect(html).toMatch(/\$RC\("B:\d+","S:\d+"\)/);

    advancePageTimeTo(10300);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
      </div>,
    );
  });

  it('does not pass the unstable_suspenseThrottle option to the runtime without enableSuspenseThrottleConfig', async () => {
    const A = createAsyncText('A');

    function App() {
      return (
        <div>
          <Suspense fallback={<span>Loading A</span>}>
            <span>
              <A />
            </span>
          </Suspense>
        </div>
      );
    }

    await serverAct(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<App />, {
        unstable_suspenseThrottle: 1000,
      });
      pipe(writable);
    });
    const html = await serverAct(() => A.resolve());
    if (gate(flags => flags.enableSuspenseThrottleConfig)) {
      expect(html).toContain('$RG=1000;');
    } else {
      expect(html).not.toContain('$RG');
    }
    expect(html).toMatch(/\$RC\("B:\d+","S:\d+"\)/);
  });

  // @gate enableSuspenseThrottleConfig
  it('reveals sibling boundaries by their own throttles', async () => {
    const A = createAsyncText('A');
    const B = createAsyncText('B');

    function App() {
      return (
        <div>
          <Suspense unstable_throttle={500} fallback={<span>Loading A</span>}>
            <span>
              <A />
            </span>
          </Suspense>
          <Suspense fallback={<span>Loading B</span>}>
            <span>
              <B />
            </span>
          </Suspense>
        </div>
      );
    }

    await serverAct(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<App />, {
        unstable_suspenseThrottle: 1000,
      });
      pipe(writable);
    });
    // The shell paints.
    advancePageTimeTo(10000);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
      </div>,
    );

    pageTime = 10100;
    const html = await serverAct(() => {
      A.resolve();
      B.resolve();
    });
    // A passes its own throttle. B uses the root throttle, which is the
    // server's `unstable_suspenseThrottle`.
    expect(html).toContain('$RG=1000;');
    expect(html).not.toContain('$RH');
    expect(html).toMatch(/\$RC\("B:\d+","S:\d+",500\)/);

    // A reveals 500ms after its fallback appeared, without waiting for B.
    advancePageTimeTo(10480);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
      </div>,
    );
    advancePageTimeTo(10500);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>Loading B</span>
      </div>,
    );

    // A's reveal did not move B's deadline.
    advancePageTimeTo(10980);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>Loading B</span>
      </div>,
    );
    advancePageTimeTo(11000);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>B</span>
      </div>,
    );
  });

  // A has its own throttle and B uses the root default, both 300ms from when
  // the shell painted. Whichever resolves first, they reveal together.
  async function revealSiblingsWithEqualThrottles(resolveAFirst) {
    const A = createAsyncText('A');
    const B = createAsyncText('B');

    function App() {
      return (
        <div>
          <Suspense unstable_throttle={300} fallback={<span>Loading A</span>}>
            <span>
              <A />
            </span>
          </Suspense>
          <Suspense fallback={<span>Loading B</span>}>
            <span>
              <B />
            </span>
          </Suspense>
        </div>
      );
    }

    await serverAct(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<App />);
      pipe(writable);
    });
    // The shell paints.
    advancePageTimeTo(10000);

    advancePageTimeTo(10100);
    let html = await serverAct(() =>
      resolveAFirst ? A.resolve() : B.resolve(),
    );
    advancePageTimeTo(10150);
    html += await serverAct(() => (resolveAFirst ? B.resolve() : A.resolve()));
    expect(html).not.toContain('$RH');
    expect(html).toMatch(/\$RC\("B:\d+","S:\d+",300\)/);

    advancePageTimeTo(10280);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
      </div>,
    );
    advancePageTimeTo(10300);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>B</span>
      </div>,
    );
  }

  // @gate enableSuspenseThrottleConfig
  it('batches matching throttles when the configured sibling resolves first', async () => {
    await revealSiblingsWithEqualThrottles(true);
  });

  // @gate enableSuspenseThrottleConfig
  it('batches matching throttles when the unconfigured sibling resolves first', async () => {
    await revealSiblingsWithEqualThrottles(false);
  });

  // @gate enableSuspenseThrottleConfig
  it('keeps one timer when a zero throttle overtakes pending siblings', async () => {
    const siblings = [
      createAsyncText('A'),
      createAsyncText('B'),
      createAsyncText('C'),
    ];
    await serverAct(() => {
      ReactDOMFizzServer.renderToPipeableStream(
        <div>
          {siblings.map((Component, i) => (
            <Suspense
              key={i}
              unstable_throttle={i === 2 ? 0 : undefined}
              fallback="...">
              <Component />
            </Suspense>
          ))}
        </div>,
      ).pipe(writable);
    });
    advancePageTimeTo(10000);
    const timers = jest.getTimerCount();
    advancePageTimeTo(10100);
    for (let i = 0; i < siblings.length; i++) {
      await serverAct(() => siblings[i].resolve());
      expect(jest.getTimerCount()).toBe(timers + 1);
    }
    advancePageTimeTo(10100);
    expect(container.firstChild.textContent).toBe('......C');
    advancePageTimeTo(10300);
    expect(container.firstChild.textContent).toBe('ABC');
    expect(jest.getTimerCount()).toBe(timers);
  });

  // @gate enableSuspenseThrottleConfig
  it('gives a nested default fallback its own window without delaying a sibling', async () => {
    const Parent = createAsyncText('P');
    const Child = createAsyncText('C');
    const Sibling = createAsyncText('S');
    await serverAct(() => {
      ReactDOMFizzServer.renderToPipeableStream(
        <div>
          <Suspense fallback="-" unstable_throttle={0}>
            <Parent />
            <Suspense fallback="-">
              <Child />
            </Suspense>
          </Suspense>
          <Suspense fallback="-" unstable_throttle={300}>
            <Sibling />
          </Suspense>
        </div>,
      ).pipe(writable);
    });
    advancePageTimeTo(10000);
    advancePageTimeTo(10100);
    await serverAct(() => Parent.resolve());
    advancePageTimeTo(10100);
    expect(container.firstChild.textContent).toBe('P--');

    await serverAct(() => {
      Child.resolve();
      Sibling.resolve();
    });
    advancePageTimeTo(10300);
    expect(container.firstChild.textContent).toBe('P-S');
    advancePageTimeTo(10400);
    expect(container.firstChild.textContent).toBe('PCS');
  });

  it('throttles a nested boundary from when its fallback became visible', async () => {
    const Outer = createAsyncText('Outer');
    const Inner = createAsyncText('Inner');

    function App() {
      return (
        <div>
          <Suspense fallback={<span>Loading Outer</span>}>
            <span>
              <Outer />
            </span>
            <Suspense
              unstable_throttle={300}
              fallback={<span>Loading Inner</span>}>
              <span>
                <Inner />
              </span>
            </Suspense>
          </Suspense>
        </div>
      );
    }

    await serverAct(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<App />);
      pipe(writable);
    });
    advancePageTimeTo(10000);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading Outer</span>
      </div>,
    );

    // The outer boundary reveals 300ms after the shell painted, which shows
    // the inner fallback.
    pageTime = 10100;
    await serverAct(() => Outer.resolve());
    advancePageTimeTo(10300);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Outer</span>
        <span>Loading Inner</span>
      </div>,
    );

    // The inner boundary is throttled from when its fallback appeared, not
    // from when the shell painted.
    pageTime = 10350;
    await serverAct(() => Inner.resolve());
    advancePageTimeTo(10580);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Outer</span>
        <span>Loading Inner</span>
      </div>,
    );
    advancePageTimeTo(10600);
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Outer</span>
        <span>Inner</span>
      </div>,
    );
  });

  it('selects the stylesheet completion instruction before sending it', async () => {
    const A = createAsyncText(
      <>
        <link rel="stylesheet" href="/a.css" precedence="default" />
        Ready
      </>,
    );
    await serverAct(() => {
      ReactDOMFizzServer.renderToPipeableStream(
        <div>
          <Suspense fallback="Loading" unstable_throttle={500}>
            <A />
          </Suspense>
        </div>,
        {unstable_suspenseThrottle: 1000},
      ).pipe(writable);
    });
    advancePageTimeTo(10000);
    const html = await serverAct(() => A.resolve());
    const enabled = gate(flags => flags.enableSuspenseThrottleConfig);
    if (enabled) {
      expect(html).toContain(']],500)');
    } else {
      expect(html).not.toContain(']],500)');
      expect(html).not.toContain('$RG');
    }
    await serverAct(() =>
      document.querySelector('link[rel="stylesheet"]').onload(),
    );
    advancePageTimeTo(10300);
    expect(container.firstChild.textContent).toBe(
      enabled ? 'Loading' : 'Ready',
    );
    advancePageTimeTo(10500);
    expect(container.firstChild.textContent).toBe('Ready');
  });

  it('does not pass a throttle to the runtime without enableSuspenseThrottleConfig', async () => {
    const A = createAsyncText('A');

    function App() {
      return (
        <div>
          <Suspense unstable_throttle={500} fallback={<span>Loading A</span>}>
            <span>
              <A />
            </span>
          </Suspense>
        </div>
      );
    }

    await serverAct(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<App />);
      pipe(writable);
    });
    const html = await serverAct(() => A.resolve());
    if (gate(flags => flags.enableSuspenseThrottleConfig)) {
      expect(html).toMatch(/\$RC\("B:\d+","S:\d+",500\)/);
    } else {
      expect(html).toMatch(/\$RC\("B:\d+","S:\d+"\)/);
    }
  });
});
