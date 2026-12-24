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
let waitForAll;
let assertLog;
let assertConsoleErrorDev;

let readText;
let resolveText;
let useState;
let Suspense;
let Activity;
let startTransition;

describe('ReactInteractionTracing', () => {
  function stringifyDeletions(deletions) {
    return deletions
      .map(
        d =>
          `{${Object.keys(d)
            .map(key => `${key}: ${d[key]}`)
            .sort()
            .join(', ')}}`,
      )
      .join(', ');
  }
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');

    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    waitForAll = InternalTestUtils.waitForAll;
    assertLog = InternalTestUtils.assertLog;
    assertConsoleErrorDev = InternalTestUtils.assertConsoleErrorDev;

    useState = React.useState;
    startTransition = React.startTransition;
    Suspense = React.Suspense;
    Activity = React.Activity;

    const {createTextCache} = require('internal-test-utils/createTextCache');
    ({readText, resolveText} = createTextCache(
      (event, text) => `${event} [${text}]`,
    ));
  });

  function AsyncText({text}) {
    readText(text);
    Scheduler.log(text);
    return text;
  }

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  function advanceTimers(ms) {
    // Note: This advances Jest's virtual time but not React's. Use
    // ReactNoop.expire for that.
    if (typeof ms !== 'number') {
      throw new Error('Must specify ms');
    }
    jest.advanceTimersByTime(ms);
    // Wait until the end of the current tick
    // We cannot use a timer since we're faking them
    return Promise.resolve().then(() => {});
  }

  function createLoggingCallbacks() {
    const names = pending => pending.map(p => p.name || '<null>').join(', ');
    return {
      onTransitionStart: (name, startTime) =>
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`),
      onTransitionProgress: (name, startTime, time, pending) =>
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${time}, [${names(pending)}])`,
        ),
      onTransitionIncomplete: (name, startTime, time, deletions) =>
        Scheduler.log(
          `onTransitionIncomplete(${name}, ${startTime}, ${time}, [${stringifyDeletions(deletions)}])`,
        ),
      onTransitionComplete: (name, startTime, time) =>
        Scheduler.log(`onTransitionComplete(${name}, ${startTime}, ${time})`),
      onMarkerProgress: (name, marker, startTime, time, pending) =>
        Scheduler.log(
          `onMarkerProgress(${name}, ${marker}, ${startTime}, ${time}, [${names(pending)}])`,
        ),
      onMarkerIncomplete: (name, marker, startTime, time, deletions) =>
        Scheduler.log(
          `onMarkerIncomplete(${name}, ${marker}, ${startTime}, ${time}, [${stringifyDeletions(deletions)}])`,
        ),
      onMarkerComplete: (name, marker, startTime, time) =>
        Scheduler.log(
          `onMarkerComplete(${name}, ${marker}, ${startTime}, ${time})`,
        ),
    };
  }

  function takeCallbackLog() {
    return Scheduler.unstable_clearLog().filter(entry =>
      entry.startsWith('on'),
    );
  }

  // @gate enableTransitionTracing
  it('traces a page transition once with retained content', async () => {
    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: createLoggingCallbacks(),
    });
    let resolve;
    const pageB = new Promise(r => {
      resolve = r;
    });
    let open;
    function Page({page}) {
      return page === 'A' ? 'A' : React.use(pageB);
    }
    function App() {
      const [page, setPage] = useState('A');
      const [pending, start] = React.useTransition();
      open = () => start(() => setPage('B'), {name: 'open'});
      return (
        <>
          {pending ? 'Pending ' : null}
          <Suspense name="page" fallback="Loading">
            <Page page={page} />
          </Suspense>
        </>
      );
    }

    await act(() => root.render(<App />));
    expect(root.getChildrenAsJSX()).toBe('A');
    await act(() => {
      open();
      ReactNoop.expire(1000);
    });
    expect(root.getChildrenAsJSX()).toBe('Pending A');
    const before = takeCallbackLog();

    await act(() => {
      resolve('B');
      ReactNoop.expire(1000);
    });
    expect(root.getChildrenAsJSX()).toBe('B');
    expect([...before, ...takeCallbackLog()]).toEqual([
      'onTransitionStart(open, 0)',
      'onTransitionComplete(open, 0, 2000)',
    ]);
  });

  // @gate enableTransitionTracing
  it('traces a page transition once with a fresh fallback', async () => {
    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: createLoggingCallbacks(),
    });
    let resolve;
    const pageB = new Promise(r => {
      resolve = r;
    });
    let open;
    function Page({page}) {
      return page === 'A' ? 'A' : React.use(pageB);
    }
    function App() {
      const [page, setPage] = useState('A');
      const [pending, start] = React.useTransition();
      open = () => start(() => setPage('B'), {name: 'open'});
      return (
        <>
          {pending ? 'Pending ' : null}
          <Suspense key={page} name="page" fallback="Loading">
            <Page page={page} />
          </Suspense>
        </>
      );
    }

    await act(() => root.render(<App />));
    expect(root.getChildrenAsJSX()).toBe('A');
    await act(() => {
      open();
      ReactNoop.expire(1000);
    });
    expect(root.getChildrenAsJSX()).toBe('Loading');
    expect(takeCallbackLog()).toEqual([
      'onTransitionStart(open, 0)',
      'onTransitionProgress(open, 0, 1000, [page])',
    ]);

    await act(() => {
      resolve('B');
      ReactNoop.expire(1000);
    });
    expect(root.getChildrenAsJSX()).toBe('B');
    expect(takeCallbackLog()).toEqual([
      'onTransitionProgress(open, 0, 2000, [])',
      'onTransitionComplete(open, 0, 2000)',
    ]);
  });

  // @gate enableTransitionTracing
  it('traces a page transition once with standalone startTransition', async () => {
    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: createLoggingCallbacks(),
    });
    let resolve;
    const pageB = new Promise(r => {
      resolve = r;
    });
    let open;
    function Page({page}) {
      return page === 'A' ? 'A' : React.use(pageB);
    }
    function App() {
      const [page, setPage] = useState('A');
      open = () => startTransition(() => setPage('B'), {name: 'open'});
      return (
        <Suspense name="page" fallback="Loading">
          <Page page={page} />
        </Suspense>
      );
    }

    await act(() => root.render(<App />));
    expect(root.getChildrenAsJSX()).toBe('A');
    await act(() => {
      open();
      ReactNoop.expire(1000);
    });
    expect(root.getChildrenAsJSX()).toBe('A');
    const before = takeCallbackLog();

    await act(() => {
      resolve('B');
      ReactNoop.expire(1000);
    });
    expect(root.getChildrenAsJSX()).toBe('B');
    expect([...before, ...takeCallbackLog()]).toEqual([
      'onTransitionStart(open, 0)',
      'onTransitionComplete(open, 0, 2000)',
    ]);
  });

  // @gate enableTransitionTracing
  it('traces useTransition once for an Action that only awaits', async () => {
    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: createLoggingCallbacks(),
    });
    let start;
    let finish;
    function App() {
      const [pending, startAction] = React.useTransition();
      start = startAction;
      return pending ? 'Pending' : 'Ready';
    }
    await act(() => root.render(<App />));
    await act(() => {
      start(
        async () => {
          await new Promise(resolve => {
            finish = resolve;
          });
        },
        {name: 'save'},
      );
      ReactNoop.expire(1000);
    });
    expect(root.getChildrenAsJSX()).toBe('Pending');
    const before = takeCallbackLog();
    await act(async () => {
      finish();
      ReactNoop.expire(1000);
    });
    expect(root.getChildrenAsJSX()).toBe('Ready');
    expect([...before, ...takeCallbackLog()]).toEqual([
      'onTransitionStart(save, 0)',
      'onTransitionComplete(save, 0, 2000)',
    ]);
  });

  // @gate enableTransitionTracing
  it('traces an Action that only schedules an optimistic update', async () => {
    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: createLoggingCallbacks(),
    });
    let setOptimistic;
    let finish;
    function App() {
      const [value, setValue] = React.useOptimistic('Ready');
      setOptimistic = setValue;
      return value;
    }
    await act(() => root.render(<App />));
    await act(() => {
      startTransition(
        async () => {
          setOptimistic('Pending');
          await new Promise(resolve => {
            finish = resolve;
          });
        },
        {name: 'save'},
      );
      ReactNoop.expire(1000);
    });
    expect(root.getChildrenAsJSX()).toBe('Pending');
    const before = takeCallbackLog();
    await act(async () => {
      finish();
      ReactNoop.expire(1000);
    });
    expect(root.getChildrenAsJSX()).toBe('Ready');
    expect([...before, ...takeCallbackLog()]).toEqual([
      'onTransitionStart(save, 0)',
      'onTransitionComplete(save, 0, 2000)',
    ]);
  });

  // @gate enableTransitionTracing
  it('distinguishes same-name transitions at the same time and tracks each root independently', async () => {
    const firstLog = [];
    const first = ReactNoop.createRoot({
      unstable_transitionCallbacks: {
        onTransitionStart: name => firstLog.push('start ' + name),
        onTransitionComplete: name => firstLog.push('complete ' + name),
      },
    });
    const second = ReactNoop.createRoot({
      unstable_transitionCallbacks: createLoggingCallbacks(),
    });
    let start;
    function App() {
      const [pending, startAction] = React.useTransition();
      start = startAction;
      return pending ? 'Pending' : 'Ready';
    }
    await act(() => first.render(<App />));
    await act(() => {
      start(
        () => {
          second.render('A');
          second.render(
            <Suspense name="page" fallback="Loading">
              <AsyncText text="B" />
            </Suspense>,
          );
        },
        {name: 'open'},
      );
      start(() => {}, {name: 'open'});
      ReactNoop.expire(1000);
    });
    expect(first.getChildrenAsJSX()).toBe('Ready');
    expect(second.getChildrenAsJSX()).toBe('Loading');
    const before = takeCallbackLog();
    await act(() => {
      resolveText('B');
      ReactNoop.expire(1000);
    });
    expect(second.getChildrenAsJSX()).toBe('B');
    expect(firstLog).toEqual([
      'start open',
      'start open',
      'complete open',
      'complete open',
    ]);
    expect(before).toEqual([
      'onTransitionStart(open, 0)',
      'onTransitionProgress(open, 0, 1000, [page])',
    ]);
    expect(takeCallbackLog()).toEqual([
      'onTransitionProgress(open, 0, 2000, [])',
      'onTransitionComplete(open, 0, 2000)',
    ]);
  });

  // @gate enableTransitionTracing
  it('should not call callbacks when transition is not defined', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
      onMarkerProgress: (
        transitioName,
        markerName,
        startTime,
        currentTime,
        pending,
      ) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onMarkerProgress(${transitioName}, ${markerName}, ${startTime}, ${currentTime}, [${suspenseNames}])`,
        );
      },
      onMarkerComplete: (transitioName, markerName, startTime, endTime) => {
        Scheduler.log(
          `onMarkerComplete(${transitioName}, ${markerName}, ${startTime}, ${endTime})`,
        );
      },
    };

    function App({navigate}) {
      return (
        <div>
          {navigate ? (
            <React.unstable_TracingMarker name="marker">
              <Text text="Page Two" />
            </React.unstable_TracingMarker>
          ) : (
            <Text text="Page One" />
          )}
        </div>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App navigate={false} />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll(['Page One']);

      await act(async () => {
        startTransition(() => root.render(<App navigate={true} />));

        ReactNoop.expire(1000);
        await advanceTimers(1000);

        // Doesn't call transition or marker code
        await waitForAll(['Page Two']);

        startTransition(() => root.render(<App navigate={false} />), {
          name: 'transition',
        });
        await waitForAll([
          'Page One',
          'onTransitionStart(transition, 2000)',
          'onTransitionComplete(transition, 2000, 2000)',
        ]);
      });
    });
  });

  // @gate enableTransitionTracing
  it('should correctly trace basic interaction', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
    };

    let navigateToPageTwo;
    function App() {
      const [navigate, setNavigate] = useState(false);
      navigateToPageTwo = () => {
        setNavigate(true);
      };

      return (
        <div>
          {navigate ? <Text text="Page Two" /> : <Text text="Page One" />}
        </div>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll(['Page One']);

      await act(async () => {
        startTransition(() => navigateToPageTwo(), {name: 'page transition'});

        ReactNoop.expire(1000);
        await advanceTimers(1000);

        await waitForAll([
          'Page Two',
          'onTransitionStart(page transition, 1000)',
          'onTransitionComplete(page transition, 1000, 2000)',
        ]);
      });
    });
  });

  // @gate enableTransitionTracing
  it('multiple updates in transition callback should only result in one transitionStart/transitionComplete call', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
    };

    let navigateToPageTwo;
    let setText;
    function App() {
      const [navigate, setNavigate] = useState(false);
      const [text, _setText] = useState('hide');
      navigateToPageTwo = () => setNavigate(true);
      setText = () => _setText('show');

      return (
        <div>
          {navigate ? (
            <Text text={`Page Two: ${text}`} />
          ) : (
            <Text text={`Page One: ${text}`} />
          )}
        </div>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll(['Page One: hide']);

      await act(async () => {
        startTransition(
          () => {
            navigateToPageTwo();
            setText();
          },
          {name: 'page transition'},
        );

        ReactNoop.expire(1000);
        await advanceTimers(1000);

        await waitForAll([
          'Page Two: show',
          'onTransitionStart(page transition, 1000)',
          'onTransitionComplete(page transition, 1000, 2000)',
        ]);
      });
    });
  });

  // @gate enableTransitionTracing
  it('should correctly trace interactions for async roots', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
    };
    let navigateToPageTwo;
    function App() {
      const [navigate, setNavigate] = useState(false);
      navigateToPageTwo = () => {
        setNavigate(true);
      };

      return (
        <div>
          {navigate ? (
            <Suspense
              fallback={<Text text="Loading..." />}
              name="suspense page">
              <AsyncText text="Page Two" />
            </Suspense>
          ) : (
            <Text text="Page One" />
          )}
        </div>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll(['Page One']);
    });

    await act(async () => {
      startTransition(() => navigateToPageTwo(), {name: 'page transition'});

      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Suspend [Page Two]',
        'Loading...',
        // pre-warming
        'Suspend [Page Two]',
        // end pre-warming
        'onTransitionStart(page transition, 1000)',
        'onTransitionProgress(page transition, 1000, 2000, [suspense page])',
      ]);

      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await resolveText('Page Two');

      await waitForAll([
        'Page Two',
        'onTransitionProgress(page transition, 1000, 3000, [])',
        'onTransitionComplete(page transition, 1000, 3000)',
      ]);
    });
  });

  // @gate enableTransitionTracing
  it('should correctly trace multiple separate root interactions', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
    };

    let navigateToPageTwo;
    let showTextFn;
    function App() {
      const [navigate, setNavigate] = useState(false);
      const [showText, setShowText] = useState(false);

      navigateToPageTwo = () => {
        setNavigate(true);
      };

      showTextFn = () => {
        setShowText(true);
      };

      return (
        <div>
          {navigate ? (
            <>
              {showText ? (
                <Suspense
                  name="show text"
                  fallback={<Text text="Show Text Loading..." />}>
                  <AsyncText text="Show Text" />
                </Suspense>
              ) : null}
              <Suspense
                fallback={<Text text="Loading..." />}
                name="suspense page">
                <AsyncText text="Page Two" />
              </Suspense>
            </>
          ) : (
            <Text text="Page One" />
          )}
        </div>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll(['Page One']);
    });

    await act(async () => {
      startTransition(() => navigateToPageTwo(), {name: 'page transition'});

      await waitForAll([
        'Suspend [Page Two]',
        'Loading...',
        // pre-warming
        'Suspend [Page Two]',
        // end pre-warming
        'onTransitionStart(page transition, 1000)',
        'onTransitionProgress(page transition, 1000, 1000, [suspense page])',
      ]);

      await resolveText('Page Two');
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Page Two',
        'onTransitionProgress(page transition, 1000, 2000, [])',
        'onTransitionComplete(page transition, 1000, 2000)',
      ]);

      startTransition(() => showTextFn(), {name: 'text transition'});
      await waitForAll([
        'Suspend [Show Text]',
        'Show Text Loading...',
        'Page Two',
        // pre-warming
        'Suspend [Show Text]',
        // end pre-warming
        'onTransitionStart(text transition, 2000)',
        'onTransitionProgress(text transition, 2000, 2000, [show text])',
      ]);

      await resolveText('Show Text');
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Show Text',
        'onTransitionProgress(text transition, 2000, 3000, [])',
        'onTransitionComplete(text transition, 2000, 3000)',
      ]);
    });
  });

  // @gate enableTransitionTracing
  it('should correctly trace multiple intertwined root interactions', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
    };
    let navigateToPageTwo;
    let showTextFn;
    function App() {
      const [navigate, setNavigate] = useState(false);
      const [showText, setShowText] = useState(false);
      navigateToPageTwo = () => {
        setNavigate(true);
      };

      showTextFn = () => {
        setShowText(true);
      };

      return (
        <div>
          {navigate ? (
            <>
              {showText ? (
                <Suspense
                  name="show text"
                  fallback={<Text text="Show Text Loading..." />}>
                  <AsyncText text="Show Text" />
                </Suspense>
              ) : null}
              <Suspense
                fallback={<Text text="Loading..." />}
                name="suspense page">
                <AsyncText text="Page Two" />
              </Suspense>
            </>
          ) : (
            <Text text="Page One" />
          )}
        </div>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll(['Page One']);
    });

    await act(async () => {
      startTransition(() => navigateToPageTwo(), {name: 'page transition'});
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Suspend [Page Two]',
        'Loading...',
        // pre-warming
        'Suspend [Page Two]',
        // end pre-warming
        'onTransitionStart(page transition, 1000)',
        'onTransitionProgress(page transition, 1000, 2000, [suspense page])',
      ]);
    });

    await act(async () => {
      startTransition(() => showTextFn(), {name: 'show text'});

      await waitForAll([
        'Suspend [Show Text]',
        'Show Text Loading...',
        'Suspend [Page Two]',
        'Loading...',
        // pre-warming
        'Suspend [Show Text]',
        'Suspend [Page Two]',
        // end pre-warming
        'onTransitionStart(show text, 2000)',
        'onTransitionProgress(show text, 2000, 2000, [show text])',
      ]);
    });

    await act(async () => {
      await resolveText('Page Two');
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Page Two',
        'onTransitionProgress(page transition, 1000, 3000, [])',
        'onTransitionComplete(page transition, 1000, 3000)',
      ]);

      await resolveText('Show Text');
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Show Text',
        'onTransitionProgress(show text, 2000, 4000, [])',
        'onTransitionComplete(show text, 2000, 4000)',
      ]);
    });
  });

  // @gate enableTransitionTracing
  it('trace interaction with nested and sibling suspense boundaries', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
    };

    let navigateToPageTwo;
    function App() {
      const [navigate, setNavigate] = useState(false);
      navigateToPageTwo = () => {
        setNavigate(true);
      };

      return (
        <div>
          {navigate ? (
            <>
              <Suspense
                fallback={<Text text="Loading..." />}
                name="suspense page">
                <AsyncText text="Page Two" />
                <Suspense
                  name="show text one"
                  fallback={<Text text="Show Text One Loading..." />}>
                  <AsyncText text="Show Text One" />
                </Suspense>
                <div>
                  <Suspense
                    name="show text two"
                    fallback={<Text text="Show Text Two Loading..." />}>
                    <AsyncText text="Show Text Two" />
                  </Suspense>
                </div>
              </Suspense>
            </>
          ) : (
            <Text text="Page One" />
          )}
        </div>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll(['Page One']);
    });

    await act(async () => {
      startTransition(() => navigateToPageTwo(), {name: 'page transition'});
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Suspend [Page Two]',
        'Loading...',
        // pre-warming
        'Suspend [Page Two]',
        'Suspend [Show Text One]',
        'Show Text One Loading...',
        'Suspend [Show Text Two]',
        'Show Text Two Loading...',
        // end pre-warming
        'onTransitionStart(page transition, 1000)',
        'onTransitionProgress(page transition, 1000, 2000, [suspense page])',
      ]);

      resolveText('Page Two');
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Page Two',
        'Suspend [Show Text One]',
        'Show Text One Loading...',
        'Suspend [Show Text Two]',
        'Show Text Two Loading...',
        // pre-warming
        'Suspend [Show Text One]',
        'Suspend [Show Text Two]',
        // end pre-warming
        'onTransitionProgress(page transition, 1000, 3000, [show text one, show text two])',
      ]);

      resolveText('Show Text One');
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Show Text One',
        'onTransitionProgress(page transition, 1000, 4000, [show text two])',
      ]);

      resolveText('Show Text Two');
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Show Text Two',
        'onTransitionProgress(page transition, 1000, 5000, [])',
        'onTransitionComplete(page transition, 1000, 5000)',
      ]);
    });
  });

  // @gate enableTransitionTracing
  it('trace interactions with the same child suspense boundaries', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
    };

    let setNavigate;
    let setShowTextOne;
    let setShowTextTwo;
    function App() {
      const [navigate, _setNavigate] = useState(false);
      const [showTextOne, _setShowTextOne] = useState(false);
      const [showTextTwo, _setShowTextTwo] = useState(false);

      setNavigate = () => _setNavigate(true);
      setShowTextOne = () => _setShowTextOne(true);
      setShowTextTwo = () => _setShowTextTwo(true);

      return (
        <div>
          {navigate ? (
            <>
              <Suspense
                fallback={<Text text="Loading..." />}
                name="suspense page">
                <AsyncText text="Page Two" />
                {/* showTextOne is entangled with navigate */}
                {showTextOne ? (
                  <Suspense
                    name="show text one"
                    fallback={<Text text="Show Text One Loading..." />}>
                    <AsyncText text="Show Text One" />
                  </Suspense>
                ) : null}
                <Suspense fallback={<Text text="Show Text Loading..." />}>
                  <AsyncText text="Show Text" />
                </Suspense>
                {/* showTextTwo's suspense boundaries shouldn't stop navigate's suspense boundaries
                 from completing */}
                {showTextTwo ? (
                  <Suspense
                    name="show text two"
                    fallback={<Text text="Show Text Two Loading..." />}>
                    <AsyncText text="Show Text Two" />
                  </Suspense>
                ) : null}
              </Suspense>
            </>
          ) : (
            <Text text="Page One" />
          )}
        </div>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll(['Page One']);
    });

    await act(async () => {
      startTransition(() => setNavigate(), {name: 'navigate'});
      startTransition(() => setShowTextOne(), {name: 'show text one'});
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Suspend [Page Two]',
        'Loading...',
        // pre-warming
        'Suspend [Page Two]',
        'Suspend [Show Text One]',
        'Show Text One Loading...',
        'Suspend [Show Text]',
        'Show Text Loading...',
        // end pre-warming
        'onTransitionStart(navigate, 1000)',
        'onTransitionStart(show text one, 1000)',
        'onTransitionProgress(navigate, 1000, 2000, [suspense page])',
        'onTransitionProgress(show text one, 1000, 2000, [suspense page])',
      ]);

      resolveText('Page Two');
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Page Two',
        'Suspend [Show Text One]',
        'Show Text One Loading...',
        'Suspend [Show Text]',
        'Show Text Loading...',
        // pre-warming
        'Suspend [Show Text One]',
        'Suspend [Show Text]',
        // end pre-warming
        'onTransitionProgress(navigate, 1000, 3000, [show text one, <null>])',
        'onTransitionProgress(show text one, 1000, 3000, [show text one, <null>])',
      ]);

      startTransition(() => setShowTextTwo(), {name: 'show text two'});
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Page Two',
        'Suspend [Show Text One]',
        'Show Text One Loading...',
        'Suspend [Show Text]',
        'Show Text Loading...',
        'Suspend [Show Text Two]',
        'Show Text Two Loading...',
        // pre-warming
        'Suspend [Show Text One]',
        'Suspend [Show Text]',
        'Suspend [Show Text Two]',
        // end pre-warming
        'onTransitionStart(show text two, 3000)',
        'onTransitionProgress(show text two, 3000, 4000, [show text two])',
      ]);

      // This should not cause navigate to finish because it's entangled with
      // show text one
      resolveText('Show Text');
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Show Text',
        'onTransitionProgress(navigate, 1000, 5000, [show text one])',
        'onTransitionProgress(show text one, 1000, 5000, [show text one])',
      ]);

      // This should not cause show text two to finish but nothing else
      resolveText('Show Text Two');
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Show Text Two',
        'onTransitionProgress(show text two, 3000, 6000, [])',
        'onTransitionComplete(show text two, 3000, 6000)',
      ]);

      // This should cause everything to finish
      resolveText('Show Text One');
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Show Text One',
        'onTransitionProgress(navigate, 1000, 7000, [])',
        'onTransitionProgress(show text one, 1000, 7000, [])',
        'onTransitionComplete(navigate, 1000, 7000)',
        'onTransitionComplete(show text one, 1000, 7000)',
      ]);
    });
  });

  // @gate enableTransitionTracing
  it('should correctly trace basic interaction with tracing markers', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
      onMarkerProgress: (
        transitioName,
        markerName,
        startTime,
        currentTime,
        pending,
      ) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onMarkerProgress(${transitioName}, ${markerName}, ${startTime}, ${currentTime}, [${suspenseNames}])`,
        );
      },
      onMarkerComplete: (transitioName, markerName, startTime, endTime) => {
        Scheduler.log(
          `onMarkerComplete(${transitioName}, ${markerName}, ${startTime}, ${endTime})`,
        );
      },
    };

    let navigateToPageTwo;
    function App() {
      const [navigate, setNavigate] = useState(false);
      navigateToPageTwo = () => {
        setNavigate(true);
      };

      return (
        <div>
          {navigate ? (
            <React.unstable_TracingMarker name="marker two" key="marker two">
              <Text text="Page Two" />
            </React.unstable_TracingMarker>
          ) : (
            <React.unstable_TracingMarker name="marker one">
              <Text text="Page One" />
            </React.unstable_TracingMarker>
          )}
        </div>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll(['Page One']);

      await act(async () => {
        startTransition(() => navigateToPageTwo(), {name: 'page transition'});

        ReactNoop.expire(1000);
        await advanceTimers(1000);

        await waitForAll([
          'Page Two',
          'onTransitionStart(page transition, 1000)',
          'onMarkerComplete(page transition, marker two, 1000, 2000)',
          'onTransitionComplete(page transition, 1000, 2000)',
        ]);
      });
    });
  });

  // @gate enableTransitionTracing
  it('should correctly trace interactions for tracing markers', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
      onMarkerProgress: (
        transitioName,
        markerName,
        startTime,
        currentTime,
        pending,
      ) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onMarkerProgress(${transitioName}, ${markerName}, ${startTime}, ${currentTime}, [${suspenseNames}])`,
        );
      },
      onMarkerComplete: (transitioName, markerName, startTime, endTime) => {
        Scheduler.log(
          `onMarkerComplete(${transitioName}, ${markerName}, ${startTime}, ${endTime})`,
        );
      },
    };
    let navigateToPageTwo;
    function App() {
      const [navigate, setNavigate] = useState(false);
      navigateToPageTwo = () => {
        setNavigate(true);
      };

      return (
        <div>
          {navigate ? (
            <Suspense
              fallback={<Text text="Loading..." />}
              name="suspense page">
              <AsyncText text="Page Two" />
              <React.unstable_TracingMarker name="sync marker" />
              <React.unstable_TracingMarker name="async marker">
                <Suspense
                  fallback={<Text text="Loading..." />}
                  name="marker suspense">
                  <AsyncText text="Marker Text" />
                </Suspense>
              </React.unstable_TracingMarker>
            </Suspense>
          ) : (
            <Text text="Page One" />
          )}
        </div>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll(['Page One']);
    });

    await act(async () => {
      startTransition(() => navigateToPageTwo(), {name: 'page transition'});

      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Suspend [Page Two]',
        'Loading...',
        // pre-warming
        'Suspend [Page Two]',
        'Suspend [Marker Text]',
        'Loading...',
        // end pre-warming
        'onTransitionStart(page transition, 1000)',
      ]);

      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await resolveText('Page Two');

      await waitForAll([
        'Page Two',
        'Suspend [Marker Text]',
        'Loading...',
        // pre-warming
        'Suspend [Marker Text]',
        // end pre-warming
        'onMarkerProgress(page transition, async marker, 1000, 3000, [marker suspense])',
        'onMarkerComplete(page transition, sync marker, 1000, 3000)',
      ]);

      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await resolveText('Marker Text');

      await waitForAll([
        'Marker Text',
        'onMarkerProgress(page transition, async marker, 1000, 4000, [])',
        'onMarkerComplete(page transition, async marker, 1000, 4000)',
        'onTransitionComplete(page transition, 1000, 4000)',
      ]);
    });
  });

  // @gate enableTransitionTracing
  it('trace interaction with multiple tracing markers', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
      onMarkerProgress: (
        transitioName,
        markerName,
        startTime,
        currentTime,
        pending,
      ) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onMarkerProgress(${transitioName}, ${markerName}, ${startTime}, ${currentTime}, [${suspenseNames}])`,
        );
      },
      onMarkerComplete: (transitioName, markerName, startTime, endTime) => {
        Scheduler.log(
          `onMarkerComplete(${transitioName}, ${markerName}, ${startTime}, ${endTime})`,
        );
      },
    };

    let navigateToPageTwo;
    function App() {
      const [navigate, setNavigate] = useState(false);
      navigateToPageTwo = () => {
        setNavigate(true);
      };

      return (
        <div>
          {navigate ? (
            <React.unstable_TracingMarker name="outer marker">
              <Suspense fallback={<Text text="Outer..." />} name="outer">
                <AsyncText text="Outer Text" />
                <Suspense
                  fallback={<Text text="Inner One..." />}
                  name="inner one">
                  <React.unstable_TracingMarker name="marker one">
                    <AsyncText text="Inner Text One" />
                  </React.unstable_TracingMarker>
                </Suspense>
                <Suspense
                  fallback={<Text text="Inner Two..." />}
                  name="inner two">
                  <React.unstable_TracingMarker name="marker two">
                    <AsyncText text="Inner Text Two" />
                  </React.unstable_TracingMarker>
                </Suspense>
              </Suspense>
            </React.unstable_TracingMarker>
          ) : (
            <Text text="Page One" />
          )}
        </div>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll(['Page One']);
    });

    await act(async () => {
      startTransition(() => navigateToPageTwo(), {name: 'page transition'});

      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Suspend [Outer Text]',
        'Outer...',
        // pre-warming
        'Suspend [Outer Text]',
        'Suspend [Inner Text One]',
        'Inner One...',
        'Suspend [Inner Text Two]',
        'Inner Two...',
        // end pre-warming
        'onTransitionStart(page transition, 1000)',
        'onMarkerProgress(page transition, outer marker, 1000, 2000, [outer])',
      ]);

      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await resolveText('Inner Text Two');
      await waitForAll([]);

      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await resolveText('Outer Text');
      await waitForAll([
        'Outer Text',
        'Suspend [Inner Text One]',
        'Inner One...',
        'Inner Text Two',
        // pre-warming
        'Suspend [Inner Text One]',
        // end pre-warming
        'onMarkerProgress(page transition, outer marker, 1000, 4000, [inner one])',
        'onMarkerComplete(page transition, marker two, 1000, 4000)',
      ]);

      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await resolveText('Inner Text One');
      await waitForAll([
        'Inner Text One',
        'onMarkerProgress(page transition, outer marker, 1000, 5000, [])',
        'onMarkerComplete(page transition, marker one, 1000, 5000)',
        'onMarkerComplete(page transition, outer marker, 1000, 5000)',
        'onTransitionComplete(page transition, 1000, 5000)',
      ]);
    });
  });

  // @gate enableTransitionTracing
  it('warn and calls marker incomplete if name changes before transition completes', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
      onMarkerProgress: (
        transitioName,
        markerName,
        startTime,
        currentTime,
        pending,
      ) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onMarkerProgress(${transitioName}, ${markerName}, ${startTime}, ${currentTime}, [${suspenseNames}])`,
        );
      },
      onMarkerIncomplete: (
        transitionName,
        markerName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onMarkerIncomplete(${transitionName}, ${markerName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onTransitionIncomplete: (
        transitionName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onTransitionIncomplete(${transitionName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onMarkerComplete: (transitioName, markerName, startTime, endTime) => {
        Scheduler.log(
          `onMarkerComplete(${transitioName}, ${markerName}, ${startTime}, ${endTime})`,
        );
      },
    };

    function App({navigate, markerName}) {
      return (
        <div>
          {navigate ? (
            <React.unstable_TracingMarker name={markerName}>
              <Suspense fallback={<Text text="Loading..." />}>
                <AsyncText text="Page Two" />
              </Suspense>
            </React.unstable_TracingMarker>
          ) : (
            <Text text="Page One" />
          )}
        </div>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App navigate={false} markerName="marker one" />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll(['Page One']);

      startTransition(
        () => root.render(<App navigate={true} markerName="marker one" />),
        {
          name: 'transition one',
        },
      );
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Suspend [Page Two]',
        'Loading...',
        // pre-warming
        'Suspend [Page Two]',
        'onTransitionStart(transition one, 1000)',
        'onMarkerProgress(transition one, marker one, 1000, 2000, [<null>])',
        'onTransitionProgress(transition one, 1000, 2000, [<null>])',
      ]);

      root.render(<App navigate={true} markerName="marker two" />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Suspend [Page Two]',
        'Loading...',
        // pre-warming
        'Suspend [Page Two]',
        'onMarkerIncomplete(transition one, marker one, 1000, 3000, [{endTime: 3000, name: marker one, newName: marker two, type: marker}])',
        'onTransitionIncomplete(transition one, 1000, 3000, [{endTime: 3000, name: marker one, newName: marker two, type: marker}])',
      ]);
      assertConsoleErrorDev([
        'Changing the name of a tracing marker after mount is not supported. ' +
          'To remount the tracing marker, pass it a new key.\n' +
          '    in App (at **)',
      ]);

      resolveText('Page Two');
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Page Two',
        'onMarkerProgress(transition one, marker one, 1000, 4000, [])',
        'onTransitionProgress(transition one, 1000, 4000, [])',
      ]);
    });
  });

  // @gate enableTransitionTracing
  it('reports a marker renamed while hidden as incomplete', async () => {
    const transitionCallbacks = {
      onMarkerIncomplete: (
        transitionName,
        markerName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onMarkerIncomplete(${transitionName}, ${markerName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onMarkerComplete: (transitionName, markerName, startTime, endTime) => {
        Scheduler.log(
          `onMarkerComplete(${transitionName}, ${markerName}, ${startTime}, ${endTime})`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
    };

    function App({mode, markerName}) {
      return (
        <Activity mode={mode}>
          <React.unstable_TracingMarker name={markerName}>
            <Suspense name="page" fallback="Loading...">
              <AsyncText text="Page" />
            </Suspense>
          </React.unstable_TracingMarker>
        </Activity>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      startTransition(
        () => root.render(<App mode="visible" markerName="one" />),
        {name: 'transition'},
      );
      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });
    assertLog(['Suspend [Page]', 'Suspend [Page]']);

    await act(async () => {
      root.render(<App mode="hidden" markerName="one" />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });
    Scheduler.unstable_clearLog();
    await act(async () => {
      root.render(<App mode="hidden" markerName="two" />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });
    assertConsoleErrorDev([
      'Changing the name of a tracing marker after mount is not supported. ' +
        'To remount the tracing marker, pass it a new key.\n' +
        '    in App (at **)',
    ]);
    expect(takeCallbackLog()).toEqual([
      'onMarkerIncomplete(transition, one, 0, 3000, [{endTime: 3000, name: one, newName: two, type: marker}])',
    ]);

    // Resolving while still hidden must not falsely complete the renamed marker.
    await act(async () => {
      resolveText('Page');
      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });
    expect(takeCallbackLog()).toEqual([]);

    await act(async () => {
      root.render(<App mode="visible" markerName="two" />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });
    expect(takeCallbackLog()).toEqual([]);
  });

  // @gate enableTransitionTracing
  it('a renamed marker reports progress under the name it mounted with', async () => {
    const transitionCallbacks = {
      onMarkerProgress: (
        transitionName,
        markerName,
        startTime,
        currentTime,
        pending,
      ) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onMarkerProgress(${transitionName}, ${markerName}, ${startTime}, ${currentTime}, [${suspenseNames}])`,
        );
      },
    };

    function App({markerName, showFirst}) {
      return (
        <React.unstable_TracingMarker name={markerName}>
          {showFirst ? (
            <Suspense name="first" fallback="Loading first...">
              <AsyncText text="First" />
            </Suspense>
          ) : null}
          <Suspense name="second" fallback="Loading second...">
            <AsyncText text="Second" />
          </Suspense>
        </React.unstable_TracingMarker>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      startTransition(
        () => root.render(<App markerName="one" showFirst={true} />),
        {name: 'transition'},
      );
      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });
    Scheduler.unstable_clearLog();

    await act(async () => {
      root.render(<App markerName="two" showFirst={true} />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });
    assertConsoleErrorDev([
      'Changing the name of a tracing marker after mount is not supported. ' +
        'To remount the tracing marker, pass it a new key.\n' +
        '    in App (at **)',
    ]);
    Scheduler.unstable_clearLog();

    await act(async () => {
      root.render(<App markerName="two" showFirst={false} />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });
    expect(
      Scheduler.unstable_clearLog().filter(entry => entry.startsWith('on')),
    ).toEqual(['onMarkerProgress(transition, one, 0, 3000, [second])']);
  });

  // @gate enableTransitionTracing
  it('marker incomplete for tree with parent and sibling tracing markers', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
      onMarkerProgress: (
        transitioName,
        markerName,
        startTime,
        currentTime,
        pending,
      ) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onMarkerProgress(${transitioName}, ${markerName}, ${startTime}, ${currentTime}, [${suspenseNames}])`,
        );
      },
      onMarkerIncomplete: (
        transitionName,
        markerName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onMarkerIncomplete(${transitionName}, ${markerName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onTransitionIncomplete: (
        transitionName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onTransitionIncomplete(${transitionName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onMarkerComplete: (transitioName, markerName, startTime, endTime) => {
        Scheduler.log(
          `onMarkerComplete(${transitioName}, ${markerName}, ${startTime}, ${endTime})`,
        );
      },
    };

    function App({navigate, showMarker}) {
      return (
        <div>
          {navigate ? (
            <React.unstable_TracingMarker name="parent">
              {showMarker ? (
                <React.unstable_TracingMarker name="marker one">
                  <Suspense
                    name="suspense page"
                    fallback={<Text text="Loading..." />}>
                    <AsyncText text="Page Two" />
                  </Suspense>
                </React.unstable_TracingMarker>
              ) : (
                <Suspense
                  name="suspense page"
                  fallback={<Text text="Loading..." />}>
                  <AsyncText text="Page Two" />
                </Suspense>
              )}
              <React.unstable_TracingMarker name="sibling">
                <Suspense
                  name="suspense sibling"
                  fallback={<Text text="Sibling Loading..." />}>
                  <AsyncText text="Sibling Text" />
                </Suspense>
              </React.unstable_TracingMarker>
            </React.unstable_TracingMarker>
          ) : (
            <Text text="Page One" />
          )}
        </div>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App navigate={false} showMarker={true} />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll(['Page One']);

      startTransition(
        () => root.render(<App navigate={true} showMarker={true} />),
        {
          name: 'transition one',
        },
      );
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Suspend [Page Two]',
        'Loading...',
        'Suspend [Sibling Text]',
        'Sibling Loading...',
        // pre-warming
        'Suspend [Page Two]',
        'Suspend [Sibling Text]',
        // end pre-warming
        'onTransitionStart(transition one, 1000)',
        'onMarkerProgress(transition one, marker one, 1000, 2000, [suspense page])',
        'onMarkerProgress(transition one, parent, 1000, 2000, [suspense page, suspense sibling])',
        'onMarkerProgress(transition one, sibling, 1000, 2000, [suspense sibling])',
        'onTransitionProgress(transition one, 1000, 2000, [suspense page, suspense sibling])',
      ]);
      root.render(<App navigate={true} showMarker={false} />);

      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Suspend [Page Two]',
        'Loading...',
        'Suspend [Sibling Text]',
        'Sibling Loading...',
        // pre-warming
        'Suspend [Page Two]',
        'Suspend [Sibling Text]',
        // end pre-warming
        'onMarkerProgress(transition one, parent, 1000, 3000, [suspense sibling])',
        'onMarkerIncomplete(transition one, marker one, 1000, 3000, [{endTime: 3000, name: marker one, type: marker}, {endTime: 3000, name: suspense page, type: suspense}])',
        'onMarkerIncomplete(transition one, parent, 1000, 3000, [{endTime: 3000, name: marker one, type: marker}, {endTime: 3000, name: suspense page, type: suspense}])',
        'onTransitionIncomplete(transition one, 1000, 3000, [{endTime: 3000, name: marker one, type: marker}, {endTime: 3000, name: suspense page, type: suspense}])',
      ]);

      root.render(<App navigate={true} showMarker={true} />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Suspend [Page Two]',
        'Loading...',
        'Suspend [Sibling Text]',
        'Sibling Loading...',
        // pre-warming
        'Suspend [Page Two]',
        'Suspend [Sibling Text]',
      ]);
    });

    resolveText('Page Two');
    ReactNoop.expire(1000);
    await advanceTimers(1000);
    await waitForAll(['Page Two']);

    resolveText('Sibling Text');
    ReactNoop.expire(1000);
    await advanceTimers(1000);
    await waitForAll([
      'Sibling Text',
      'onMarkerProgress(transition one, sibling, 1000, 6000, [])',
      'onMarkerProgress(transition one, parent, 1000, 6000, [])',
      // Calls markerComplete and transitionComplete for all parents
      'onMarkerComplete(transition one, sibling, 1000, 6000)',
      'onTransitionProgress(transition one, 1000, 6000, [])',
    ]);
  });

  // @gate enableTransitionTracing
  it('marker gets deleted', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
      onMarkerProgress: (
        transitioName,
        markerName,
        startTime,
        currentTime,
        pending,
      ) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onMarkerProgress(${transitioName}, ${markerName}, ${startTime}, ${currentTime}, [${suspenseNames}])`,
        );
      },
      onMarkerIncomplete: (
        transitionName,
        markerName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onMarkerIncomplete(${transitionName}, ${markerName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onTransitionIncomplete: (
        transitionName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onTransitionIncomplete(${transitionName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onMarkerComplete: (transitioName, markerName, startTime, endTime) => {
        Scheduler.log(
          `onMarkerComplete(${transitioName}, ${markerName}, ${startTime}, ${endTime})`,
        );
      },
    };

    function App({navigate, deleteOne}) {
      return (
        <div>
          {navigate ? (
            <React.unstable_TracingMarker name="parent">
              {!deleteOne ? (
                <div>
                  <React.unstable_TracingMarker name="one">
                    <Suspense
                      name="suspense one"
                      fallback={<Text text="Loading One..." />}>
                      <AsyncText text="Page One" />
                    </Suspense>
                  </React.unstable_TracingMarker>
                </div>
              ) : null}
              <React.unstable_TracingMarker name="two">
                <Suspense
                  name="suspense two"
                  fallback={<Text text="Loading Two..." />}>
                  <AsyncText text="Page Two" />
                </Suspense>
              </React.unstable_TracingMarker>
            </React.unstable_TracingMarker>
          ) : (
            <Text text="Page One" />
          )}
        </div>
      );
    }
    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App navigate={false} deleteOne={false} />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll(['Page One']);

      startTransition(
        () => root.render(<App navigate={true} deleteOne={false} />),
        {
          name: 'transition',
        },
      );
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Suspend [Page One]',
        'Loading One...',
        'Suspend [Page Two]',
        'Loading Two...',
        // pre-warming
        'Suspend [Page One]',
        'Suspend [Page Two]',
        // end pre-warming
        'onTransitionStart(transition, 1000)',
        'onMarkerProgress(transition, one, 1000, 2000, [suspense one])',
        'onMarkerProgress(transition, parent, 1000, 2000, [suspense one, suspense two])',
        'onMarkerProgress(transition, two, 1000, 2000, [suspense two])',
        'onTransitionProgress(transition, 1000, 2000, [suspense one, suspense two])',
      ]);

      root.render(<App navigate={true} deleteOne={true} />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Suspend [Page Two]',
        'Loading Two...',
        // pre-warming
        'Suspend [Page Two]',
        // end pre-warming
        'onMarkerProgress(transition, parent, 1000, 3000, [suspense two])',
        'onMarkerIncomplete(transition, one, 1000, 3000, [{endTime: 3000, name: one, type: marker}, {endTime: 3000, name: suspense one, type: suspense}])',
        'onMarkerIncomplete(transition, parent, 1000, 3000, [{endTime: 3000, name: one, type: marker}, {endTime: 3000, name: suspense one, type: suspense}])',
        'onTransitionIncomplete(transition, 1000, 3000, [{endTime: 3000, name: one, type: marker}, {endTime: 3000, name: suspense one, type: suspense}])',
      ]);

      await resolveText('Page Two');
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Page Two',
        // Marker progress will still get called after incomplete but not marker complete
        'onMarkerProgress(transition, two, 1000, 4000, [])',
        'onMarkerProgress(transition, parent, 1000, 4000, [])',
        'onMarkerComplete(transition, two, 1000, 4000)',
        // Transition progress will still get called after incomplete but not transition complete
        'onTransitionProgress(transition, 1000, 4000, [])',
      ]);
    });
  });

  // @gate enableTransitionTracing
  it('Suspense boundary added by the transition is deleted', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
      onMarkerProgress: (
        transitioName,
        markerName,
        startTime,
        currentTime,
        pending,
      ) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onMarkerProgress(${transitioName}, ${markerName}, ${startTime}, ${currentTime}, [${suspenseNames}])`,
        );
      },
      onMarkerIncomplete: (
        transitionName,
        markerName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onMarkerIncomplete(${transitionName}, ${markerName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onTransitionIncomplete: (
        transitionName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onTransitionIncomplete(${transitionName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onMarkerComplete: (transitioName, markerName, startTime, endTime) => {
        Scheduler.log(
          `onMarkerComplete(${transitioName}, ${markerName}, ${startTime}, ${endTime})`,
        );
      },
    };

    function App({navigate, deleteOne}) {
      return (
        <div>
          {navigate ? (
            <React.unstable_TracingMarker name="parent">
              <React.unstable_TracingMarker name="one">
                {!deleteOne ? (
                  <Suspense
                    name="suspense one"
                    fallback={<Text text="Loading One..." />}>
                    <AsyncText text="Page One" />
                    <React.unstable_TracingMarker name="page one" />
                    <Suspense
                      name="suspense child"
                      fallback={<Text text="Loading Child..." />}>
                      <React.unstable_TracingMarker name="child" />
                      <AsyncText text="Child" />
                    </Suspense>
                  </Suspense>
                ) : null}
              </React.unstable_TracingMarker>
              <React.unstable_TracingMarker name="two">
                <Suspense
                  name="suspense two"
                  fallback={<Text text="Loading Two..." />}>
                  <AsyncText text="Page Two" />
                </Suspense>
              </React.unstable_TracingMarker>
            </React.unstable_TracingMarker>
          ) : (
            <Text text="Page One" />
          )}
        </div>
      );
    }
    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      root.render(<App navigate={false} deleteOne={false} />);

      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll(['Page One']);

      startTransition(
        () => root.render(<App navigate={true} deleteOne={false} />),
        {
          name: 'transition',
        },
      );
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Suspend [Page One]',
        'Loading One...',
        'Suspend [Page Two]',
        'Loading Two...',
        // pre-warming
        'Suspend [Page One]',
        'Suspend [Child]',
        'Loading Child...',
        'Suspend [Page Two]',
        // end pre-warming
        'onTransitionStart(transition, 1000)',
        'onMarkerProgress(transition, one, 1000, 2000, [suspense one])',
        'onMarkerProgress(transition, parent, 1000, 2000, [suspense one, suspense two])',
        'onMarkerProgress(transition, two, 1000, 2000, [suspense two])',
        'onTransitionProgress(transition, 1000, 2000, [suspense one, suspense two])',
      ]);

      await resolveText('Page One');
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Page One',
        'Suspend [Child]',
        'Loading Child...',
        // pre-warming
        'Suspend [Child]',
        // end pre-warming
        'onMarkerProgress(transition, one, 1000, 3000, [suspense child])',
        'onMarkerProgress(transition, parent, 1000, 3000, [suspense two, suspense child])',
        'onMarkerComplete(transition, page one, 1000, 3000)',
        'onTransitionProgress(transition, 1000, 3000, [suspense two, suspense child])',
      ]);

      root.render(<App navigate={true} deleteOne={true} />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Suspend [Page Two]',
        'Loading Two...',
        // pre-warming
        'Suspend [Page Two]',
        // end pre-warming

        // "suspense one" has unsuspended so shouldn't be included
        // tracing marker "page one" has completed so shouldn't be included
        // all children of "suspense child" haven't yet been rendered so shouldn't be included
        'onMarkerProgress(transition, one, 1000, 4000, [])',
        'onMarkerProgress(transition, parent, 1000, 4000, [suspense two])',
        'onMarkerIncomplete(transition, one, 1000, 4000, [{endTime: 4000, name: suspense child, type: suspense}])',
        'onMarkerIncomplete(transition, parent, 1000, 4000, [{endTime: 4000, name: suspense child, type: suspense}])',
        'onTransitionIncomplete(transition, 1000, 4000, [{endTime: 4000, name: suspense child, type: suspense}])',
      ]);

      await resolveText('Page Two');
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Page Two',
        'onMarkerProgress(transition, two, 1000, 5000, [])',
        'onMarkerProgress(transition, parent, 1000, 5000, [])',
        'onMarkerComplete(transition, two, 1000, 5000)',
        'onTransitionProgress(transition, 1000, 5000, [])',
      ]);
    });
  });

  // @gate enableTransitionTracing
  it('Suspense boundary not added by the transition is deleted', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
      onMarkerProgress: (
        transitioName,
        markerName,
        startTime,
        currentTime,
        pending,
      ) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onMarkerProgress(${transitioName}, ${markerName}, ${startTime}, ${currentTime}, [${suspenseNames}])`,
        );
      },
      onMarkerIncomplete: (
        transitionName,
        markerName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onMarkerIncomplete(${transitionName}, ${markerName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onTransitionIncomplete: (
        transitionName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onTransitionIncomplete(${transitionName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onMarkerComplete: (transitioName, markerName, startTime, endTime) => {
        Scheduler.log(
          `onMarkerComplete(${transitioName}, ${markerName}, ${startTime}, ${endTime})`,
        );
      },
    };

    function App({show}) {
      return (
        <React.unstable_TracingMarker name="parent">
          {show ? (
            <Suspense name="appended child">
              <AsyncText text="Appended child" />
            </Suspense>
          ) : null}
          <Suspense name="child">
            <AsyncText text="Child" />
          </Suspense>
        </React.unstable_TracingMarker>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      startTransition(() => root.render(<App show={false} />), {
        name: 'transition',
      });
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Suspend [Child]',
        // pre-warming
        'Suspend [Child]',
        // end pre-warming
        'onTransitionStart(transition, 0)',
        'onMarkerProgress(transition, parent, 0, 1000, [child])',
        'onTransitionProgress(transition, 0, 1000, [child])',
      ]);

      root.render(<App show={true} />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      // This appended child isn't part of the transition so we
      // don't call any callback
      await waitForAll([
        'Suspend [Appended child]',
        'Suspend [Child]',
        // pre-warming
        'Suspend [Appended child]',
        'Suspend [Child]',
      ]);

      // This deleted child isn't part of the transition so we
      // don't call any callbacks
      root.render(<App show={false} />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'Suspend [Child]',
        // pre-warming
        'Suspend [Child]',
      ]);

      await resolveText('Child');
      ReactNoop.expire(1000);
      await advanceTimers(1000);

      await waitForAll([
        'Child',
        'onMarkerProgress(transition, parent, 0, 4000, [])',
        'onMarkerComplete(transition, parent, 0, 4000)',
        'onTransitionProgress(transition, 0, 4000, [])',
        'onTransitionComplete(transition, 0, 4000)',
      ]);
    });
  });

  // @gate enableTransitionTracing
  it('marker incomplete gets called properly if child suspense marker is not part of it', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
      onMarkerProgress: (
        transitioName,
        markerName,
        startTime,
        currentTime,
        pending,
      ) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onMarkerProgress(${transitioName}, ${markerName}, ${startTime}, ${currentTime}, [${suspenseNames}])`,
        );
      },
      onMarkerIncomplete: (
        transitionName,
        markerName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onMarkerIncomplete(${transitionName}, ${markerName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onTransitionIncomplete: (
        transitionName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onTransitionIncomplete(${transitionName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onMarkerComplete: (transitioName, markerName, startTime, endTime) => {
        Scheduler.log(
          `onMarkerComplete(${transitioName}, ${markerName}, ${startTime}, ${endTime})`,
        );
      },
    };

    function App({show, showSuspense}) {
      return (
        <React.unstable_TracingMarker name="parent">
          {show ? (
            <React.unstable_TracingMarker name="appended child">
              {showSuspense ? (
                <Suspense name="appended child">
                  <AsyncText text="Appended child" />
                </Suspense>
              ) : null}
            </React.unstable_TracingMarker>
          ) : null}
          <Suspense name="child">
            <AsyncText text="Child" />
          </Suspense>
        </React.unstable_TracingMarker>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });

    await act(async () => {
      startTransition(
        () => root.render(<App show={false} showSuspense={false} />),
        {
          name: 'transition one',
        },
      );

      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });

    assertLog([
      'Suspend [Child]',
      // pre-warming
      'Suspend [Child]',
      // end pre-warming
      'onTransitionStart(transition one, 0)',
      'onMarkerProgress(transition one, parent, 0, 1000, [child])',
      'onTransitionProgress(transition one, 0, 1000, [child])',
    ]);

    await act(async () => {
      startTransition(
        () => root.render(<App show={true} showSuspense={true} />),
        {
          name: 'transition two',
        },
      );

      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });

    assertLog([
      'Suspend [Appended child]',
      'Suspend [Child]',
      // pre-warming
      'Suspend [Appended child]',
      'Suspend [Child]',
      // end pre-warming
      'onTransitionStart(transition two, 1000)',
      'onMarkerProgress(transition two, appended child, 1000, 2000, [appended child])',
      'onTransitionProgress(transition two, 1000, 2000, [appended child])',
    ]);

    await act(async () => {
      root.render(<App show={true} showSuspense={false} />);
      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });

    assertLog([
      'Suspend [Child]',
      // pre-warming
      'Suspend [Child]',
      // end pre-warming
      'onMarkerProgress(transition two, appended child, 1000, 3000, [])',
      'onMarkerIncomplete(transition two, appended child, 1000, 3000, [{endTime: 3000, name: appended child, type: suspense}])',
      'onTransitionIncomplete(transition two, 1000, 3000, [{endTime: 3000, name: appended child, type: suspense}])',
    ]);

    await act(async () => {
      resolveText('Child');
      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });

    assertLog([
      'Child',
      'onMarkerProgress(transition one, parent, 0, 4000, [])',
      'onMarkerComplete(transition one, parent, 0, 4000)',
      'onTransitionProgress(transition one, 0, 4000, [])',
      'onTransitionComplete(transition one, 0, 4000)',
    ]);
  });

  // @gate enableTransitionTracing
  it('warns when marker name changes', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
      onMarkerIncomplete: (
        transitionName,
        markerName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onMarkerIncomplete(${transitionName}, ${markerName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onTransitionIncomplete: (
        transitionName,
        startTime,
        currentTime,
        deletions,
      ) => {
        Scheduler.log(
          `onTransitionIncomplete(${transitionName}, ${startTime}, ${currentTime}, [${stringifyDeletions(
            deletions,
          )}])`,
        );
      },
      onMarkerComplete: (transitioName, markerName, startTime, endTime) => {
        Scheduler.log(
          `onMarkerComplete(${transitioName}, ${markerName}, ${startTime}, ${endTime})`,
        );
      },
    };
    function App({markerName, markerKey}) {
      return (
        <React.unstable_TracingMarker name={markerName} key={markerKey}>
          <Text text={markerName} />
        </React.unstable_TracingMarker>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(async () => {
      startTransition(
        () => root.render(<App markerName="one" markerKey="key" />),
        {
          name: 'transition one',
        },
      );
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      await waitForAll([
        'one',
        'onTransitionStart(transition one, 0)',
        'onMarkerComplete(transition one, one, 0, 1000)',
        'onTransitionComplete(transition one, 0, 1000)',
      ]);
      startTransition(
        () => root.render(<App markerName="two" markerKey="key" />),
        {
          name: 'transition two',
        },
      );
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      // onMarkerComplete shouldn't be called for transitions with
      // new keys
      await waitForAll([
        'two',
        'onTransitionStart(transition two, 1000)',
        'onTransitionComplete(transition two, 1000, 2000)',
      ]);
      assertConsoleErrorDev([
        'Changing the name of a tracing marker after mount is not supported. ' +
          'To remount the tracing marker, pass it a new key.\n' +
          '    in App (at **)',
      ]);
      startTransition(
        () => root.render(<App markerName="three" markerKey="new key" />),
        {
          name: 'transition three',
        },
      );
      ReactNoop.expire(1000);
      await advanceTimers(1000);
      // This should not warn and onMarkerComplete should be called
      await waitForAll([
        'three',
        'onTransitionStart(transition three, 2000)',
        'onMarkerComplete(transition three, three, 2000, 3000)',
        'onTransitionComplete(transition three, 2000, 3000)',
      ]);
    });
  });

  // @gate enableTransitionTracing
  it('offscreen trees should not stop transition from completing', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
      onMarkerComplete: (transitioName, markerName, startTime, endTime) => {
        Scheduler.log(
          `onMarkerComplete(${transitioName}, ${markerName}, ${startTime}, ${endTime})`,
        );
      },
    };

    function App() {
      return (
        <React.unstable_TracingMarker name="marker">
          <Suspense fallback={<Text text="Loading..." />}>
            <AsyncText text="Text" />
          </Suspense>
          <Activity mode="hidden">
            <Suspense fallback={<Text text="Hidden Loading..." />}>
              <AsyncText text="Hidden Text" />
            </Suspense>
          </Activity>
        </React.unstable_TracingMarker>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });
    await act(() => {
      startTransition(() => root.render(<App />), {name: 'transition'});
      ReactNoop.expire(1000);
      advanceTimers(1000);
    });
    assertLog([
      'Suspend [Text]',
      'Loading...',
      // pre-warming
      'Suspend [Text]',
      'onTransitionStart(transition, 0)',
      'Suspend [Hidden Text]',
      'Hidden Loading...',
    ]);

    await act(() => {
      resolveText('Text');
      ReactNoop.expire(1000);
      advanceTimers(1000);
    });
    assertLog([
      'Text',
      'onMarkerComplete(transition, marker, 0, 2000)',
      'onTransitionComplete(transition, 0, 2000)',
    ]);

    await act(() => {
      resolveText('Hidden Text');
      ReactNoop.expire(1000);
      advanceTimers(1000);
    });
    assertLog(['Hidden Text']);
  });

  // @gate enableTransitionTracing
  it('discrete events', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
    };

    function App() {
      return (
        <Suspense fallback={<Text text="Loading..." />} name="suspense page">
          <AsyncText text="Page Two" />
        </Suspense>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });

    await act(async () => {
      ReactNoop.discreteUpdates(() =>
        startTransition(() => root.render(<App />), {name: 'page transition'}),
      );
      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });

    assertLog([
      'Suspend [Page Two]',
      'Loading...',
      // pre-warming
      'Suspend [Page Two]',
      // end pre-warming
      'onTransitionStart(page transition, 0)',
      'onTransitionProgress(page transition, 0, 1000, [suspense page])',
    ]);
    await act(async () => {
      ReactNoop.discreteUpdates(() => resolveText('Page Two'));
      ReactNoop.expire(1000);
      await advanceTimers(1000);
    });

    assertLog([
      'Page Two',
      'onTransitionProgress(page transition, 0, 2000, [])',
      'onTransitionComplete(page transition, 0, 2000)',
    ]);
  });

  // @gate enableTransitionTracing
  it('multiple commits happen before a paint', async () => {
    const transitionCallbacks = {
      onTransitionStart: (name, startTime) => {
        Scheduler.log(`onTransitionStart(${name}, ${startTime})`);
      },
      onTransitionProgress: (name, startTime, endTime, pending) => {
        const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
        Scheduler.log(
          `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}])`,
        );
      },
      onTransitionComplete: (name, startTime, endTime) => {
        Scheduler.log(
          `onTransitionComplete(${name}, ${startTime}, ${endTime})`,
        );
      },
    };

    function App() {
      const [, setRerender] = useState(false);
      React.useLayoutEffect(() => {
        resolveText('Text');
        setRerender(true);
      });
      return (
        <>
          <Suspense name="one" fallback={<Text text="Loading..." />}>
            <AsyncText text="Text" />
          </Suspense>
          <Suspense name="two" fallback={<Text text="Loading Two..." />}>
            <AsyncText text="Text Two" />
          </Suspense>
        </>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: transitionCallbacks,
    });

    await act(() => {
      startTransition(() => root.render(<App />), {name: 'transition'});
      ReactNoop.expire(1000);
      advanceTimers(1000);
    });

    assertLog([
      'Suspend [Text]',
      'Loading...',
      'Suspend [Text Two]',
      'Loading Two...',
      'Text',
      'Suspend [Text Two]',
      'Loading Two...',
      // pre-warming
      'Suspend [Text Two]',
      // end pre-warming
      'onTransitionStart(transition, 0)',
      'onTransitionProgress(transition, 0, 1000, [two])',
      // pre-warming
      'Suspend [Text Two]',
    ]);

    await act(() => {
      resolveText('Text Two');
      ReactNoop.expire(1000);
      advanceTimers(1000);
    });
    assertLog([
      'Text Two',
      'onTransitionProgress(transition, 0, 2000, [])',
      'onTransitionComplete(transition, 0, 2000)',
    ]);
  });

  // @gate enableTransitionTracing
  it('transition callbacks work for multiple roots', async () => {
    const getTransitionCallbacks = transitionName => {
      return {
        onTransitionStart: (name, startTime) => {
          Scheduler.log(
            `onTransitionStart(${name}, ${startTime}) /${transitionName}/`,
          );
        },
        onTransitionProgress: (name, startTime, endTime, pending) => {
          const suspenseNames = pending.map(p => p.name || '<null>').join(', ');
          Scheduler.log(
            `onTransitionProgress(${name}, ${startTime}, ${endTime}, [${suspenseNames}]) /${transitionName}/`,
          );
        },
        onTransitionComplete: (name, startTime, endTime) => {
          Scheduler.log(
            `onTransitionComplete(${name}, ${startTime}, ${endTime}) /${transitionName}/`,
          );
        },
      };
    };

    function App({name}) {
      return (
        <>
          <Suspense name={name} fallback={<Text text={`Loading ${name}...`} />}>
            <AsyncText text={`Text ${name}`} />
          </Suspense>
        </>
      );
    }

    const rootOne = ReactNoop.createRoot({
      unstable_transitionCallbacks: getTransitionCallbacks('root one'),
    });

    const rootTwo = ReactNoop.createRoot({
      unstable_transitionCallbacks: getTransitionCallbacks('root two'),
    });

    await act(() => {
      startTransition(() => rootOne.render(<App name="one" />), {
        name: 'transition one',
      });
      startTransition(() => rootTwo.render(<App name="two" />), {
        name: 'transition two',
      });
      ReactNoop.expire(1000);
      advanceTimers(1000);
    });

    assertLog([
      'Suspend [Text one]',
      'Loading one...',
      'Suspend [Text two]',
      'Loading two...',
      // pre-warming
      'Suspend [Text one]',
      'Suspend [Text two]',
      // end pre-warming
      'onTransitionStart(transition one, 0) /root one/',
      'onTransitionProgress(transition one, 0, 1000, [one]) /root one/',
      'onTransitionStart(transition two, 0) /root two/',
      'onTransitionProgress(transition two, 0, 1000, [two]) /root two/',
    ]);

    await act(() => {
      resolveText('Text one');
      ReactNoop.expire(1000);
      advanceTimers(1000);
    });

    assertLog([
      'Text one',
      'onTransitionProgress(transition one, 0, 2000, []) /root one/',
      'onTransitionComplete(transition one, 0, 2000) /root one/',
    ]);

    await act(() => {
      resolveText('Text two');
      ReactNoop.expire(1000);
      advanceTimers(1000);
    });

    assertLog([
      'Text two',
      'onTransitionProgress(transition two, 0, 3000, []) /root two/',
      'onTransitionComplete(transition two, 0, 3000) /root two/',
    ]);
  });

  // @gate enableTransitionTracing
  it('reports each of two sibling markers with the same name', async () => {
    function App() {
      return (
        <>
          <React.unstable_TracingMarker name="marker">
            <Suspense name="one" fallback="Loading one...">
              <AsyncText text="One" />
            </Suspense>
          </React.unstable_TracingMarker>
          <React.unstable_TracingMarker name="marker">
            <Suspense name="two" fallback="Loading two...">
              <AsyncText text="Two" />
            </Suspense>
          </React.unstable_TracingMarker>
        </>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: createLoggingCallbacks(),
    });
    await act(() => {
      startTransition(() => root.render(<App />), {name: 'transition'});
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionStart(transition, 0)',
      'onMarkerProgress(transition, marker, 0, 1000, [one])',
      'onMarkerProgress(transition, marker, 0, 1000, [two])',
      'onTransitionProgress(transition, 0, 1000, [one, two])',
    ]);

    await act(() => {
      resolveText('One');
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onMarkerProgress(transition, marker, 0, 2000, [])',
      'onMarkerComplete(transition, marker, 0, 2000)',
      'onTransitionProgress(transition, 0, 2000, [two])',
    ]);

    await act(() => {
      resolveText('Two');
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onMarkerProgress(transition, marker, 0, 3000, [])',
      'onMarkerComplete(transition, marker, 0, 3000)',
      'onTransitionProgress(transition, 0, 3000, [])',
      'onTransitionComplete(transition, 0, 3000)',
    ]);
  });

  // @gate enableTransitionTracing
  it('does not duplicate marker reports in StrictMode', async () => {
    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: createLoggingCallbacks(),
    });
    await act(() => {
      startTransition(
        () =>
          root.render(
            <React.StrictMode>
              <React.unstable_TracingMarker name="outer">
                <React.unstable_TracingMarker name="inner">
                  <Suspense name="page" fallback="Loading...">
                    <AsyncText text="Page" />
                  </Suspense>
                </React.unstable_TracingMarker>
              </React.unstable_TracingMarker>
            </React.StrictMode>,
          ),
        {name: 'transition'},
      );
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionStart(transition, 0)',
      'onMarkerProgress(transition, inner, 0, 1000, [page])',
      'onMarkerProgress(transition, outer, 0, 1000, [page])',
      'onTransitionProgress(transition, 0, 1000, [page])',
    ]);

    await act(() => {
      resolveText('Page');
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onMarkerProgress(transition, inner, 0, 2000, [])',
      'onMarkerProgress(transition, outer, 0, 2000, [])',
      'onMarkerComplete(transition, inner, 0, 2000)',
      'onMarkerComplete(transition, outer, 0, 2000)',
      'onTransitionProgress(transition, 0, 2000, [])',
      'onTransitionComplete(transition, 0, 2000)',
    ]);
  });

  // @gate enableTransitionTracing
  it('reports each deletion of a transition in the commit that made it', async () => {
    function App({showOne, showTwo}) {
      return (
        <>
          {showOne && (
            <Suspense name="one" fallback="Loading one...">
              <AsyncText text="One" />
            </Suspense>
          )}
          {showTwo && (
            <Suspense name="two" fallback="Loading two...">
              <AsyncText text="Two" />
            </Suspense>
          )}
        </>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: createLoggingCallbacks(),
    });
    await act(() => {
      startTransition(
        () => root.render(<App showOne={true} showTwo={true} />),
        {name: 'transition'},
      );
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionStart(transition, 0)',
      'onTransitionProgress(transition, 0, 1000, [one, two])',
    ]);

    await act(() => {
      root.render(<App showOne={false} showTwo={true} />);
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionIncomplete(transition, 0, 2000, [{endTime: 2000, name: one, type: suspense}])',
    ]);

    await act(() => {
      root.render(<App showOne={false} showTwo={false} />);
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionIncomplete(transition, 0, 3000, [{endTime: 3000, name: two, type: suspense}])',
    ]);
  });

  // @gate enableTransitionTracing
  it('completes a transition when its boundary resolves while hidden', async () => {
    function App({mode}) {
      return (
        <Activity mode={mode}>
          <Suspense name="page" fallback="Loading...">
            <AsyncText text="Page" />
          </Suspense>
        </Activity>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: createLoggingCallbacks(),
    });
    await act(() => {
      startTransition(() => root.render(<App mode="visible" />), {
        name: 'transition',
      });
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionStart(transition, 0)',
      'onTransitionProgress(transition, 0, 1000, [page])',
    ]);

    await act(() => {
      root.render(<App mode="hidden" />);
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([]);

    await act(() => {
      resolveText('Page');
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionProgress(transition, 0, 3000, [])',
      'onTransitionComplete(transition, 0, 3000)',
    ]);
  });

  // @gate enableTransitionTracing
  it('starts a new batch on a lane whose earlier batch is incomplete', async () => {
    function Page({show}) {
      return show ? (
        <Suspense name="page" fallback="Loading...">
          <AsyncText text="Page" />
        </Suspense>
      ) : (
        <Text text="Home" />
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: createLoggingCallbacks(),
    });
    // Suspends outside of any boundary, so this root keeps the lane pending.
    const pendingRoot = ReactNoop.createRoot();
    const otherRoot = ReactNoop.createRoot();
    await act(() => {
      startTransition(
        () => {
          root.render(<Page show={true} />);
          pendingRoot.render(<AsyncText text="Never" />);
        },
        {name: 'one'},
      );
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionStart(one, 0)',
      'onTransitionProgress(one, 0, 1000, [page])',
    ]);

    await act(() => {
      root.render(<Page show={false} />);
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionIncomplete(one, 0, 2000, [{endTime: 2000, name: page, type: suspense}])',
    ]);

    // Cycle through the other nine transition lanes, so the next transition
    // gets the lane that's still pending.
    for (let i = 0; i < 9; i++) {
      await act(() => {
        startTransition(() => otherRoot.render(i));
      });
    }
    Scheduler.unstable_clearLog();

    await act(() => {
      startTransition(() => root.render(<Text text="Two" />), {name: 'two'});
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionStart(two, 2000)',
      'onTransitionComplete(two, 2000, 3000)',
    ]);
  });

  // @gate enableTransitionTracing
  it('keeps reporting remaining boundaries of a replaced incomplete batch', async () => {
    function App({showFirst, label}) {
      return (
        <>
          {showFirst && (
            <Suspense name="first" fallback="Loading first...">
              <AsyncText text="First" />
            </Suspense>
          )}
          <Suspense name="second" fallback="Loading second...">
            <AsyncText text="Second" />
          </Suspense>
          {label !== null && <Text text={label} />}
        </>
      );
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: createLoggingCallbacks(),
    });
    const pendingRoot = ReactNoop.createRoot();
    const otherRoot = ReactNoop.createRoot();
    await act(() => {
      startTransition(
        () => {
          root.render(<App showFirst={true} label={null} />);
          pendingRoot.render(<AsyncText text="Never" />);
        },
        {name: 'one'},
      );
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionStart(one, 0)',
      'onTransitionProgress(one, 0, 1000, [first, second])',
    ]);

    await act(() => {
      root.render(<App showFirst={false} label={null} />);
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionIncomplete(one, 0, 2000, [{endTime: 2000, name: first, type: suspense}])',
    ]);

    // Cycle through the other nine transition lanes so `two` reuses the lane
    // still held by `pendingRoot`.
    for (let i = 0; i < 9; i++) {
      await act(() => {
        startTransition(() => otherRoot.render(i));
      });
    }
    Scheduler.unstable_clearLog();

    await act(() => {
      startTransition(
        () => root.render(<App showFirst={false} label="Two" />),
        {
          name: 'two',
        },
      );
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionStart(two, 2000)',
      'onTransitionComplete(two, 2000, 3000)',
    ]);

    await act(() => {
      resolveText('Second');
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionProgress(one, 0, 4000, [])',
    ]);
  });

  // @gate enableTransitionTracing
  it('reports sync work from passive effects after its own paint', async () => {
    let hidePage;
    function App() {
      const [show, setShow] = useState(true);
      hidePage = () => setShow(false);
      return (
        <>
          {show && (
            <Suspense name="page" fallback="Loading...">
              <AsyncText text="Page" />
            </Suspense>
          )}
          <HideOnMount />
        </>
      );
    }
    function HideOnMount() {
      React.useEffect(() => {
        ReactNoop.expire(1000);
        ReactNoop.discreteUpdates(() => hidePage());
      }, []);
      return null;
    }

    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: createLoggingCallbacks(),
    });
    await act(() => {
      startTransition(() => root.render(<App />), {name: 'transition'});
      ReactNoop.expire(1000);
    });
    expect(takeCallbackLog()).toEqual([
      'onTransitionStart(transition, 0)',
      'onTransitionProgress(transition, 0, 1000, [page])',
      'onTransitionIncomplete(transition, 0, 2000, [{endTime: 2000, name: page, type: suspense}])',
    ]);
  });

  // @gate enableTransitionTracing
  it('freezes pending and deletion snapshots in DEV', async () => {
    let markerPending;
    let transitionPending;
    let markerDeletions;
    let transitionDeletions;
    const root = ReactNoop.createRoot({
      unstable_transitionCallbacks: {
        onMarkerProgress(name, marker, start, time, pending) {
          markerPending = pending;
        },
        onTransitionProgress(name, start, time, pending) {
          transitionPending = pending;
        },
        onMarkerIncomplete(name, marker, start, time, deletions) {
          markerDeletions = deletions;
        },
        onTransitionIncomplete(name, start, time, deletions) {
          transitionDeletions = deletions;
        },
      },
    });
    await act(() => {
      startTransition(
        () =>
          root.render(
            <React.unstable_TracingMarker name="marker">
              <Suspense name="page" fallback="Loading...">
                <AsyncText text="Page" />
              </Suspense>
            </React.unstable_TracingMarker>,
          ),
        {name: 'open'},
      );
      ReactNoop.expire(1000);
    });
    Scheduler.unstable_clearLog();
    expect(root.getChildrenAsJSX()).toBe('Loading...');
    expect(markerPending).toEqual([{name: 'page'}]);
    expect(transitionPending).toEqual(markerPending);
    expect(Object.isFrozen(markerPending)).toBe(__DEV__);
    expect(Object.isFrozen(markerPending[0])).toBe(__DEV__);
    expect(Object.isFrozen(transitionPending)).toBe(__DEV__);
    expect(Object.isFrozen(transitionPending[0])).toBe(__DEV__);

    await act(() => {
      root.render(<React.unstable_TracingMarker name="marker" />);
      ReactNoop.expire(1000);
    });
    expect(root.getChildrenAsJSX()).toBe(null);
    expect(markerDeletions).toEqual([
      {type: 'suspense', name: 'page', endTime: 2000},
    ]);
    expect(transitionDeletions).toEqual(markerDeletions);
    expect(Object.isFrozen(markerDeletions)).toBe(__DEV__);
    expect(Object.isFrozen(markerDeletions[0])).toBe(__DEV__);
    expect(Object.isFrozen(transitionDeletions)).toBe(__DEV__);
    expect(Object.isFrozen(transitionDeletions[0])).toBe(__DEV__);
  });
});
