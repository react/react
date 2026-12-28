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
let ReactDOMServer;
let Activity;
let Scheduler;
let act;
let assertLog;
let cache;
let use;
let startTransition;
let Suspense;
let ViewTransition;

let pendingTexts;
let fetchText;
let computeValue;
let nextValue;

describe('ReactDOMClientCache', () => {
  let container;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Activity = React.Activity;
    Scheduler = require('scheduler');
    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    assertLog = InternalTestUtils.assertLog;
    cache = React.cache;
    use = React.use;
    startTransition = React.startTransition;
    Suspense = React.Suspense;
    ViewTransition = React.ViewTransition;

    container = document.createElement('div');
    document.body.appendChild(container);

    pendingTexts = new Map();
    fetchText = cache(text => {
      Scheduler.log('Fetch ' + text);
      let resolve;
      const promise = new Promise(r => {
        resolve = r;
      });
      pendingTexts.set(text, () => resolve(text));
      return promise;
    });

    nextValue = 1;
    computeValue = cache(id => {
      const value = id + nextValue++;
      Scheduler.log('Compute ' + value);
      return value;
    });
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  function resolveText(text) {
    const resolve = pendingTexts.get(text);
    pendingTexts.delete(text);
    resolve();
  }

  function AsyncText({text}) {
    const value = use(fetchText(text));
    Scheduler.log(value);
    return <span>{value}</span>;
  }

  function Value({id}) {
    const value = computeValue(id);
    Scheduler.log('Render ' + value);
    return <span>{value}</span>;
  }

  function takeComputes() {
    return Scheduler.unstable_clearLog().filter(
      entry => entry.startsWith('Compute') || entry.startsWith('Fetch'),
    );
  }

  // @gate !disableClientCache
  it('releases a suspended lane when its last root unmounts', async () => {
    const a = ReactDOMClient.createRoot(container);
    const b = ReactDOMClient.createRoot(document.createElement('div'));
    const pending = new Promise(() => {});
    function App() {
      computeValue('X');
      use(pending);
      return null;
    }
    await act(() => {
      startTransition(() => {
        a.render(<App />);
        b.render(<App />);
      });
    });
    assertLog(['Compute X1']);

    await act(() => a.unmount());
    // The other root is still waiting on the same transition.
    await act(() => {
      expect(computeValue('X')).toBe('X1');
    });
    assertLog([]);

    await act(() => b.unmount());
    await act(() => {
      expect(computeValue('X')).toBe('X2');
    });
    assertLog(['Compute X2']);
  });

  // @gate !disableClientCache
  it('does not keep a cached promise alive after unmount', async () => {
    const read = cache(() => new Promise(() => {}));
    let result;
    function App() {
      const promise = read();
      expect(read()).toBe(promise);
      result = new WeakRef(promise);
      return use(promise);
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => startTransition(() => root.render(<App />)));
    expect(result.deref()).toBeDefined();
    await act(() => root.unmount());

    const v8 = require('v8');
    v8.setFlagsFromString('--expose-gc');
    const gc = require('vm').runInNewContext('gc');
    v8.setFlagsFromString('--no-expose-gc');
    const tick = () =>
      new Promise(resolve => require('timers').setImmediate(resolve));
    for (let i = 0; i < 10; i++) {
      await tick();
      gc();
      if (result.deref() === undefined) {
        break;
      }
    }
    expect(result.deref()).toBeUndefined();
    expect(typeof read).toBe('function');
  });

  // @gate !disableClientCache
  it('hydrates a Suspense boundary with entries from the render that mounted it', async () => {
    // The server rendered both components with the same cached value.
    container.innerHTML = '<span>X1</span><!--$--><span>X1</span><!--/$-->';
    function App() {
      return (
        <>
          <Value id="X" />
          <Suspense fallback="Loading">
            <Value id="X" />
          </Suspense>
        </>
      );
    }
    await act(() => {
      ReactDOMClient.hydrateRoot(container, <App />, {
        onRecoverableError(error) {
          Scheduler.log('Recoverable: ' + error.message);
        },
      });
    });
    // The boundary hydrates in a separate render using the mount render's cache.
    expect(Scheduler.unstable_clearLog()).toEqual([
      'Compute X1',
      'Render X1',
      'Render X1',
    ]);
    expect(container.innerHTML).toBe(
      '<span>X1</span><!--$--><span>X1</span><!--/$-->',
    );
  });

  // @gate !disableClientCache
  it('retries a hydrating Suspense boundary with its cached promise', async () => {
    container.innerHTML = '<!--$--><span>A</span><!--/$-->';
    await act(() => {
      ReactDOMClient.hydrateRoot(
        container,
        <Suspense fallback="Loading">
          <AsyncText text="A" />
        </Suspense>,
      );
    });
    expect(takeComputes()).toEqual(['Fetch A']);

    await act(() => resolveText('A'));
    expect(takeComputes()).toEqual([]);
    expect(container.innerHTML).toBe('<!--$--><span>A</span><!--/$-->');
  });

  // @gate !disableClientCache
  it('retries a client-rendered Suspense fallback with its cached promise', async () => {
    // Server emitted a client-rendered fallback marker.
    container.innerHTML = '<!--$!-->Loading<!--/$-->';
    await act(() => {
      ReactDOMClient.hydrateRoot(
        container,
        <Suspense fallback="Loading">
          <AsyncText text="A" />
        </Suspense>,
        {
          onRecoverableError() {
            Scheduler.log('Recoverable error');
          },
        },
      );
    });
    expect(takeComputes()).toEqual(['Fetch A']);

    await act(() => resolveText('A'));
    expect(takeComputes()).toEqual([]);
    expect(container.textContent).toBe('A');
  });

  // @gate enableSuspenseList && !disableClientCache
  it('reuses cached promises as SuspenseList reveals hidden rows', async () => {
    const SuspenseList = React.unstable_SuspenseList;
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(
        <SuspenseList>
          <Suspense fallback="Loading A">A</Suspense>
          <Suspense fallback="Loading B">
            <AsyncText text="B" />
          </Suspense>
          <AsyncText text="C" />
        </SuspenseList>,
      );
    });
    assertLog(['Fetch B']);
    expect(container.textContent).toBe('A');

    // The list discarded B's Suspense boundary and took over its retry.
    await act(() => resolveText('B'));
    assertLog(['B', 'Fetch C']);
    expect(container.textContent).toBe('AB');

    // C suspended directly on the list, without a Suspense boundary.
    await act(() => resolveText('C'));
    assertLog(['C']);
    expect(container.textContent).toBe('ABC');
  });

  // @gate enableSuspenseList && !disableClientCache
  it('releases held storage after revealing a nested SuspenseList', async () => {
    const SuspenseList = React.unstable_SuspenseList;
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(
        <SuspenseList>
          <Suspense fallback="Loading A">A</Suspense>
          <SuspenseList>
            <Value id="X" />
            <AsyncText text="B" />
          </SuspenseList>
        </SuspenseList>,
      );
    });
    expect(takeComputes()).toEqual(['Compute X1', 'Fetch B']);
    expect(container.textContent).toBe('A');

    await act(() => resolveText('B'));
    expect(takeComputes()).toEqual([]);
    expect(container.textContent).toBe('AX1B');

    // A new render should no longer read from the list's held storage.
    await act(() => {
      root.render(
        <SuspenseList>
          <Suspense fallback="Loading A">A</Suspense>
          <Value id="X" />
        </SuspenseList>,
      );
    });
    expect(takeComputes()).toEqual(['Compute X2']);
  });

  // @gate !disableClientCache
  it('hydrates an Activity boundary with entries from the render that mounted it', async () => {
    // The server rendered both components with the same cached value.
    container.innerHTML = ReactDOMServer.renderToString(
      <>
        <span>X1</span>
        <Activity>
          <span>X1</span>
        </Activity>
      </>,
    );
    const serverHTML = container.innerHTML;
    await act(() => {
      ReactDOMClient.hydrateRoot(
        container,
        <>
          <Value id="X" />
          <Activity>
            <Value id="X" />
          </Activity>
        </>,
        {
          onRecoverableError(error) {
            Scheduler.log('Recoverable: ' + error.message);
          },
        },
      );
    });
    expect(Scheduler.unstable_clearLog()).toEqual([
      'Compute X1',
      'Render X1',
      'Render X1',
    ]);
    expect(container.innerHTML).toBe(serverHTML);
  });

  // @gate !disableClientCache
  it('retries a hydrating Activity boundary with its cached promise', async () => {
    container.innerHTML = ReactDOMServer.renderToString(
      <Activity>
        <span>A</span>
      </Activity>,
    );
    const serverHTML = container.innerHTML;
    await act(() => {
      ReactDOMClient.hydrateRoot(
        container,
        <Activity>
          <AsyncText text="A" />
        </Activity>,
      );
    });
    expect(takeComputes()).toEqual(['Fetch A']);

    await act(() => resolveText('A'));
    expect(takeComputes()).toEqual([]);
    expect(container.innerHTML).toBe(serverHTML);
  });

  // @gate !disableClientCache
  it('keeps held cache entries when a dehydrated Activity falls back to client rendering', async () => {
    // Mismatched tag forces a client-render fallback during hydration.
    container.innerHTML = ReactDOMServer.renderToString(
      <>
        <span>X1</span>
        <Activity>
          <div>server</div>
        </Activity>
      </>,
    );
    const recoverableErrors = [];
    await act(() => {
      ReactDOMClient.hydrateRoot(
        container,
        <>
          <Value id="X" />
          <Activity>
            <Value id="X" />
          </Activity>
        </>,
        {
          onRecoverableError(error) {
            recoverableErrors.push(error.message);
          },
        },
      );
    });
    expect(recoverableErrors.length).toBeGreaterThan(0);
    expect(takeComputes()).toEqual(['Compute X1']);
    expect(container.textContent).toBe('X1X1');
  });

  describe('in a view transition', () => {
    let originalStartViewTransition;
    let originalAnimate;
    let originalGetAnimations;
    let finishUpdate;

    beforeEach(() => {
      originalStartViewTransition = document.startViewTransition;
      originalAnimate = Element.prototype.animate;
      originalGetAnimations = Element.prototype.getAnimations;
      Element.prototype.animate = function () {
        return {cancel() {}, finished: Promise.resolve()};
      };
      Element.prototype.getAnimations = function () {
        return [];
      };
      if (typeof CSS === 'undefined') {
        global.CSS = {escape: str => str};
      } else if (!CSS.escape) {
        CSS.escape = str => str;
      }
      if (!document.fonts) {
        Object.defineProperty(document, 'fonts', {
          value: {status: 'loaded', ready: Promise.resolve()},
          configurable: true,
        });
      }
      // Defer the view transition update callback to a later task.
      finishUpdate = null;
      document.startViewTransition = function ({update}) {
        let resolve;
        const done = new Promise(r => {
          resolve = r;
        });
        finishUpdate = () => {
          finishUpdate = null;
          update();
          resolve();
        };
        return {
          ready: done,
          finished: done,
          skipTransition() {},
        };
      };
    });

    afterEach(() => {
      Element.prototype.animate = originalAnimate;
      Element.prototype.getAnimations = originalGetAnimations;
      if (originalStartViewTransition) {
        document.startViewTransition = originalStartViewTransition;
      } else {
        delete document.startViewTransition;
      }
    });

    // @gate !disableClientCache && enableViewTransition
    it('keeps the render cache until a deferred view transition commits', async () => {
      function App() {
        const value = computeValue('X');
        React.useLayoutEffect(() => {
          Scheduler.log('Layout ' + computeValue('X'));
        }, []);
        return (
          <ViewTransition>
            <div>{value}</div>
          </ViewTransition>
        );
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(null));
      await act(() => {
        startTransition(() => root.render(<App />));
      });
      assertLog(['Compute X1']);
      expect(finishUpdate).not.toBe(null);
      await act(() => finishUpdate());
      assertLog(['Layout X1']);
      expect(container.textContent).toBe('X1');
    });

    // @gate !disableClientCache && enableViewTransition
    it("keeps a Suspense boundary's held cache across a deferred view transition commit", async () => {
      let open;
      const gate = new Promise(r => {
        open = r;
      });
      function Gate() {
        use(gate);
        return null;
      }
      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition>
            <div>
              <Suspense fallback="Loading">
                <Value id="X" />
                <Gate />
              </Suspense>
            </div>
          </ViewTransition>
        );
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App show={false} />));

      await act(() => {
        startTransition(() => root.render(<App show={true} />));
      });
      expect(takeComputes()).toEqual(['Compute X1']);
      expect(finishUpdate).not.toBe(null);

      await act(() => finishUpdate());
      expect(container.textContent).toBe('Loading');

      await act(() => open());
      assertLog(['Render X1']);
      await act(() => finishUpdate());
      expect(container.textContent).toBe('X1');
    });
  });

  // This test imports a second renderer, so it only runs against build
  // artifacts, not source files.
  // @gate !source && !disableClientCache
  it('shares an outside-render cache call across multiple renderers in a transition', async () => {
    const ReactNoop = require('react-noop-renderer');
    function PlainValue({id}) {
      return computeValue(id);
    }
    const noopRoot = ReactNoop.createRoot(null);
    const domRoot = ReactDOMClient.createRoot(container);
    await act(() => {
      startTransition(() => {
        computeValue('A');
        noopRoot.render(<PlainValue id="A" />);
        domRoot.render(<PlainValue id="A" />);
      });
    });
    assertLog(['Compute A1']);
    expect(container.textContent).toBe('A1');
    expect(noopRoot).toMatchRenderedOutput('A1');
  });

  // @gate !source && !disableClientCache
  it('uses the preloaded result even when another renderer supplied it', async () => {
    const ReactNoop = require('react-noop-renderer');
    const noopRoot = ReactNoop.createRoot(null);
    const domRoot = ReactDOMClient.createRoot(container);
    const pending = new Promise(() => {});
    function Pending({id}) {
      computeValue(id);
      React.use(pending);
      return null;
    }
    function Read({id}) {
      return computeValue(id);
    }

    async function preload(source, target, id, expected) {
      await act(() => {
        startTransition(() => source.render(<Pending id={id} />));
      });
      assertLog(['Compute ' + expected]);
      // Only the target updates in this transition. Its render must agree
      // with the preload, even if the preload hit the other renderer's cache.
      let value;
      await act(() => {
        startTransition(() => {
          value = computeValue(id);
          target.render(<Read id={id} />);
        });
      });
      assertLog([]);
      return value;
    }
    const a = await preload(domRoot, noopRoot, 'A', 'A1');
    expect(noopRoot).toMatchRenderedOutput(a);
    const b = await preload(noopRoot, domRoot, 'B', 'B2');
    expect(container.textContent).toBe(b);
  });
});
