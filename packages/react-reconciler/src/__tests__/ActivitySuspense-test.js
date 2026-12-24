let React;
let ReactNoop;
let Scheduler;
let act;
let LegacyHidden;
let Activity;
let Suspense;
let useState;
let useEffect;
let startTransition;
let textCache;
let waitFor;
let waitForPaint;
let waitForMicrotasks;
let assertLog;
let use;

describe('Activity Suspense', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    LegacyHidden = React.unstable_LegacyHidden;
    Activity = React.Activity;
    Suspense = React.Suspense;
    useState = React.useState;
    useEffect = React.useEffect;
    startTransition = React.startTransition;
    use = React.use;

    const InternalTestUtils = require('internal-test-utils');
    waitFor = InternalTestUtils.waitFor;
    waitForPaint = InternalTestUtils.waitForPaint;
    waitForMicrotasks = InternalTestUtils.waitForMicrotasks;
    assertLog = InternalTestUtils.assertLog;

    textCache = new Map();
  });

  function resolveText(text) {
    const record = textCache.get(text);
    if (record === undefined) {
      const promise = Promise.resolve(text);
      promise.status = 'fulfilled';
      promise.value = text;
      const newRecord = {
        promise,
      };
      textCache.set(text, newRecord);
    } else if (record.promise.status === 'pending') {
      const resolve = record.resolve;
      record.promise.status = 'fulfilled';
      record.promise.value = text;
      resolve(text);
    }
  }

  function readText(text) {
    let record = textCache.get(text);
    if (record === undefined) {
      let resolve;
      const promise = new Promise(_resolve => {
        resolve = _resolve;
      });
      promise.status = 'pending';
      record = {
        promise,
        resolve,
      };
      textCache.set(text, record);
    }
    if (record.promise.status === 'pending') {
      Scheduler.log(`Suspend! [${text}]`);
    }
    return use(record.promise);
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

  it('basic example of suspending inside hidden tree', async () => {
    const root = ReactNoop.createRoot();

    function App() {
      return (
        <Suspense fallback={<Text text="Loading..." />}>
          <span>
            <Text text="Visible" />
          </span>
          <Activity mode="hidden">
            <span>
              <AsyncText text="Hidden" />
            </span>
          </Activity>
        </Suspense>
      );
    }

    // The hidden tree hasn't finished loading, but we should still be able to
    // show the surrounding contents. The outer Suspense boundary
    // isn't affected.
    await act(() => {
      root.render(<App />);
    });
    assertLog(['Visible', 'Suspend! [Hidden]']);
    expect(root).toMatchRenderedOutput(<span>Visible</span>);

    // When the data resolves, we should be able to finish prerendering
    // the hidden tree.
    await act(async () => {
      await resolveText('Hidden');
    });
    assertLog(['Hidden']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Visible</span>
        <span hidden={true}>Hidden</span>
      </>,
    );
  });

  // @gate enableLegacyHidden
  test('LegacyHidden does not handle suspense', async () => {
    const root = ReactNoop.createRoot();

    function App() {
      return (
        <Suspense fallback={<Text text="Loading..." />}>
          <span>
            <Text text="Visible" />
          </span>
          <LegacyHidden mode="hidden">
            <span>
              <AsyncText text="Hidden" />
            </span>
          </LegacyHidden>
        </Suspense>
      );
    }

    // Unlike Activity, LegacyHidden never captures if something suspends
    await act(() => {
      root.render(<App />);
    });
    assertLog(['Visible', 'Suspend! [Hidden]', 'Loading...']);
    // Nearest Suspense boundary switches to a fallback even though the
    // suspended content is hidden.
    expect(root).toMatchRenderedOutput(
      <>
        <span hidden={true}>Visible</span>
        Loading...
      </>,
    );
  });

  // @gate __DEV__
  test('Regression: Suspending on hide should not infinite loop.', async () => {
    // This regression only repros in public act.
    global.IS_REACT_ACT_ENVIRONMENT = true;
    const root = ReactNoop.createRoot();

    let setMode;
    function Container({text}) {
      const [mode, _setMode] = React.useState('visible');
      setMode = _setMode;
      useEffect(() => {
        return () => {
          Scheduler.log(`Clear [${text}]`);
          textCache.delete(text);
        };
      });
      return (
        //$FlowFixMe
        <Suspense fallback="Loading">
          <Activity mode={mode}>
            <AsyncText text={text} />
          </Activity>
        </Suspense>
      );
    }

    await React.act(() => {
      root.render(<Container text="hello" />);
    });
    assertLog([
      'Suspend! [hello]',
      // pre-warming
      'Suspend! [hello]',
    ]);
    expect(root).toMatchRenderedOutput('Loading');

    await React.act(async () => {
      await resolveText('hello');
    });
    assertLog(['hello']);
    expect(root).toMatchRenderedOutput('hello');

    await React.act(() => {
      setMode('hidden');
    });
    assertLog(['Clear [hello]', 'Suspend! [hello]']);
    expect(root).toMatchRenderedOutput('');
  });

  test("suspending inside currently hidden tree that's switching to visible", async () => {
    const root = ReactNoop.createRoot();

    function Details({open, children}) {
      return (
        <Suspense fallback={<Text text="Loading..." />}>
          <span>
            <Text text={open ? 'Open' : 'Closed'} />
          </span>
          <Activity mode={open ? 'visible' : 'hidden'}>
            <span>{children}</span>
          </Activity>
        </Suspense>
      );
    }

    // The hidden tree hasn't finished loading, but we should still be able to
    // show the surrounding contents. It doesn't matter that there's no
    // Suspense boundary because the unfinished content isn't visible.
    await act(() => {
      root.render(
        <Details open={false}>
          <AsyncText text="Async" />
        </Details>,
      );
    });
    assertLog(['Closed', 'Suspend! [Async]']);
    expect(root).toMatchRenderedOutput(<span>Closed</span>);

    // But when we switch the boundary from hidden to visible, it should
    // now bubble to the nearest Suspense boundary.
    await act(() => {
      startTransition(() => {
        root.render(
          <Details open={true}>
            <AsyncText text="Async" />
          </Details>,
        );
      });
    });
    assertLog([
      'Open',
      'Suspend! [Async]',
      // pre-warming
      'Loading...',
    ]);
    // It should suspend with delay to prevent the already-visible Suspense
    // boundary from switching to a fallback
    expect(root).toMatchRenderedOutput(<span>Closed</span>);

    // Resolve the data and finish rendering
    await act(async () => {
      await resolveText('Async');
    });
    assertLog(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['Async']
        : [
            // pre-warming
            'Open',
            // end pre-warming
            'Async',
          ],
    );
    expect(root).toMatchRenderedOutput(
      <>
        <span>Open</span>
        <span>Async</span>
      </>,
    );
  });

  test("suspending inside currently visible tree that's switching to hidden", async () => {
    const root = ReactNoop.createRoot();

    function Details({open, children}) {
      return (
        <Suspense fallback={<Text text="Loading..." />}>
          <span>
            <Text text={open ? 'Open' : 'Closed'} />
          </span>
          <Activity mode={open ? 'visible' : 'hidden'}>
            <span>{children}</span>
          </Activity>
        </Suspense>
      );
    }

    // Initial mount. Nothing suspends
    await act(() => {
      root.render(
        <Details open={true}>
          <Text text="(empty)" />
        </Details>,
      );
    });
    assertLog(['Open', '(empty)']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Open</span>
        <span>(empty)</span>
      </>,
    );

    // Update that suspends inside the currently visible tree
    await act(() => {
      startTransition(() => {
        root.render(
          <Details open={true}>
            <AsyncText text="Async" />
          </Details>,
        );
      });
    });
    assertLog([
      'Open',
      'Suspend! [Async]',
      // pre-warming
      'Loading...',
    ]);
    // It should suspend with delay to prevent the already-visible Suspense
    // boundary from switching to a fallback
    expect(root).toMatchRenderedOutput(
      <>
        <span>Open</span>
        <span>(empty)</span>
      </>,
    );

    // Update that hides the suspended tree
    await act(() => {
      startTransition(() => {
        root.render(
          <Details open={false}>
            <AsyncText text="Async" />
          </Details>,
        );
      });
    });
    // Now the visible part of the tree can commit without being blocked
    // by the suspended content, which is hidden.
    assertLog(['Closed', 'Suspend! [Async]']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Closed</span>
        <span hidden={true}>(empty)</span>
      </>,
    );

    // Resolve the data and finish rendering
    await act(async () => {
      await resolveText('Async');
    });
    assertLog(['Async']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Closed</span>
        <span hidden={true}>Async</span>
      </>,
    );
  });

  test('update that suspends inside hidden tree', async () => {
    let setText;
    function Child() {
      const [text, _setText] = useState('A');
      setText = _setText;
      return <AsyncText text={text} />;
    }

    function App({show}) {
      return (
        <Activity mode={show ? 'visible' : 'hidden'}>
          <span>
            <Child />
          </span>
        </Activity>
      );
    }

    const root = ReactNoop.createRoot();
    resolveText('A');
    await act(() => {
      root.render(<App show={false} />);
    });
    assertLog(['A']);

    await act(() => {
      startTransition(() => {
        setText('B');
      });
    });
  });

  test('updates at multiple priorities that suspend inside hidden tree', async () => {
    let setText;
    let setStep;
    function Child() {
      const [text, _setText] = useState('A');
      setText = _setText;

      const [step, _setStep] = useState(0);
      setStep = _setStep;

      return <AsyncText text={text + step} />;
    }

    function App({show}) {
      return (
        <Activity mode={show ? 'visible' : 'hidden'}>
          <span>
            <Child />
          </span>
        </Activity>
      );
    }

    const root = ReactNoop.createRoot();
    resolveText('A0');
    await act(() => {
      root.render(<App show={false} />);
    });
    assertLog(['A0']);
    expect(root).toMatchRenderedOutput(<span hidden={true}>A0</span>);

    await act(() => {
      React.startTransition(() => {
        setStep(1);
      });
      ReactNoop.flushSync(() => {
        setText('B');
      });
    });
    assertLog([
      // The hidden tree is attempted once both lanes have been deferred, so it
      // includes both updates.
      'Suspend! [B1]',
    ]);
    expect(root).toMatchRenderedOutput(<span hidden={true}>A0</span>);

    // Resolve the data and finish rendering
    await act(() => {
      resolveText('B1');
    });
    assertLog(['B1']);
    expect(root).toMatchRenderedOutput(<span hidden={true}>B1</span>);
  });

  test('deleting a hidden tree that suspended does not throw when the data resolves', async () => {
    function App({showHidden}) {
      return (
        <>
          <span>
            <Text text="Visible" />
          </span>
          {showHidden ? (
            <Activity mode="hidden">
              <AsyncText text="Hidden" />
            </Activity>
          ) : null}
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App showHidden={true} />);
    });
    assertLog(['Visible', 'Suspend! [Hidden]']);
    expect(root).toMatchRenderedOutput(<span>Visible</span>);

    // Delete the hidden tree while it's still suspended.
    await act(() => {
      root.render(<App showHidden={false} />);
    });
    assertLog(['Visible']);
    expect(root).toMatchRenderedOutput(<span>Visible</span>);

    // The retry listener attached to the deleted Offscreen boundary still
    // fires when the data resolves. It should not schedule any work.
    await act(async () => {
      resolveText('Hidden');
      await waitForMicrotasks();
      expect(Scheduler.unstable_hasPendingWork()).toBe(false);
    });
    assertLog([]);
    expect(root).toMatchRenderedOutput(<span>Visible</span>);
  });

  test('update in a suspended lane is not dropped when a prerender suspends', async () => {
    let setOuter;
    function Outer() {
      const [step, _setOuter] = useState(0);
      setOuter = _setOuter;
      return <AsyncText text={'Outer' + step} />;
    }

    let setText;
    let setStep;
    function Child() {
      const [text, _setText] = useState('A');
      setText = _setText;

      const [step, _setStep] = useState(0);
      setStep = _setStep;

      return <AsyncText text={text + step} />;
    }

    function App() {
      return (
        <>
          <Outer />
          <Activity mode="hidden">
            <span>
              <Child />
            </span>
          </Activity>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    resolveText('Outer0');
    resolveText('A0');
    await act(() => {
      root.render(<App />);
    });
    assertLog(['Outer0', 'A0']);

    await act(() => {
      ReactNoop.idleUpdates(() => {
        setOuter(1);
        setStep(1);
      });
      ReactNoop.flushSync(() => {
        setText('B');
      });
    });
    assertLog([
      // The idle update suspends outside the hidden tree, so its lane can't
      // finish yet.
      'Suspend! [Outer1]',
      // The hidden tree is prerendered without the idle update, and suspends.
      'Suspend! [B0]',
      'Suspend! [Outer1]',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        Outer0
        <span hidden={true}>A0</span>
      </>,
    );

    await act(() => {
      resolveText('Outer1');
    });
    assertLog([
      'Outer1',
      // There's still pending work in the idle lane inside the hidden tree, so
      // we should attempt that, too.
      'Suspend! [B1]',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        Outer1
        <span hidden={true}>A0</span>
      </>,
    );

    // Resolve the data and finish rendering
    await act(() => {
      resolveText('B1');
    });
    assertLog(['B1']);
    expect(root).toMatchRenderedOutput(
      <>
        Outer1
        <span hidden={true}>B1</span>
      </>,
    );
  });

  test('hidden tree is retried when a nested fallback suspends', async () => {
    let setText;
    function Child() {
      const [text, _setText] = useState('A');
      setText = _setText;
      return <AsyncText text={text} />;
    }

    function App() {
      return (
        <Activity mode="hidden">
          <Suspense fallback={<AsyncText text="Loading..." />}>
            <span>
              <Child />
            </span>
          </Suspense>
        </Activity>
      );
    }

    const root = ReactNoop.createRoot();
    resolveText('A');
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A']);
    expect(root).toMatchRenderedOutput(<span hidden={true}>A</span>);

    // The content suspends, and so does the fallback of the boundary around
    // it. The hidden tree is left as it was.
    await act(() => {
      setText('B');
    });
    assertLog(['Suspend! [B]', 'Suspend! [Loading...]']);
    expect(root).toMatchRenderedOutput(<span hidden={true}>A</span>);

    // The content's data arrives. The fallback that suspended is no longer
    // needed, so its data should not be what we wait for.
    await act(() => {
      resolveText('B');
    });
    assertLog(['B']);
    expect(root).toMatchRenderedOutput(<span hidden={true}>B</span>);
  });

  test('update to a hidden tree is not dropped when a boundary suspends as the tree is revealed', async () => {
    let setOuter;
    function Outer() {
      const [step, _setOuter] = useState(0);
      setOuter = _setOuter;
      return <AsyncText text={'Outer' + step} />;
    }

    let setStep;
    function Child() {
      const [step, _setStep] = useState(0);
      setStep = _setStep;
      if (step === 1) {
        return <AsyncText text="Async1" />;
      }
      return <Text text={'Step' + step} />;
    }

    function App({mode}) {
      return (
        <>
          <Outer />
          <Activity mode={mode}>
            <Suspense fallback={<Text text="Loading..." />}>
              <span>
                <Child />
              </span>
            </Suspense>
          </Activity>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    resolveText('Outer0');
    await act(() => {
      root.render(<App mode="visible" />);
    });
    assertLog(['Outer0', 'Step0']);

    await act(async () => {
      // Hide the tree at idle priority, so the idle lane becomes one of its
      // base lanes. Stop before the hidden tree is prerendered.
      ReactNoop.idleUpdates(() => {
        root.render(<App mode="hidden" />);
      });
      await waitForPaint(['Outer0']);
      expect(root).toMatchRenderedOutput(
        <>
          Outer0
          <span hidden={true}>Step0</span>
        </>,
      );

      // Schedule another idle update inside the hidden tree, with an update
      // outside of it that suspends. There is only one idle lane, so this is
      // the lane that the tree was hidden in. Then schedule an urgent update
      // on top, and reveal the tree urgently.
      ReactNoop.idleUpdates(() => {
        setStep(n => n + 1);
        setOuter(1);
      });
      ReactNoop.flushSync(() => {
        setStep(n => n + 1);
        root.render(<App mode="visible" />);
      });
      // The urgent update alone suspends.
      assertLog(['Outer0', 'Suspend! [Async1]', 'Loading...']);
    });
    assertLog([
      // The boundary is retried without the idle update.
      'Suspend! [Async1]',
      // The idle update can't finish yet. It includes the update to the
      // revealed tree.
      'Suspend! [Outer1]',
      'Step2',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        Outer0
        <span hidden={true}>Step0</span>
        Loading...
      </>,
    );

    // Finish the idle update. With it, there's nothing left for the boundary
    // to wait for.
    await act(() => {
      resolveText('Outer1');
    });
    assertLog(['Outer1', 'Step2']);
    expect(root).toMatchRenderedOutput(
      <>
        Outer1
        <span>Step2</span>
      </>,
    );
  });

  test('update to a hidden tree is not dropped when it was deferred again before the tree is revealed', async () => {
    let setOuter;
    function Outer() {
      const [step, _setOuter] = useState(0);
      setOuter = _setOuter;
      return <AsyncText text={'Outer' + step} />;
    }

    let setStep;
    function Child() {
      const [step, _setStep] = useState(0);
      setStep = _setStep;
      if (step === 1) {
        return <AsyncText text="Async1" />;
      }
      return <Text text={'Step' + step} />;
    }

    function App({mode}) {
      return (
        <>
          <Outer />
          <Suspense fallback={<Text text="Loading..." />}>
            <Activity mode={mode}>
              <span>
                <Child />
              </span>
            </Activity>
          </Suspense>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    resolveText('Outer0');
    await act(() => {
      root.render(<App mode="visible" />);
    });
    assertLog(['Outer0', 'Step0']);

    await act(async () => {
      // Hide the tree at idle priority, so the idle lane becomes one of its
      // base lanes. Stop before the hidden tree is prerendered.
      ReactNoop.idleUpdates(() => {
        root.render(<App mode="hidden" />);
      });
      await waitForPaint(['Outer0']);

      // Schedule an urgent update inside the hidden tree, and then an idle
      // update on top of it, with an idle update outside that suspends.
      ReactNoop.discreteUpdates(() => {
        setStep(1);
      });
      ReactNoop.idleUpdates(() => {
        setStep(2);
        setOuter(1);
      });
      // The urgent render defers the hidden tree again. Both lanes are now
      // base lanes of the hidden tree.
      ReactNoop.flushSync();
      assertLog([]);

      // Reveal the tree urgently. The urgent update alone suspends.
      ReactNoop.flushSync(() => {
        root.render(<App mode="visible" />);
      });
      assertLog(['Outer0', 'Suspend! [Async1]', 'Loading...']);
    });
    assertLog([
      // The boundary is retried without the idle update.
      'Suspend! [Async1]',
      // The idle update can't finish yet. It includes the update to the
      // revealed tree.
      'Suspend! [Outer1]',
      'Step2',
      'Suspend! [Async1]',
      'Suspend! [Outer1]',
      'Step2',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        Outer0
        <span hidden={true}>Step0</span>
        Loading...
      </>,
    );

    // Finish the idle update. With it, there's nothing left for the boundary
    // to wait for.
    await act(() => {
      resolveText('Outer1');
    });
    assertLog(['Outer1', 'Step2']);
    expect(root).toMatchRenderedOutput(
      <>
        Outer1
        <span>Step2</span>
      </>,
    );
  });

  test('update to a hidden tree is not dropped when a prerender suspends without it', async () => {
    let setOuter;
    function Outer() {
      const [step, _setOuter] = useState(0);
      setOuter = _setOuter;
      return <AsyncText text={'Outer' + step} />;
    }

    let setStep;
    function Child() {
      const [step, _setStep] = useState(0);
      setStep = _setStep;
      if (step === 1) {
        return <AsyncText text="Async1" />;
      }
      return <Text text={'Step' + step} />;
    }

    function App({mode}) {
      return (
        <>
          <Outer />
          <Activity mode={mode}>
            <span>
              <Child />
            </span>
          </Activity>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    resolveText('Outer0');
    await act(() => {
      root.render(<App mode="visible" />);
    });
    assertLog(['Outer0', 'Step0']);

    await act(async () => {
      // Hide the tree at idle priority, so the idle lane becomes one of its
      // base lanes. Stop before the hidden tree is prerendered.
      ReactNoop.idleUpdates(() => {
        root.render(<App mode="hidden" />);
      });
      await waitForPaint(['Outer0']);

      // Schedule an urgent update inside the hidden tree, and then an idle
      // update on top of it, with an idle update outside that suspends.
      ReactNoop.discreteUpdates(() => {
        setStep(1);
      });
      ReactNoop.idleUpdates(() => {
        setStep(2);
        setOuter(1);
      });
    });
    assertLog([
      // The idle update can't finish yet.
      'Suspend! [Outer1]',
      // The hidden tree is prerendered with the urgent update alone, and
      // suspends.
      'Suspend! [Async1]',
      'Suspend! [Outer1]',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        Outer0
        <span hidden={true}>Step0</span>
      </>,
    );

    // Finish the idle update. The hidden tree is prerendered again with it.
    await act(() => {
      resolveText('Outer1');
    });
    assertLog(['Outer1', 'Step2']);
    expect(root).toMatchRenderedOutput(
      <>
        Outer1
        <span hidden={true}>Step2</span>
      </>,
    );
  });

  test('boundary that suspends in a hidden tree does not keep the root busy', async () => {
    let setStep;
    function Child() {
      const [step, _setStep] = useState(0);
      setStep = _setStep;
      if (step === 1) {
        return <AsyncText text="Async1" />;
      }
      return <Text text={'Step' + step} />;
    }

    function App({mode}) {
      return (
        <Activity mode={mode}>
          <Suspense fallback={<Text text="Loading..." />}>
            <span>
              <Child />
            </span>
          </Suspense>
        </Activity>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App mode="visible" />);
    });
    assertLog(['Step0']);

    // Hide the tree and update a component inside it in the same transition.
    // The update is not made to a hidden tree, so when the tree is prerendered
    // the transition lane is a base lane with ordinary pending work in it.
    await act(() => {
      startTransition(() => {
        setStep(1);
        root.render(<App mode="hidden" />);
      });
    });
    // The prerender suspends. The transition lane has already finished on the
    // root, so we must not ask the root to render it again. If we did, every
    // attempt would suspend and ask again.
    assertLog(['Suspend! [Async1]', 'Loading...']);

    await act(() => {
      resolveText('Async1');
    });
    assertLog(['Async1']);
    expect(root).toMatchRenderedOutput(<span hidden={true}>Async1</span>);
  });

  test('update to a hidden tree is not skipped when its lane is entangled with the lanes being rendered', async () => {
    let setOuter;
    function Outer() {
      const [step, _setOuter] = useState(0);
      setOuter = _setOuter;
      return <AsyncText text={'Outer' + step} />;
    }

    let setChild;
    function Child() {
      const [text, _setChild] = useState('');
      setChild = _setChild;
      return <Text text={'Child[' + text + ']'} />;
    }

    let setMode;
    function App() {
      const [mode, _setMode] = useState('hidden');
      setMode = _setMode;
      return (
        <>
          <Outer />
          <Activity mode={mode}>
            <span>
              <Child />
            </span>
          </Activity>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    resolveText('Outer0');
    await act(() => {
      root.render(<App />);
    });
    assertLog(['Outer0', 'Child[]']);

    // A transition updates Child, which is hidden, and Outer, which suspends.
    await act(() => {
      startTransition(() => {
        setOuter(1);
        setChild(text => text + 'A');
      });
    });
    assertLog(['Suspend! [Outer1]']);

    // A second transition updates Child too, and reveals the tree. Both
    // transitions updated Child, so they are entangled: they are rendered
    // together.
    await act(() => {
      startTransition(() => {
        setChild(text => text + 'B');
        setMode('visible');
      });
    });
    assertLog(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? // It continues with both, so what suspended is tried once more.
          ['Suspend! [Outer1]', 'Suspend! [Outer1]', 'Child[AB]']
        : ['Suspend! [Outer1]', 'Child[AB]'],
    );
    expect(root).toMatchRenderedOutput(
      <>
        Outer0
        <span hidden={true}>Child[]</span>
      </>,
    );

    // Finish both transitions. The tree is revealed with both updates.
    await act(async () => {
      await resolveText('Outer1');
      await waitForPaint(
        gate(flags => flags.enableResumingInterruptedRenders)
          ? ['Outer1']
          : ['Outer1', 'Child[AB]'],
      );
      expect(root).toMatchRenderedOutput(
        <>
          Outer1
          <span>Child[AB]</span>
        </>,
      );
    });
    assertLog([]);
  });

  test('detect updates to a hidden tree during a concurrent event', async () => {
    // This is a pretty complex test case. It relates to how we detect if an
    // update is made to a hidden tree: when scheduling the update, we walk up
    // the fiber return path to see if any of the parents is a hidden Activity
    // component. This doesn't work if there's already a render in progress,
    // because the tree might be about to flip to hidden. To avoid a data race,
    // queue updates atomically: wait to queue the update until after the
    // current render has finished.

    let setInner;
    function Child({outer}) {
      const [inner, _setInner] = useState(0);
      setInner = _setInner;

      useEffect(() => {
        // Inner and outer values are always updated simultaneously, so they
        // should always be consistent.
        if (inner !== outer) {
          Scheduler.log('Tearing! Inner and outer are inconsistent!');
        } else {
          Scheduler.log('Inner and outer are consistent');
        }
      }, [inner, outer]);

      return <Text text={'Inner: ' + inner} />;
    }

    let setOuter;
    function App({show}) {
      const [outer, _setOuter] = useState(0);
      setOuter = _setOuter;
      return (
        <>
          <Activity mode={show ? 'visible' : 'hidden'}>
            <span>
              <Child outer={outer} />
            </span>
          </Activity>
          <span>
            <Text text={'Outer: ' + outer} />
          </span>
          <Suspense fallback={<Text text="Loading..." />}>
            <span>
              <Text text={'Sibling: ' + outer} />
            </span>
          </Suspense>
        </>
      );
    }

    // Render a hidden tree
    const root = ReactNoop.createRoot();
    resolveText('Async: 0');
    await act(() => {
      root.render(<App show={true} />);
    });
    assertLog([
      'Inner: 0',
      'Outer: 0',
      'Sibling: 0',
      'Inner and outer are consistent',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Inner: 0</span>
        <span>Outer: 0</span>
        <span>Sibling: 0</span>
      </>,
    );

    await act(async () => {
      // Update a value both inside and outside the hidden tree. These values
      // must always be consistent.
      startTransition(() => {
        setOuter(1);
        setInner(1);
        // In the same render, also hide the offscreen tree.
        root.render(<App show={false} />);
      });

      await waitFor([
        // The outer update will commit, but the inner update is deferred until
        // a later render.
        'Outer: 1',
      ]);

      // Assert that we haven't committed quite yet
      expect(root).toMatchRenderedOutput(
        <>
          <span>Inner: 0</span>
          <span>Outer: 0</span>
          <span>Sibling: 0</span>
        </>,
      );

      // Before the tree commits, schedule a concurrent event. The inner update
      // is to a tree that's just about to be hidden.
      startTransition(() => {
        setOuter(2);
        setInner(2);
      });

      const isResuming = gate(flags => flags.enableResumingInterruptedRenders);
      // If the second event replaces the first one, both commit together.
      const step = isResuming ? 2 : 1;

      // Finish rendering and commit the in-progress render.
      await waitForPaint(
        isResuming ? ['Outer: 2', 'Sibling: 2'] : ['Sibling: 1'],
      );
      expect(root).toMatchRenderedOutput(
        <>
          <span hidden={true}>Inner: 0</span>
          <span>{'Outer: ' + step}</span>
          <span>{'Sibling: ' + step}</span>
        </>,
      );

      // Now reveal the hidden tree at high priority.
      ReactNoop.flushSync(() => {
        root.render(<App show={true} />);
      });
      assertLog([
        // There are two pending updates on Inner, but only the first one
        // is processed, even though they share the same lane. If the second
        // update were erroneously processed, then Inner would be inconsistent
        // with Outer.
        'Inner: ' + step,
        'Outer: ' + step,
        'Sibling: ' + step,
        'Inner and outer are consistent',
      ]);
    });
    assertLog(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? []
        : [
            'Inner: 2',
            'Outer: 2',
            'Sibling: 2',
            'Inner and outer are consistent',
          ],
    );
    expect(root).toMatchRenderedOutput(
      <>
        <span>Inner: 2</span>
        <span>Outer: 2</span>
        <span>Sibling: 2</span>
      </>,
    );
  });

  test('detect updates to a hidden tree during a concurrent event, in the same lane', async () => {
    // The same as the previous test, but with idle updates. There is only one
    // idle lane, so the update that is made while the tree is about to be
    // hidden is in the lane that the tree is hidden in. That lane becomes a
    // base lane of the hidden tree. The update must still be detected as an
    // update to a hidden tree, or it would be processed when the tree is
    // revealed, ahead of the update outside the tree.
    let setInner;
    function Child({outer}) {
      const [inner, _setInner] = useState(0);
      setInner = _setInner;

      useEffect(() => {
        // Inner and outer values are always updated simultaneously, so they
        // should always be consistent.
        if (inner !== outer) {
          Scheduler.log('Tearing! Inner and outer are inconsistent!');
        } else {
          Scheduler.log('Inner and outer are consistent');
        }
      }, [inner, outer]);

      return <Text text={'Inner: ' + inner} />;
    }

    let setOuter;
    function App({show}) {
      const [outer, _setOuter] = useState(0);
      setOuter = _setOuter;
      return (
        <>
          <Activity mode={show ? 'visible' : 'hidden'}>
            <span>
              <Child outer={outer} />
            </span>
          </Activity>
          <span>
            <Text text={'Outer: ' + outer} />
          </span>
          <Suspense fallback={<Text text="Loading..." />}>
            <span>
              <Text text={'Sibling: ' + outer} />
            </span>
          </Suspense>
        </>
      );
    }

    // Render a hidden tree
    const root = ReactNoop.createRoot();
    resolveText('Async: 0');
    await act(() => {
      root.render(<App show={true} />);
    });
    assertLog([
      'Inner: 0',
      'Outer: 0',
      'Sibling: 0',
      'Inner and outer are consistent',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Inner: 0</span>
        <span>Outer: 0</span>
        <span>Sibling: 0</span>
      </>,
    );

    await act(async () => {
      // Update a value both inside and outside the hidden tree. These values
      // must always be consistent.
      ReactNoop.idleUpdates(() => {
        setOuter(1);
        setInner(1);
        // In the same render, also hide the offscreen tree.
        root.render(<App show={false} />);
      });

      await waitFor([
        // The outer update will commit, but the inner update is deferred until
        // a later render.
        'Outer: 1',
      ]);

      // Assert that we haven't committed quite yet
      expect(root).toMatchRenderedOutput(
        <>
          <span>Inner: 0</span>
          <span>Outer: 0</span>
          <span>Sibling: 0</span>
        </>,
      );

      // Before the tree commits, schedule a concurrent event. The inner update
      // is to a tree that's just about to be hidden.
      ReactNoop.idleUpdates(() => {
        setOuter(2);
        setInner(2);
      });

      // Finish rendering and commit the in-progress render.
      await waitForPaint(['Sibling: 1']);
      expect(root).toMatchRenderedOutput(
        <>
          <span hidden={true}>Inner: 0</span>
          <span>Outer: 1</span>
          <span>Sibling: 1</span>
        </>,
      );

      // Now reveal the hidden tree at high priority.
      ReactNoop.flushSync(() => {
        root.render(<App show={true} />);
      });
      assertLog([
        // There are two pending updates on Inner, but only the first one
        // is processed, even though they share the same lane. If the second
        // update were erroneously processed, then Inner would be inconsistent
        // with Outer.
        'Inner: 1',
        'Outer: 1',
        'Sibling: 1',
        'Inner and outer are consistent',
      ]);
    });
    assertLog([
      'Inner: 2',
      'Outer: 2',
      'Sibling: 2',
      'Inner and outer are consistent',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Inner: 2</span>
        <span>Outer: 2</span>
        <span>Sibling: 2</span>
      </>,
    );
  });

  test('detect updates to a hidden tree during a concurrent event, when the commit dispatches an update that does not change the state', async () => {
    // The same as the previous test, but the commit that hides the tree also
    // dispatches an update that does not change the state, to an unrelated
    // component, before the tree is hidden. That update does not need a
    // render, so it is added to its queue right away. This must not add the
    // other updates to their queues: the update to the tree that is about to
    // be hidden has to wait until the tree is hidden, or it would not be
    // detected as an update to a hidden tree.
    let setInner;
    function Child({outer}) {
      const [inner, _setInner] = useState(0);
      setInner = _setInner;

      useEffect(() => {
        // Inner and outer values are always updated simultaneously, so they
        // should always be consistent.
        if (inner !== outer) {
          Scheduler.log('Tearing! Inner and outer are inconsistent!');
        } else {
          Scheduler.log('Inner and outer are consistent');
        }
      }, [inner, outer]);

      return <Text text={'Inner: ' + inner} />;
    }

    let setOther;
    function Other() {
      const [, _setOther] = useState(0);
      setOther = _setOther;
      return null;
    }

    function DispatchOnUnmount() {
      React.useLayoutEffect(() => {
        return () => {
          setOther(0);
        };
      }, []);
      return null;
    }

    let setOuter;
    function App({show}) {
      const [outer, _setOuter] = useState(0);
      setOuter = _setOuter;
      return (
        <>
          <Other />
          {show ? <DispatchOnUnmount /> : null}
          <Activity mode={show ? 'visible' : 'hidden'}>
            <span>
              <Child outer={outer} />
            </span>
          </Activity>
          <span>
            <Text text={'Outer: ' + outer} />
          </span>
          <Suspense fallback={<Text text="Loading..." />}>
            <span>
              <Text text={'Sibling: ' + outer} />
            </span>
          </Suspense>
        </>
      );
    }

    // Render a hidden tree
    const root = ReactNoop.createRoot();
    resolveText('Async: 0');
    await act(() => {
      root.render(<App show={true} />);
    });
    assertLog([
      'Inner: 0',
      'Outer: 0',
      'Sibling: 0',
      'Inner and outer are consistent',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Inner: 0</span>
        <span>Outer: 0</span>
        <span>Sibling: 0</span>
      </>,
    );

    await act(async () => {
      // Update a value both inside and outside the hidden tree. These values
      // must always be consistent.
      ReactNoop.idleUpdates(() => {
        setOuter(1);
        setInner(1);
        // In the same render, also hide the offscreen tree.
        root.render(<App show={false} />);
      });

      await waitFor([
        // The outer update will commit, but the inner update is deferred until
        // a later render.
        'Outer: 1',
      ]);

      // Assert that we haven't committed quite yet
      expect(root).toMatchRenderedOutput(
        <>
          <span>Inner: 0</span>
          <span>Outer: 0</span>
          <span>Sibling: 0</span>
        </>,
      );

      // Before the tree commits, schedule a concurrent event. The inner update
      // is to a tree that's just about to be hidden.
      ReactNoop.idleUpdates(() => {
        setOuter(2);
        setInner(2);
      });

      // Finish rendering and commit the in-progress render.
      await waitForPaint(['Sibling: 1']);
      expect(root).toMatchRenderedOutput(
        <>
          <span hidden={true}>Inner: 0</span>
          <span>Outer: 1</span>
          <span>Sibling: 1</span>
        </>,
      );

      // Now reveal the hidden tree at high priority.
      ReactNoop.flushSync(() => {
        root.render(<App show={true} />);
      });
      assertLog([
        // There are two pending updates on Inner, but only the first one
        // is processed, even though they share the same lane. If the second
        // update were erroneously processed, then Inner would be inconsistent
        // with Outer.
        'Inner: 1',
        'Outer: 1',
        'Sibling: 1',
        'Inner and outer are consistent',
      ]);
    });
    assertLog([
      'Inner: 2',
      'Outer: 2',
      'Sibling: 2',
      'Inner and outer are consistent',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Inner: 2</span>
        <span>Outer: 2</span>
        <span>Sibling: 2</span>
      </>,
    );
  });

  // @gate enableSuspenseyImages
  test('detect updates to a hidden tree during a concurrent event, when another root renders before the commit', async () => {
    // The same as the test with idle updates, but the commit that hides the
    // tree has to wait, and another root renders in the meantime. This must
    // not add the updates of the first root to their queues: the update to
    // the tree that is about to be hidden has to wait until the tree is
    // hidden, or it would not be detected as an update to a hidden tree.
    let setInner;
    function Child() {
      const [inner, _setInner] = useState(0);
      setInner = _setInner;
      return <Text text={'Inner: ' + inner} />;
    }

    let setOuter;
    function App({show, image}) {
      const [outer, _setOuter] = useState(0);
      setOuter = _setOuter;
      return (
        <>
          <Activity mode={show ? 'visible' : 'hidden'}>
            <span>
              <Child />
            </span>
          </Activity>
          <span>
            <Text text={'Outer: ' + outer} />
          </span>
          <span>
            <Text text={'Sibling: ' + outer} />
          </span>
          {image ? <suspensey-thing src="A" timeout={100} /> : null}
        </>
      );
    }

    const root = ReactNoop.createRoot();
    const otherRoot = ReactNoop.createRoot();
    await act(() => {
      root.render(<App show={true} image={false} />);
    });
    assertLog(['Inner: 0', 'Outer: 0', 'Sibling: 0']);

    await act(async () => {
      // Update a value both inside and outside the tree, and hide the tree
      // in the same render. The commit will wait for the image.
      ReactNoop.idleUpdates(() => {
        setOuter(1);
        setInner(1);
        root.render(<App show={false} image={true} />);
      });
      await waitFor(['Outer: 1']);

      // Before the render finishes, schedule a concurrent event. The inner
      // update is to a tree that's just about to be hidden.
      ReactNoop.idleUpdates(() => {
        setOuter(2);
        setInner(2);
      });

      // Finish rendering. The commit is waiting.
      await waitFor(['Sibling: 1']);
      Scheduler.unstable_flushAllWithoutAsserting();
      expect(root).toMatchRenderedOutput(
        <>
          <span>Inner: 0</span>
          <span>Outer: 0</span>
          <span>Sibling: 0</span>
        </>,
      );

      // Render another root.
      ReactNoop.flushSync(() => {
        otherRoot.render(<Text text="Other root" />);
      });
      assertLog(['Other root']);

      // Commit.
      ReactNoop.resolveSuspenseyThing('A');
      expect(root).toMatchRenderedOutput(
        <>
          <span hidden={true}>Inner: 0</span>
          <span>Outer: 1</span>
          <span>Sibling: 1</span>
          <suspensey-thing src="A" />
        </>,
      );

      // Now reveal the hidden tree at high priority.
      ReactNoop.flushSync(() => {
        root.render(<App show={true} image={true} />);
      });
      assertLog([
        // There are two pending updates on Inner, but only the first one
        // is processed, even though they share the same lane.
        'Inner: 1',
        'Outer: 1',
        'Sibling: 1',
      ]);
    });
    assertLog(['Inner: 2', 'Outer: 2', 'Sibling: 2']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Inner: 2</span>
        <span>Outer: 2</span>
        <span>Sibling: 2</span>
        <suspensey-thing src="A" />
      </>,
    );
  });

  test('update to a hidden tree is revealed with its batch when its lane is updated again during the render', async () => {
    let setOuter;
    function Outer() {
      const [step, _setOuter] = useState(0);
      setOuter = _setOuter;
      return (
        <>
          <span>
            <Text text={'Outer' + step} />
          </span>
          <span>
            <Text text={'Sibling' + step} />
          </span>
        </>
      );
    }

    let setChild;
    function Child() {
      const [step, _setChild] = useState(0);
      setChild = _setChild;
      return <Text text={'Child' + step} />;
    }

    let setMode;
    function App() {
      const [mode, _setMode] = useState('hidden');
      setMode = _setMode;
      return (
        <>
          <Outer />
          <Activity mode={mode}>
            <span>
              <Child />
            </span>
          </Activity>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['Outer0', 'Sibling0', 'Child0']);

    await act(async () => {
      // One batch updates Outer, and Child, which is hidden.
      ReactNoop.idleUpdates(() => {
        setOuter(1);
        setChild(1);
      });
      await waitFor(['Outer1']);

      // While that is rendering, another update in the same lane.
      ReactNoop.idleUpdates(() => {
        setOuter(2);
      });

      // The first batch commits. The lane is still pending, because of the
      // second update.
      await waitForPaint(['Sibling1']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>Outer1</span>
          <span>Sibling1</span>
          <span hidden={true}>Child0</span>
        </>,
      );

      // Reveal the tree before it is prerendered. Outer is showing the first
      // batch, so Child has to show it too.
      ReactNoop.flushSync(() => {
        setMode('visible');
      });
      assertLog(['Outer1', 'Sibling1', 'Child1']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>Outer1</span>
          <span>Sibling1</span>
          <span>Child1</span>
        </>,
      );
    });
    assertLog(['Outer2', 'Sibling2']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Outer2</span>
        <span>Sibling2</span>
        <span>Child1</span>
      </>,
    );
  });

  test('update made to a hidden tree during a render is not revealed with the batch that was rendering', async () => {
    let setOuter;
    function Outer() {
      const [step, _setOuter] = useState(0);
      setOuter = _setOuter;
      return (
        <>
          <span>
            <Text text={'Outer' + step} />
          </span>
          <span>
            <Text text={'Sibling' + step} />
          </span>
        </>
      );
    }

    let setChild;
    function Child() {
      const [step, _setChild] = useState(0);
      setChild = _setChild;
      return <Text text={'Child' + step} />;
    }

    let setMode;
    function App() {
      const [mode, _setMode] = useState('hidden');
      setMode = _setMode;
      return (
        <>
          <Outer />
          <Activity mode={mode}>
            <span>
              <Child />
            </span>
          </Activity>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['Outer0', 'Sibling0', 'Child0']);

    await act(async () => {
      // One batch updates Outer, and Child, which is hidden.
      ReactNoop.idleUpdates(() => {
        setOuter(1);
        setChild(1);
      });
      await waitFor(['Outer1']);

      // While that is rendering, another batch in the same lane.
      ReactNoop.idleUpdates(() => {
        setOuter(2);
        setChild(2);
      });

      // The first batch commits. The lane is still pending, because of the
      // second update.
      await waitForPaint(['Sibling1']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>Outer1</span>
          <span>Sibling1</span>
          <span hidden={true}>Child0</span>
        </>,
      );

      // Reveal the tree before it is prerendered. Outer is showing the first
      // batch, so Child has to show the first batch too, and not the second.
      ReactNoop.flushSync(() => {
        setMode('visible');
      });
      assertLog(['Outer1', 'Sibling1', 'Child1']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>Outer1</span>
          <span>Sibling1</span>
          <span>Child1</span>
        </>,
      );
    });
    assertLog(['Outer2', 'Sibling2', 'Child2']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Outer2</span>
        <span>Sibling2</span>
        <span>Child2</span>
      </>,
    );
  });

  test('update to a hidden tree is revealed with its batch when its lane is entangled, and is updated again during the render', async () => {
    let setOuter;
    function Outer() {
      const [step, _setOuter] = useState(0);
      setOuter = _setOuter;
      return (
        <>
          <span>
            <Text text={'Outer' + step} />
          </span>
          <span>
            <Text text={'Sibling' + step} />
          </span>
        </>
      );
    }

    let setChild;
    function Child() {
      const [text, _setChild] = useState('');
      setChild = _setChild;
      return <Text text={'Child[' + text + ']'} />;
    }

    let setMode;
    function App() {
      const [mode, _setMode] = useState('hidden');
      setMode = _setMode;
      return (
        <>
          <Outer />
          <Activity mode={mode}>
            <span>
              <Child />
            </span>
          </Activity>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    const otherRoot = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['Outer0', 'Sibling0', 'Child[]']);

    await act(async () => {
      // A transition updates Child, which is hidden.
      startTransition(() => {
        setChild(text => text + 'A');
      });
      // Each event gets its own transition lane.
      await waitForMicrotasks();

      // A second transition updates Child too, and Outer. Both transitions
      // updated Child, so they are entangled: they are rendered together.
      startTransition(() => {
        setOuter(1);
        setChild(text => text + 'B');
      });
      await waitFor(['Outer1']);

      // While they are rendering, another update in the lane of the second
      // transition. There are ten transition lanes and they are assigned in
      // turns, so go around once to get the same lane.
      for (let i = 0; i < 9; i++) {
        await waitForMicrotasks();
        startTransition(() => {
          otherRoot.render(null);
        });
      }
      await waitForMicrotasks();
      startTransition(() => {
        setOuter(2);
      });

      const isResuming = gate(flags => flags.enableResumingInterruptedRenders);
      // If the last update replaces the one before, they commit together.
      const step = isResuming ? 2 : 1;

      // Both transitions commit. The lane of the second one is still pending.
      await waitForPaint(isResuming ? ['Outer2', 'Sibling2'] : ['Sibling1']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>{'Outer' + step}</span>
          <span>{'Sibling' + step}</span>
          <span hidden={true}>Child[]</span>
        </>,
      );

      // Reveal the tree before it is prerendered. Outer is showing the second
      // transition, so Child has to show it too.
      ReactNoop.flushSync(() => {
        setMode('visible');
      });
      assertLog(['Outer' + step, 'Sibling' + step, 'Child[AB]']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>{'Outer' + step}</span>
          <span>{'Sibling' + step}</span>
          <span>Child[AB]</span>
        </>,
      );
    });
    assertLog(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? []
        : ['Outer2', 'Sibling2'],
    );
    expect(root).toMatchRenderedOutput(
      <>
        <span>Outer2</span>
        <span>Sibling2</span>
        <span>Child[AB]</span>
      </>,
    );
  });
});
