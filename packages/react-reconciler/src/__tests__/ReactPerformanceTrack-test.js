/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment node
 */

let React;
let ReactNoop;
let Scheduler;
let act;
let waitFor;
let waitForAll;
let assertLog;
let useEffect;

describe('ReactPerformanceTracks', () => {
  const performanceMeasureCalls = [];

  beforeEach(() => {
    performanceMeasureCalls.length = 0;
    jest
      .spyOn(performance, 'measure')
      .mockImplementation((measureName, reusableOptions) => {
        performanceMeasureCalls.push([
          measureName,
          {
            // React will mutate the options it passes to performance.measure.
            ...reusableOptions,
          },
        ]);
      });
    console.timeStamp = () => {};
    jest.spyOn(console, 'timeStamp').mockImplementation(() => {});

    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    waitFor = InternalTestUtils.waitFor;
    waitForAll = InternalTestUtils.waitForAll;
    assertLog = InternalTestUtils.assertLog;
    useEffect = React.useEffect;
  });

  function getConsoleTimestampEntries() {
    try {
      return console.timeStamp.mock.calls.filter(call => {
        const [, startTime, endTime] = call;

        const isRegisterTrackCall = startTime !== 0.003 && endTime !== 0.003;
        return isRegisterTrackCall;
      });
    } finally {
      console.timeStamp.mockClear();
    }
  }

  // @gate enableSuspenseThrottleConfig && enableComponentPerformanceTrack && __DEV__
  it('records the mixed retry render before waiting for the first reveal', async () => {
    const {waitForAll} = require('internal-test-utils');
    let resolve;
    const data = new Promise(r => (resolve = r));
    function Content() {
      React.use(data);
      Scheduler.unstable_advanceTime(5);
      return 'Ready';
    }
    const root = ReactNoop.createRoot();
    root.render(
      <>
        <React.Suspense unstable_throttle={200} fallback="A">
          <Content />
        </React.Suspense>
        <React.Suspense unstable_throttle={500} fallback="B">
          <Content />
        </React.Suspense>
      </>,
    );
    await waitForAll([]);
    getConsoleTimestampEntries();
    Scheduler.unstable_advanceTime(50);
    resolve();
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('AB');
    expect(
      getConsoleTimestampEntries().filter(([name]) => name === 'Render'),
    ).toEqual([expect.arrayContaining(['Render', 50, 60])]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('shows a hint if an update is triggered by a deeply equal object', async () => {
    const App = function App({items}) {
      Scheduler.unstable_advanceTime(10);
      useEffect(() => {}, [items]);
    };

    Scheduler.unstable_advanceTime(1);
    const items = ['one', 'two'];
    await act(() => {
      ReactNoop.render(<App items={items} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 11,
          start: 1,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(10);
    await act(() => {
      ReactNoop.render(<App items={items.concat('4')} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​App',
        {
          detail: {
            devtools: {
              color: 'primary-dark',
              properties: [
                ['Changed Props', ''],
                ['  items', 'Array'],
                ['+   2', '…'],
              ],
              tooltipText: 'App',
              track: 'Components ⚛',
            },
          },
          end: 31,
          start: 21,
        },
      ],
    ]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('bails out of diffing wide arrays', async () => {
    const App = function App({items}) {
      Scheduler.unstable_advanceTime(10);
      React.useEffect(() => {}, [items]);
    };

    Scheduler.unstable_advanceTime(1);
    const items = Array.from({length: 1000}, (_, i) => i);
    await act(() => {
      ReactNoop.render(<App items={items} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 11,
          start: 1,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(10);
    await act(() => {
      ReactNoop.render(<App items={items.concat('-1')} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​App',
        {
          detail: {
            devtools: {
              color: 'primary-dark',
              properties: [
                ['Changed Props', ''],
                ['  items', 'Array'],
                [
                  'Previous object has more than 100 properties. React will not attempt to diff objects with too many properties.',
                  '',
                ],
                [
                  'Next object has more than 100 properties. React will not attempt to diff objects with too many properties.',
                  '',
                ],
              ],
              tooltipText: 'App',
              track: 'Components ⚛',
            },
          },
          end: 31,
          start: 21,
        },
      ],
    ]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('does not show all properties of wide objects', async () => {
    const App = function App({items}) {
      Scheduler.unstable_advanceTime(10);
      React.useEffect(() => {}, [items]);
    };

    Scheduler.unstable_advanceTime(1);
    await act(() => {
      ReactNoop.render(<App data={{buffer: null}} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 11,
          start: 1,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(10);

    const bigData = new Uint8Array(1000);
    await act(() => {
      ReactNoop.render(<App data={{buffer: bigData}} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​App',
        {
          detail: {
            devtools: {
              color: 'primary-dark',
              properties: [
                ['Changed Props', ''],
                ['  data', ''],
                ['-   buffer', 'null'],
                ['+   buffer', 'Uint8Array(1000)'],
              ],
              tooltipText: 'App',
              track: 'Components ⚛',
            },
          },
          end: 31,
          start: 21,
        },
      ],
    ]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('shows the type and length of typed arrays instead of enumerating them', async () => {
    const App = function App({buffer}) {
      Scheduler.unstable_advanceTime(10);
      React.useEffect(() => {}, [buffer]);
    };

    Scheduler.unstable_advanceTime(1);
    await act(() => {
      ReactNoop.render(<App buffer={new Uint8Array(0)} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 11,
          start: 1,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(10);

    // A typed array can hold millions of elements. React must not enumerate
    // them element-by-element, which would freeze rendering (issue #36200).
    await act(() => {
      ReactNoop.render(<App buffer={new Float32Array(1000)} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​App',
        {
          detail: {
            devtools: {
              color: 'primary-dark',
              properties: [
                ['Changed Props', ''],
                ['-\xa0buffer', 'Uint8Array(0)'],
                ['+\xa0buffer', 'Float32Array(1000)'],
              ],
              tooltipText: 'App',
              track: 'Components ⚛',
            },
          },
          end: 31,
          start: 21,
        },
      ],
    ]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('includes console.timeStamp spans for Components with no prop changes', async () => {
    function Left({value}) {
      Scheduler.unstable_advanceTime(5000);
    }
    function Right() {
      Scheduler.unstable_advanceTime(10000);
    }

    await act(() => {
      ReactNoop.render(
        <>
          <Left value={1} />
          <Right />
        </>,
      );
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 5000,
          start: 0,
        },
      ],
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 15000,
          start: 5000,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;
    getConsoleTimestampEntries();

    Scheduler.unstable_advanceTime(1000);

    await act(() => {
      ReactNoop.render(
        <>
          <Left value={2} />
          <Right />
        </>,
      );
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​Left',
        {
          detail: {
            devtools: {
              color: 'error',
              properties: [
                ['Changed Props', ''],
                ['- value', '1'],
                ['+ value', '2'],
              ],
              tooltipText: 'Left',
              track: 'Components ⚛',
            },
          },
          end: 21000,
          start: 16000,
        },
      ],
    ]);
    expect(getConsoleTimestampEntries()).toEqual([
      ['Render', 16000, 31000, 'Blocking', 'Scheduler ⚛', 'primary-dark'],
      ['Right', 21000, 31000, 'Components ⚛', undefined, 'error'],
    ]);
    performanceMeasureCalls.length = 0;
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('can handle bigint in arrays', async () => {
    const App = function App({numbers}) {
      Scheduler.unstable_advanceTime(10);
      React.useEffect(() => {}, [numbers]);
    };

    Scheduler.unstable_advanceTime(1);
    await act(() => {
      ReactNoop.render(
        <App
          data={{
            deeply: {
              nested: {
                numbers: [1n],
              },
            },
          }}
        />,
      );
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 11,
          start: 1,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(10);

    await act(() => {
      ReactNoop.render(
        <App
          data={{
            deeply: {
              nested: {
                numbers: [2n],
              },
            },
          }}
        />,
      );
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​App',
        {
          detail: {
            devtools: {
              color: 'primary-dark',
              properties: [
                ['Changed Props', ''],
                ['  data', ''],
                ['    deeply', ''],
                ['      nested', ''],
                ['-       numbers', 'Array'],
                ['+       numbers', 'Array'],
              ],
              tooltipText: 'App',
              track: 'Components ⚛',
            },
          },
          end: 31,
          start: 21,
        },
      ],
    ]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('diffs HTML-like objects', async () => {
    const App = function App({container}) {
      Scheduler.unstable_advanceTime(10);
      React.useEffect(() => {}, [container]);
    };

    class Window {}
    const createOpaqueOriginWindow = () => {
      return new Proxy(new Window(), {
        get(target, prop) {
          if (prop === Symbol.toStringTag) {
            return target[Symbol.toStringTag];
          }
          // Some properties are allowed if JS itself is accessign those e.g.
          // Symbol.toStringTag.
          // Just make sure React isn't accessing arbitrary properties.
          throw new Error(
            `Failed to read named property '${String(prop)}' from Window`,
          );
        },
      });
    };

    class OpaqueOriginHTMLIFrameElement {
      constructor(textContent) {
        this.textContent = textContent;
      }
      contentWindow = createOpaqueOriginWindow();
      nodeType = 1;
      [Symbol.toStringTag] = 'HTMLIFrameElement';
    }

    Scheduler.unstable_advanceTime(1);
    await act(() => {
      ReactNoop.render(
        <App
          container={new OpaqueOriginHTMLIFrameElement('foo')}
          contentWindow={createOpaqueOriginWindow()}
        />,
      );
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 11,
          start: 1,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(10);

    await act(() => {
      ReactNoop.render(
        <App
          container={new OpaqueOriginHTMLIFrameElement('bar')}
          contentWindow={createOpaqueOriginWindow()}
        />,
      );
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​App',
        {
          detail: {
            devtools: {
              color: 'primary-dark',
              properties: [
                ['Changed Props', ''],
                ['- container', 'HTMLIFrameElement'],
                ['-   contentWindow', 'Window'],
                ['-   nodeType', '1'],
                ['-   textContent', '"foo"'],
                ['+ container', 'HTMLIFrameElement'],
                ['+   contentWindow', 'Window'],
                ['+   nodeType', '1'],
                ['+   textContent', '"bar"'],
                [
                  '  contentWindow',
                  'Referentially unequal but deeply equal objects. Consider memoization.',
                ],
              ],
              tooltipText: 'App',
              track: 'Components ⚛',
            },
          },
          end: 31,
          start: 21,
        },
      ],
    ]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('does not log a ping as the start of a later update if the pinged render already committed', async () => {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    function Content() {
      Scheduler.unstable_advanceTime(5);
      return React.use(promise);
    }
    function Unrelated() {
      Scheduler.unstable_advanceTime(5);
      return 'unrelated';
    }

    Scheduler.unstable_advanceTime(10);
    await act(() => {
      ReactNoop.render(
        <React.Suspense fallback="loading">
          <Content />
        </React.Suspense>,
      );
    });
    expect(ReactNoop).toMatchRenderedOutput('loading');

    // The blocking render already committed the fallback, so its ping listener
    // fires for a lane that has no work left.
    Scheduler.unstable_advanceTime(100);
    await act(() => resolve('done'));
    expect(ReactNoop).toMatchRenderedOutput('done');
    getConsoleTimestampEntries();
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(1000);
    await act(() => {
      ReactNoop.render(<Unrelated />);
    });
    expect(ReactNoop).toMatchRenderedOutput('unrelated');

    expect(
      performanceMeasureCalls.filter(
        ([, options]) => options.detail.devtools.track === 'Blocking',
      ),
    ).toEqual([]);
    expect(getConsoleTimestampEntries()).toEqual([
      ['Render', 1125, 1130, 'Blocking', 'Scheduler ⚛', 'primary-dark'],
      ['Unrelated', 1125, 1130, 'Components ⚛', undefined, 'primary'],
    ]);
  });

  function getMeasureNames(track) {
    return performanceMeasureCalls
      .filter(([, options]) => options.detail.devtools.track === track)
      .map(([name]) => name);
  }

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('does not log a ping as the start of a later transition if it arrived while the render was in progress', async () => {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    function Content() {
      Scheduler.unstable_advanceTime(5);
      return React.use(promise);
    }
    function Sibling({text}) {
      Scheduler.unstable_advanceTime(5);
      Scheduler.log(text);
      return text;
    }
    function Unrelated() {
      Scheduler.unstable_advanceTime(5);
      return 'unrelated';
    }

    Scheduler.unstable_advanceTime(10);
    // Transitions are time sliced, so the promise can resolve while the
    // render is still in progress.
    React.startTransition(() => {
      ReactNoop.render(
        <>
          <React.Suspense fallback="loading">
            <Content />
          </React.Suspense>
          <Sibling text="A" />
          <Sibling text="B" />
        </>,
      );
    });
    // Content has suspended and the render moved on to its siblings.
    await waitFor(['A']);

    // The promise resolves before the render finishes. Depending on the flags,
    // the render either commits the fallback and the retry reveals the
    // content, or the ping restarts it. Either way, nothing on the transition
    // lane is waiting for the ping afterwards.
    resolve('done');
    await act(async () => {});
    // What re-renders also depends on the flags.
    Scheduler.unstable_clearLog();
    expect(ReactNoop).toMatchRenderedOutput('doneAB');
    getConsoleTimestampEntries();
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(1000);
    await act(() => {
      React.startTransition(() => {
        ReactNoop.render(<Unrelated />);
      });
    });
    expect(ReactNoop).toMatchRenderedOutput('unrelated');
    expect(getMeasureNames('Transition')).not.toContain('Promise Resolved');
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('logs a ping as the start of the render that it unblocks', async () => {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    function Content() {
      Scheduler.unstable_advanceTime(5);
      return React.use(promise);
    }

    Scheduler.unstable_advanceTime(10);
    // Nothing catches the suspension, so the render can't commit. The lane
    // stays suspended until the promise resolves.
    ReactNoop.render(<Content />);
    await waitForAll([]);
    expect(ReactNoop).toMatchRenderedOutput(null);
    getConsoleTimestampEntries();
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(100);
    resolve('done');
    await act(async () => {
      await promise;
      Scheduler.unstable_advanceTime(20);
    });
    expect(ReactNoop).toMatchRenderedOutput('done');
    expect(getMeasureNames('Blocking')).toEqual(['Promise Resolved']);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('logs a transition restarted by a ping as a prewarm followed by the render', async () => {
    let resolved = false;
    let resolve;
    const promise = new Promise(r => {
      resolve = () => {
        resolved = true;
        r();
      };
    });
    function Thrower() {
      Scheduler.unstable_advanceTime(5);
      if (!resolved) {
        Scheduler.log('Suspend');
        throw promise;
      }
      Scheduler.log('Content');
      return 'content';
    }
    function Sibling({text}) {
      Scheduler.unstable_advanceTime(5);
      Scheduler.log(text);
      return text;
    }

    await act(() => {
      ReactNoop.render(
        <React.Suspense fallback="loading">
          <Sibling text="old" />
        </React.Suspense>,
      );
    });
    assertLog(['old']);
    getConsoleTimestampEntries();
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(100);
    React.startTransition(() => {
      ReactNoop.render(
        <React.Suspense fallback="loading">
          <Thrower />
          <Sibling text="A" />
          <Sibling text="B" />
        </React.Suspense>,
      );
    });
    // The transition suspends and keeps rendering the siblings to prewarm them.
    await waitFor(['Suspend', 'A']);

    // The ping restarts the render.
    Scheduler.unstable_advanceTime(50);
    resolve();
    await promise;
    Scheduler.unstable_advanceTime(20);
    await act(async () => {});
    assertLog(['Content', 'A', 'B']);
    expect(ReactNoop).toMatchRenderedOutput('contentAB');

    expect(getMeasureNames('Transition')).toEqual([]);
    expect(
      getConsoleTimestampEntries()
        .filter(([, , , track]) => track === 'Transition')
        .map(([name, start, end]) => [name, start, end]),
    ).toEqual([
      ['Prewarm', 105, 185],
      ['Render', 185, 200],
    ]);
  });
});
