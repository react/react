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
let ReactNoop;
let Scheduler;
let act;
let assertLog;
let assertConsoleErrorDev;
let waitFor;
let cache;
let cacheSignal;
let use;
let useState;
let startTransition;
let Suspense;
let Activity;

let pendingTexts;
let fetchText;
let computeValue;
let nextValue;

describe('ReactClientCache', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    assertLog = InternalTestUtils.assertLog;
    assertConsoleErrorDev = InternalTestUtils.assertConsoleErrorDev;
    waitFor = InternalTestUtils.waitFor;
    cache = React.cache;
    cacheSignal = React.cacheSignal;
    use = React.use;
    useState = React.useState;
    startTransition = React.startTransition;
    Suspense = React.Suspense;
    Activity = React.Activity;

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

  function resolveText(text) {
    const resolve = pendingTexts.get(text);
    pendingTexts.delete(text);
    resolve();
  }

  function AsyncText({text}) {
    const value = use(fetchText(text));
    Scheduler.log(value);
    return value;
  }

  function Value({id, label}) {
    const value = computeValue(id);
    Scheduler.log('Render ' + (label ? label + ' ' : '') + value);
    return value;
  }

  function Gate({promise}) {
    use(promise);
    return null;
  }

  // Filter to Compute logs for tests that only care about cache misses.
  function takeComputes() {
    return Scheduler.unstable_clearLog().filter(entry =>
      entry.startsWith('Compute'),
    );
  }

  function createGate() {
    let open;
    const promise = new Promise(r => {
      open = r;
    });
    return {promise, open};
  }

  // @gate !disableClientCache
  it('dedupes calls within a single transition', async () => {
    const root = ReactNoop.createRoot();
    await act(() => {
      startTransition(() => {
        root.render(
          <>
            <AsyncText text="A" />
            <AsyncText text="A" />
          </>,
        );
      });
    });
    assertLog(['Fetch A']);

    await act(() => resolveText('A'));
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');
  });

  // @gate !disableClientCache
  it('shares a cache call inside startTransition with the resulting render', async () => {
    let setId;
    function App() {
      const [id, _setId] = useState(null);
      setId = _setId;
      return id === null ? null : <Value id={id} />;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog([]);

    await act(() => {
      startTransition(() => {
        computeValue('B');
        setId('B');
      });
    });
    assertLog(['Compute B1', 'Render B1']);
    expect(root).toMatchRenderedOutput('B1');
  });

  it('does not share an urgent call outside startTransition with a subsequent transition', async () => {
    let setId;
    function App() {
      const [id, _setId] = useState(null);
      setId = _setId;
      return id === null ? null : <Value id={id} />;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));

    await act(() => {
      computeValue('C');
      startTransition(() => {
        setId('C');
      });
    });
    assertLog(['Compute C1', 'Compute C2', 'Render C2']);
    expect(root).toMatchRenderedOutput('C2');
  });

  it('recomputes in a subsequent transition', async () => {
    const root = ReactNoop.createRoot();
    await act(() => {
      startTransition(() => {
        root.render(<Value key="first" id="A" />);
      });
    });
    assertLog(['Compute A1', 'Render A1']);

    await act(() => {
      startTransition(() => {
        root.render(<Value key="second" id="A" />);
      });
    });
    assertLog(['Compute A2', 'Render A2']);
    expect(root).toMatchRenderedOutput('A2');
  });

  // @gate !disableClientCache
  it('reuses cached entries from another transition that is still pending', async () => {
    // Use two roots so each transition renders independently.
    const rootA = ReactNoop.createRoot();
    const rootB = ReactNoop.createRoot();

    await act(() => {
      startTransition(() => {
        rootA.render(<AsyncText text="A" />);
      });
    });
    assertLog(['Fetch A']);
    expect(rootA).toMatchRenderedOutput(null);

    // The first transition is still pending, so the second borrows its promise.
    await act(() => {
      startTransition(() => {
        rootB.render(<AsyncText text="A" />);
      });
    });
    assertLog([]);

    await act(() => resolveText('A'));
    assertLog(['A', 'A']);
    expect(rootA).toMatchRenderedOutput('A');
    expect(rootB).toMatchRenderedOutput('A');
  });

  // @gate !disableClientCache
  it('shares a cache across concurrent async actions until all of them finish', async () => {
    let finishFirstAction;
    await act(() => {
      startTransition(async () => {
        computeValue('A');
        await new Promise(resolve => {
          finishFirstAction = resolve;
        });
      });
    });
    assertLog(['Compute A1']);

    // Concurrent async actions share an entangled lane.
    await act(() => {
      startTransition(async () => {
        computeValue('A');
      });
    });
    assertLog([]);

    await act(() => finishFirstAction());
    await act(() => {
      startTransition(() => {
        computeValue('A');
      });
    });
    assertLog(['Compute A2']);
  });

  // @gate !disableClientCache || enableResumingInterruptedRenders
  it('reuses cached results when an interrupted render restarts', async () => {
    let setUrgent;
    function Urgent() {
      const [value, _setValue] = useState(0);
      setUrgent = _setValue;
      Scheduler.log('Urgent ' + value);
      return null;
    }
    function Yield({id}) {
      Scheduler.log('Yield ' + id);
      return null;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Urgent />));
    assertLog(['Urgent 0']);

    await act(async () => {
      startTransition(() => {
        root.render(
          <>
            <Urgent />
            <Value id="A" />
            <Yield id={1} />
            <Yield id={2} />
          </>,
        );
      });
      await waitFor(['Urgent 0', 'Compute A1', 'Render A1', 'Yield 1']);

      // Interrupt with a sync update so the transition has to restart.
      ReactNoop.flushSync(() => setUrgent(1));
      assertLog(['Urgent 1']);
    });
    assertLog(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['Urgent 1', 'Yield 2']
        : ['Urgent 1', 'Render A1', 'Yield 1', 'Yield 2'],
    );
    expect(root).toMatchRenderedOutput('A1');
  });

  // @gate !disableClientCache
  it('retries a suspended boundary with the cache from the commit that showed its fallback', async () => {
    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Suspense fallback="Loading">
          <AsyncText text="A" />
        </Suspense>,
      );
    });
    assertLog(['Fetch A']);
    expect(root).toMatchRenderedOutput('Loading');

    await act(() => resolveText('A'));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate !disableClientCache
  it('shares a held cache across sibling Suspense boundaries suspended in the same commit', async () => {
    const gate = createGate();
    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <>
          <Suspense fallback="(Loading 1)">
            <Gate promise={gate.promise} />
            <Value id="X" />
          </Suspense>
          <Suspense fallback="(Loading 2)">
            <Gate promise={gate.promise} />
            <Value id="X" />
          </Suspense>
        </>,
      );
    });
    // Both boundaries capture the same lane storage even though nothing was
    // cached before they suspended.
    expect(takeComputes()).toEqual(['Compute X1']);
    expect(root).toMatchRenderedOutput('(Loading 1)(Loading 2)');

    await act(() => gate.open());
    expect(takeComputes()).toEqual([]);
    expect(root).toMatchRenderedOutput('X1X1');
  });

  // @gate !disableClientCache
  it("keeps a Suspense boundary's held cache across commits while still suspended", async () => {
    const gate = createGate();
    function App({label}) {
      return (
        <>
          {label}
          <Suspense fallback="(Loading)">
            <Value id="X" />
            <Gate promise={gate.promise} />
          </Suspense>
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App label="a" />));
    // The second render prerenders the suspended content behind the fallback.
    assertLog(['Compute X1', 'Render X1', 'Render X1']);
    expect(root).toMatchRenderedOutput('a(Loading)');

    // Further commits re-suspend while keeping the original held storage.
    await act(() => root.render(<App label="b" />));
    expect(takeComputes()).toEqual([]);
    await act(() => root.render(<App label="c" />));
    expect(takeComputes()).toEqual([]);
    expect(root).toMatchRenderedOutput('c(Loading)');

    await act(() => gate.open());
    assertLog(['Render X1']);
    expect(root).toMatchRenderedOutput('cX1');
  });

  // @gate !disableClientCache || enableResumingInterruptedRenders
  it("releases a Suspense boundary's held cache once its content commits", async () => {
    const gate = createGate();
    function App({version}) {
      return (
        <Suspense fallback="(Loading)">
          <Value key={version} id="X" />
          <Gate promise={gate.promise} />
        </Suspense>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App version={1} />));
    expect(takeComputes()).toEqual(['Compute X1']);
    await act(() => gate.open());
    expect(takeComputes()).toEqual([]);
    expect(root).toMatchRenderedOutput('X1');

    await act(() => {
      startTransition(() => root.render(<App version={2} />));
    });
    assertLog(['Compute X2', 'Render X2']);
    expect(root).toMatchRenderedOutput('X2');
  });

  // @gate !disableClientCache
  it('uses the render lane cache inside a suspended boundary during a new update, then retries with the held cache', async () => {
    const gate = createGate();
    function App({showOutside}) {
      return (
        <>
          {showOutside ? <Value id="X" /> : null}
          <Suspense fallback="(Loading)">
            <Value id="X" />
            <Gate promise={gate.promise} />
            {showOutside ? 'inside' : null}
          </Suspense>
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App showOutside={false} />));
    assertLog(['Compute X1', 'Render X1', 'Render X1']);
    expect(root).toMatchRenderedOutput('(Loading)');

    // A new transition computes X2 outside and reads it inside during that render.
    await act(() => {
      startTransition(() => root.render(<App showOutside={true} />));
    });
    assertLog(['Compute X2', 'Render X2', 'Render X2']);
    expect(root).toMatchRenderedOutput('X2(Loading)');

    // Once committed, the retry reads the boundary's held cache (X1).
    await act(() => gate.open());
    assertLog(['Render X1']);
    expect(root).toMatchRenderedOutput('X2X1inside');
  });

  // @gate !disableClientCache
  it('isolates hidden Activity cache entries from visible renders', async () => {
    function App({showOutside}) {
      return (
        <>
          {showOutside ? <Value id="H" /> : null}
          <Activity mode="hidden">
            <Value id="H" />
          </Activity>
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App showOutside={false} />));
    assertLog(['Compute H1', 'Render H1']);

    await act(() => {
      startTransition(() => root.render(<App showOutside={true} />));
    });
    // Hidden Activity keeps reading its own storage.
    assertLog(['Compute H2', 'Render H2', 'Render H1']);
    expect(root).toMatchRenderedOutput('H2');
  });

  // @gate !disableClientCache
  it('reuses hidden Activity cache entries when revealed', async () => {
    function App({mode}) {
      return (
        <Activity mode={mode}>
          <Value id="H" />
        </Activity>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App mode="hidden" />));
    assertLog(['Compute H1', 'Render H1']);

    await act(() => {
      startTransition(() => root.render(<App mode="visible" />));
    });
    assertLog(['Render H1']);
    expect(root).toMatchRenderedOutput('H1');
  });

  // @gate !disableClientCache
  it('releases hidden Activity cache once the content commits visible', async () => {
    function App({mode, version}) {
      return (
        <Activity mode={mode}>
          <Value key={version} id="H" />
        </Activity>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App mode="hidden" version={1} />));
    assertLog(['Compute H1', 'Render H1']);
    await act(() => {
      startTransition(() => root.render(<App mode="visible" version={1} />));
    });
    assertLog(['Render H1']);

    await act(() => {
      startTransition(() => root.render(<App mode="visible" version={2} />));
    });
    assertLog(['Compute H2', 'Render H2']);
    expect(root).toMatchRenderedOutput('H2');
  });

  // @gate !disableClientCache
  it('keeps hidden Activity cache entries when a reveal suspends onto a fallback', async () => {
    const gate = createGate();
    function App({mode, gated}) {
      return (
        <Suspense fallback="(Loading)">
          <Activity mode={mode}>
            {gated ? <Gate promise={gate.promise} /> : null}
            <Value key={gated ? 'gated' : 'ungated'} id="H" />
          </Activity>
        </Suspense>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App mode="hidden" gated={false} />));
    assertLog(['Compute H1', 'Render H1']);

    // Suspend on reveal before reading the cache so the outer Suspense commits
    // its fallback.
    await act(() => root.render(<App mode="visible" gated={true} />));
    expect(takeComputes()).toEqual([]);
    expect(root).toMatchRenderedOutput('(Loading)');

    await act(() => gate.open());
    expect(takeComputes()).toEqual([]);
    expect(root).toMatchRenderedOutput('H1');
  });

  it("releases a sync update's cache on commit, even within the same event", async () => {
    const root = ReactNoop.createRoot();
    await act(() => {
      ReactNoop.flushSync(() => root.render(<Value key={1} id="A" />));
      ReactNoop.flushSync(() => root.render(<Value key={2} id="A" />));
    });
    assertLog(['Compute A1', 'Render A1', 'Compute A2', 'Render A2']);
    expect(root).toMatchRenderedOutput('A2');
  });

  // @gate !disableClientCache
  it('shares cached results across multiple roots updated by the same transition', async () => {
    const rootA = ReactNoop.createRoot();
    const rootB = ReactNoop.createRoot();
    await act(() => {
      startTransition(() => {
        rootA.render(<Value id="X" />);
        rootB.render(<Value id="X" />);
      });
    });
    expect(takeComputes()).toEqual(['Compute X1']);
    expect(rootA).toMatchRenderedOutput('X1');
    expect(rootB).toMatchRenderedOutput('X1');
  });

  // @gate !disableClientCache
  it('keeps a result for a root that suspended before the first read', async () => {
    const rootA = ReactNoop.createRoot();
    const rootB = ReactNoop.createRoot();
    const gate = createGate();
    function App() {
      use(gate.promise);
      return <Value id="X" />;
    }
    await act(() => {
      startTransition(() => {
        rootA.render(<App />);
        rootB.render(<Value id="X" />);
      });
    });
    assertLog(['Compute X1', 'Render X1']);
    expect(rootA).toMatchRenderedOutput(null);
    expect(rootB).toMatchRenderedOutput('X1');

    // B created the entry and committed. A still holds the lane.
    await act(() => gate.open());
    assertLog(['Render X1']);
    expect(rootA).toMatchRenderedOutput('X1');
  });

  // @gate !disableClientCache
  it('shares a cache call made before an await with an update scheduled after it in an async action', async () => {
    let setId;
    function App() {
      const [id, _setId] = useState(null);
      setId = _setId;
      return id === null ? null : <Value id={id} />;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));

    let resume;
    await act(() => {
      startTransition(async () => {
        computeValue('A');
        await new Promise(resolve => {
          resume = resolve;
        });
        startTransition(() => setId('A'));
      });
    });
    assertLog(['Compute A1']);

    await act(() => resume());
    assertLog(['Render A1']);
    expect(root).toMatchRenderedOutput('A1');
  });

  // @gate !disableClientCache || enableResumingInterruptedRenders
  it("uses each Suspense boundary's own held cache when multiple boundaries retry in one render", async () => {
    const gate = createGate();
    // Reuse the first boundary element so the second commit bails out of it.
    const first = (
      <Suspense fallback="(Loading 1)">
        <Value id="X" label="first" />
        <Gate promise={gate.promise} />
      </Suspense>
    );
    function App({second}) {
      return (
        <>
          {second ? (
            <Suspense fallback="(Loading 2)">
              <Value id="X" label="second" />
              <Gate promise={gate.promise} />
            </Suspense>
          ) : null}
          {first}
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App second={false} />));
    expect(takeComputes()).toEqual(['Compute X1']);

    // A later commit suspends a second boundary with a fresh cache.
    await act(() => root.render(<App second={true} />));
    expect(takeComputes()).toEqual(['Compute X2']);
    expect(root).toMatchRenderedOutput('(Loading 2)(Loading 1)');

    // One promise pings both boundaries; each reads its own held cache.
    await act(() => gate.open());
    expect(takeComputes()).toEqual([]);
    expect(root).toMatchRenderedOutput('X2X1');
  });

  // @gate !disableClientCache
  it("does not leak a retrying boundary's held cache to other roots", async () => {
    const gate = createGate();
    function After() {
      Scheduler.log('After');
      return 'after';
    }
    const rootA = ReactNoop.createRoot();
    const rootB = ReactNoop.createRoot();
    await act(() =>
      rootA.render(
        <Suspense fallback="(Loading)">
          <Value id="X" />
          <Gate promise={gate.promise} />
          <After />
        </Suspense>,
      ),
    );
    expect(takeComputes()).toEqual(['Compute X1']);

    // Start the retry and pause after it reads from its held cache.
    gate.open();
    await waitFor(['Render X1']);

    // Another root updating while the retry is pending shouldn't see the held entry.
    ReactNoop.flushSync(() => rootB.render(<Value id="X" label="other" />));
    assertLog(['Compute X2', 'Render other X2']);

    await act(() => {});
    expect(takeComputes()).toEqual([]);
    expect(rootA).toMatchRenderedOutput('X1after');
  });

  // @gate !disableClientCache
  it("checks an inner suspended boundary's held cache before an outer hidden Activity cache", async () => {
    const gate = createGate();
    function App({mode, version}) {
      return (
        <Activity mode={mode}>
          <Value key={version} id="X" label="outside" />
          <Suspense fallback="(Loading)">
            <Value id="X" label="inside" />
            <Gate promise={gate.promise} />
          </Suspense>
        </Activity>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App mode="visible" version={1} />));
    expect(takeComputes()).toEqual(['Compute X1']);
    expect(root).toMatchRenderedOutput('X1(Loading)');

    // Hiding writes X2 into the Activity's storage, but the suspended inner
    // boundary still reads X1 first.
    await act(() => root.render(<App mode="hidden" version={2} />));
    const log = Scheduler.unstable_clearLog();
    expect(log).toContain('Compute X2');
    expect(log).toContain('Render outside X2');
    expect(log).toContain('Render inside X1');
    expect(log).not.toContain('Render inside X2');
  });

  // @gate !disableClientCache
  it('seeds a hidden Activity cache miss from a pending transition', async () => {
    const gate = createGate();
    const rootA = ReactNoop.createRoot();
    const rootB = ReactNoop.createRoot();
    await act(() => {
      startTransition(() => {
        rootA.render(
          <>
            <Value id="H" />
            <Gate promise={gate.promise} />
          </>,
        );
      });
    });
    expect(takeComputes()).toEqual(['Compute H1']);

    // Hidden content borrows the pending transition's entry.
    await act(() =>
      rootB.render(
        <Activity mode="hidden">
          <Value id="H" />
        </Activity>,
      ),
    );
    assertLog(['Render H1']);
  });

  // @gate !disableClientCache
  it('keeps hidden Activity cache when it suspends on the render that hides it', async () => {
    const gate = createGate();
    const root = ReactNoop.createRoot();
    // The inner Activity is mounted hidden during the outer Activity's prerender.
    await act(() =>
      root.render(
        <Activity mode="hidden">
          <Activity mode="hidden">
            <Value id="H" />
            <Gate promise={gate.promise} />
          </Activity>
        </Activity>,
      ),
    );
    expect(takeComputes()).toEqual(['Compute H1']);

    await act(() => gate.open());
    expect(takeComputes()).toEqual([]);
  });

  // @gate !disableClientCache
  it('disallows calling hooks inside a cached function', async () => {
    const withState = cache(id => {
      const [count] = useState(0);
      return id + count;
    });
    function Reader({id}) {
      return withState(id);
    }
    const root = ReactNoop.createRoot();
    await expect(act(() => root.render(<Reader id="A" />))).rejects.toThrow(
      "Cannot read properties of null (reading 'useState')",
    );
    assertConsoleErrorDev([
      'Invalid hook call. Hooks (including `use`) cannot be called inside ' +
        'a `cache()` function on the client. A cache hit skips the function ' +
        'body, which would cause hooks to run conditionally.\n' +
        '    in Reader (at **)',
    ]);
  });

  // @gate !disableClientCache
  it('disallows calling use() inside a cached function', async () => {
    const Theme = React.createContext('light');
    const readTheme = cache(() => use(Theme));
    function Reader() {
      return readTheme();
    }
    const root = ReactNoop.createRoot();
    await expect(act(() => root.render(<Reader />))).rejects.toThrow(
      "Cannot read properties of null (reading 'use')",
    );
    assertConsoleErrorDev([
      'Invalid hook call. Hooks (including `use`) cannot be called inside ' +
        'a `cache()` function on the client. A cache hit skips the function ' +
        'body, which would cause hooks to run conditionally.\n' +
        '    in Reader (at **)',
    ]);
  });

  it('restores the hooks dispatcher after a cached function returns', async () => {
    const compute = cache(id => id + '!');
    function Reader({id}) {
      const value = compute(id);
      const [suffix] = useState('?');
      return value + suffix;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Reader id="A" />));
    expect(root).toMatchRenderedOutput('A!?');
  });

  // @gate !disableClientCache
  it('caches a thrown promise until it settles', async () => {
    let resolved = false;
    let resolve;
    const promise = new Promise(r => {
      resolve = () => {
        resolved = true;
        r();
      };
    });
    const read = cache(() => {
      Scheduler.log('Read');
      if (!resolved) {
        throw promise;
      }
      return 'done';
    });
    function Reader() {
      let thrown;
      try {
        read();
      } catch (x) {
        thrown = x;
      }
      if (thrown !== undefined) {
        try {
          read();
        } catch (x) {
          Scheduler.log(x === thrown ? 'Same promise' : 'Other promise');
        }
        throw thrown;
      }
      return read();
    }
    const root = ReactNoop.createRoot();
    await act(() => {
      startTransition(() => root.render(<Reader />));
    });
    assertLog(['Read', 'Same promise']);
    expect(root).toMatchRenderedOutput(null);

    // Settling expires the entry so the next call retries.
    await act(() => resolve());
    assertLog(['Read']);
    expect(root).toMatchRenderedOutput('done');
  });

  // @gate !disableClientCache
  it('expires a thrown thenable on rejection but keeps a returned one', () => {
    let reject;
    function thenable() {}
    thenable.then = (resolve, onReject) => {
      reject = onReject;
    };
    let calls = 0;
    const read = cache(shouldThrow => {
      calls++;
      if (shouldThrow && calls === 1) {
        throw thenable;
      }
      return thenable;
    });
    for (let i = 0; i < 2; i++) {
      let thrown;
      try {
        read(true);
      } catch (x) {
        thrown = x;
      }
      expect(thrown).toBe(thenable);
    }
    expect(read(false)).toBe(thenable);
    expect(calls).toBe(2);
    reject(new Error('Failed'));
    expect(read(false)).toBe(thenable);
    expect(calls).toBe(2);
    expect(read(true)).toBe(thenable);
    expect(calls).toBe(3);
  });

  it('recomputes in a subsequent urgent update', async () => {
    const root = ReactNoop.createRoot();
    await act(() => {
      ReactNoop.flushSync(() => root.render(<Value key={1} id="U" />));
    });
    assertLog(['Compute U1', 'Render U1']);
    await act(() => {
      ReactNoop.flushSync(() => root.render(<Value key={2} id="U" />));
    });
    assertLog(['Compute U2', 'Render U2']);
    expect(root).toMatchRenderedOutput('U2');
  });

  // @gate !disableClientCache
  it('reuses cached entries from an urgent update still pending on another root', async () => {
    const rootA = ReactNoop.createRoot();
    const rootB = ReactNoop.createRoot();
    // A default-lane update that suspends without a Suspense boundary stays
    // pending on rootA.
    await act(() =>
      rootA.render(
        <>
          <Value id="U" />
          <Gate promise={createGate().promise} />
        </>,
      ),
    );
    expect(takeComputes()).toEqual(['Compute U1']);

    await act(() => {
      ReactNoop.flushSync(() => rootB.render(<Value id="U" />));
    });
    assertLog(['Render U1']);
    expect(rootB).toMatchRenderedOutput('U1');
  });

  // @gate !disableClientCache
  it('keeps a preload when updating a suspended root', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Gate promise={createGate().promise} />));

    let preloaded;
    await act(() => {
      preloaded = computeValue('B');
      root.render(<Value id="B" />);
    });
    assertLog(['Compute B1', 'Render B1']);
    expect(root).toMatchRenderedOutput(preloaded);
  });

  // @gate !disableClientCache
  it('preserves both results when two roots suspend separately and retry together', async () => {
    const a = ReactNoop.createRoot();
    const b = ReactNoop.createRoot();
    const gateA = createGate();
    const gateB = createGate();
    function App({id, gate}) {
      const value = computeValue(id);
      use(gate.promise);
      return value;
    }
    await act(() => a.render(<App id="A" gate={gateA} />));
    assertLog(['Compute A1']);
    await act(() => b.render(<App id="B" gate={gateB} />));
    assertLog(['Compute B2']);

    await act(() => {
      gateA.open();
      gateB.open();
    });
    assertLog([]);
    expect(a).toMatchRenderedOutput('A1');
    expect(b).toMatchRenderedOutput('B2');
  });

  // Leave a transition pending on `stuckRoot` with "X" cached, then cycle
  // through the other transition lanes so the next transition wraps into it.
  async function landNextTransitionInStuckLane(stuckRoot) {
    await act(() => {
      startTransition(() =>
        stuckRoot.render(
          <>
            <Value id="X" />
            <Gate promise={createGate().promise} />
          </>,
        ),
      );
    });
    expect(takeComputes()).toEqual(['Compute X1']);
    const other = ReactNoop.createRoot();
    for (let i = 0; i < 9; i++) {
      await act(() => {
        startTransition(() => other.render(i));
      });
    }
    Scheduler.unstable_clearLog();
  }

  // @gate !disableClientCache
  it('shares pending lane cache when a new transition wraps into the same lane, and releases on commit', async () => {
    const root = ReactNoop.createRoot();
    await landNextTransitionInStuckLane(root);
    await act(() => {
      startTransition(() => root.render(<Value id="X" />));
    });
    expect(takeComputes()).toEqual([]);

    await act(() => {
      startTransition(() => root.render(<Value key="again" id="X" />));
    });
    expect(takeComputes()).toEqual(['Compute X2']);
  });

  // @gate !disableClientCache
  it('shares an outside-render cache call with pending work in the same lane', async () => {
    const root = ReactNoop.createRoot();
    await landNextTransitionInStuckLane(root);

    await act(() => {
      startTransition(() => {
        computeValue('Y');
        root.render(
          <>
            <Value id="X" />
            <Value id="Y" />
          </>,
        );
      });
    });
    // The lane holds both the stuck transition's X and the handler's Y.
    expect(takeComputes()).toEqual(['Compute Y2']);
    expect(root).toMatchRenderedOutput('X1Y2');
  });

  // @gate !disableClientCache
  it('shares a lane cache with another root updated in the same lane', async () => {
    const stuckRoot = ReactNoop.createRoot();
    const otherRoot = ReactNoop.createRoot();
    await landNextTransitionInStuckLane(stuckRoot);

    await act(() => {
      startTransition(() => {
        otherRoot.render(<Value id="X" label="other" />);
        stuckRoot.render(<Value id="X" label="stuck" />);
      });
    });
    expect(Scheduler.unstable_clearLog()).toEqual([
      'Render other X1',
      'Render stuck X1',
    ]);
  });

  // @gate !disableClientCache
  it('shares a pending transition entry with another root rendered first by a later transition', async () => {
    const stuckRoot = ReactNoop.createRoot();
    const otherRoot = ReactNoop.createRoot();
    await act(() => {
      startTransition(() =>
        stuckRoot.render(
          <>
            <Value id="X" />
            <Gate promise={createGate().promise} />
          </>,
        ),
      );
    });
    expect(takeComputes()).toEqual(['Compute X1']);
    await act(() => {
      startTransition(() => {
        otherRoot.render(<Value id="X" label="other" />);
        stuckRoot.render(<Value id="X" label="stuck" />);
      });
    });
    expect(Scheduler.unstable_clearLog()).toEqual([
      'Render other X1',
      'Render stuck X1',
    ]);
  });

  // @gate !disableClientCache
  it('releases an outside-render entry if the transition schedules no update', async () => {
    await act(() => {
      startTransition(() => {
        computeValue('X');
        computeValue('X');
      });
    });
    expect(takeComputes()).toEqual(['Compute X1']);

    await act(() => {
      startTransition(() => {
        computeValue('X');
      });
    });
    expect(takeComputes()).toEqual(['Compute X2']);
  });

  // @gate !disableClientCache
  it('keeps outside-render cache entries across a flushSync commit within the same event', async () => {
    let setId;
    function App() {
      const [id, _setId] = useState(null);
      setId = _setId;
      return id === null ? null : <Value id={id} />;
    }
    const root = ReactNoop.createRoot();
    const other = ReactNoop.createRoot();
    await act(() => root.render(<App />));

    await act(() => {
      startTransition(() => {
        computeValue('B');
        ReactNoop.flushSync(() => other.render('other'));
        setId('B');
      });
    });
    assertLog(['Compute B1', 'Render B1']);
    expect(root).toMatchRenderedOutput('B1');
  });

  // @gate !disableClientCache
  it('does not copy a cache hit from one enclosing holder into another', async () => {
    const first = createGate();
    const second = createGate();
    const reads = {hidden: false, second: false, first: false};
    function MaybeValue({label}) {
      return reads[label] ? <Value id="K" label={label} /> : null;
    }
    function App({mode}) {
      return (
        <>
          <Suspense fallback="(1)">
            <MaybeValue label="first" />
            <Gate promise={first.promise} />
          </Suspense>
          <Activity mode={mode}>
            <MaybeValue label="hidden" />
            <Suspense fallback="(2)">
              <MaybeValue label="second" />
              <Gate promise={second.promise} />
            </Suspense>
          </Activity>
        </>
      );
    }
    const root = ReactNoop.createRoot();
    // Both boundaries suspend in the same commit, so they share a held storage.
    await act(() => root.render(<App mode="visible" />));
    expect(takeComputes()).toEqual([]);
    expect(root).toMatchRenderedOutput('(1)(2)');

    // Hide the Activity so it populates its own storage. The second boundary
    // reads K1 from it without copying K1 into the storage shared with the first.
    reads.hidden = true;
    reads.second = true;
    await act(() => root.render(<App mode="hidden" />));
    const log = Scheduler.unstable_clearLog();
    expect(log).toContain('Compute K1');
    expect(log).toContain('Render second K1');

    // Retrying the first boundary doesn't see K1 and recomputes.
    reads.first = true;
    await act(() => first.open());
    assertLog(['Compute K2', 'Render first K2']);
  });

  // @gate !disableClientCache
  it('caches thrown errors for the duration of the transition', async () => {
    let calls = 0;
    const throws = cache(id => {
      calls++;
      throw new Error('Oops ' + id);
    });
    const errors = [];
    function Thrower({id}) {
      try {
        throws(id);
      } catch (error) {
        errors.push(error);
      }
      return null;
    }
    const root = ReactNoop.createRoot();
    await act(() => {
      startTransition(() => {
        root.render(
          <>
            <Thrower id={1} />
            <Thrower id={1} />
            <Thrower id={2} />
          </>,
        );
      });
    });
    expect(calls).toBe(2);
    expect(errors.length).toBe(3);
    expect(errors[0]).toBe(errors[1]);
    expect(errors[2]).not.toBe(errors[0]);
  });

  it('cacheSignal() returns null', async () => {
    let signalInRender;
    let signalInCachedFunction;
    const read = cache(() => {
      signalInCachedFunction = cacheSignal();
      return null;
    });
    function Component() {
      signalInRender = cacheSignal();
      return read();
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Component />));
    expect(signalInRender).toBe(null);
    expect(signalInCachedFunction).toBe(null);
    expect(cacheSignal()).toBe(null);
    let signalInHandler;
    startTransition(() => {
      signalInHandler = cacheSignal();
    });
    expect(signalInHandler).toBe(null);
  });

  // @gate disableClientCache
  it('passes through without caching when disableClientCache is enabled', async () => {
    const root = ReactNoop.createRoot();
    await act(() => {
      startTransition(() => {
        root.render(
          <>
            <Value id="A" />
            <Value id="A" />
          </>,
        );
      });
    });
    assertLog(['Compute A1', 'Render A1', 'Compute A2', 'Render A2']);
  });
});
