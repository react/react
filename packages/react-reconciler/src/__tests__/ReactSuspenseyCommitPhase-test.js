let React;
let startTransition;
let ReactNoop;
let resolveSuspenseyThing;
let getSuspenseyThingStatus;
let Suspense;
let Activity;
let SuspenseList;
let useMemo;
let useState;
let Scheduler;
let act;
let assertLog;
let waitForPaint;

describe('ReactSuspenseyCommitPhase', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    Suspense = React.Suspense;
    if (gate(flags => flags.enableSuspenseList)) {
      SuspenseList = React.unstable_SuspenseList;
    }
    Activity = React.Activity;
    useMemo = React.useMemo;
    useState = React.useState;
    startTransition = React.startTransition;
    resolveSuspenseyThing = ReactNoop.resolveSuspenseyThing;
    getSuspenseyThingStatus = ReactNoop.getSuspenseyThingStatus;

    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    assertLog = InternalTestUtils.assertLog;
    waitForPaint = InternalTestUtils.waitForPaint;
  });

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  function SuspenseyImage({src}) {
    return (
      <suspensey-thing
        src={src}
        timeout={100}
        onLoadStart={() => Scheduler.log(`Image requested [${src}]`)}
      />
    );
  }

  // @gate enableSuspenseyImages
  it('suspend commit during initial mount', async () => {
    const root = ReactNoop.createRoot();
    await act(async () => {
      startTransition(() => {
        root.render(
          <Suspense fallback={<Text text="Loading..." />}>
            <SuspenseyImage src="A" />
          </Suspense>,
        );
      });
    });
    assertLog(['Image requested [A]', 'Loading...']);
    expect(getSuspenseyThingStatus('A')).toBe('pending');
    expect(root).toMatchRenderedOutput('Loading...');

    // This should synchronously commit
    resolveSuspenseyThing('A');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);
  });

  // @gate enableSuspenseyImages
  it('suspend commit during update', async () => {
    const root = ReactNoop.createRoot();
    await act(() => resolveSuspenseyThing('A'));
    await act(async () => {
      startTransition(() => {
        root.render(
          <Suspense fallback={<Text text="Loading..." />}>
            <SuspenseyImage src="A" />
          </Suspense>,
        );
      });
    });
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);

    // Update to a new image src. The transition should suspend because
    // the src hasn't loaded yet, and the image is in an already-visible tree.
    await act(async () => {
      startTransition(() => {
        root.render(
          <Suspense fallback={<Text text="Loading..." />}>
            <SuspenseyImage src="B" />
          </Suspense>,
        );
      });
    });
    assertLog(['Image requested [B]']);
    expect(getSuspenseyThingStatus('B')).toBe('pending');
    // Should remain on previous screen
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);

    // This should synchronously commit
    resolveSuspenseyThing('B');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="B" />);
  });

  // @gate enableSuspenseyImages
  it('suspend commit during initial mount at the root', async () => {
    const root = ReactNoop.createRoot();
    await act(async () => {
      startTransition(() => {
        root.render(<SuspenseyImage src="A" />);
      });
    });
    assertLog(['Image requested [A]']);
    expect(getSuspenseyThingStatus('A')).toBe('pending');
    expect(root).toMatchRenderedOutput(null);

    resolveSuspenseyThing('A');
    expect(getSuspenseyThingStatus('A')).toBe('fulfilled');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);
  });

  // @gate enableSuspenseyImages
  it('suspend commit during update at the root', async () => {
    const root = ReactNoop.createRoot();
    await act(() => resolveSuspenseyThing('A'));
    expect(getSuspenseyThingStatus('A')).toBe('fulfilled');
    expect(root).toMatchRenderedOutput(null);
    await act(async () => {
      startTransition(() => {
        root.render(<SuspenseyImage src="A" />);
      });
    });
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);

    await act(async () => {
      startTransition(() => {
        root.render(<SuspenseyImage src="B" />);
      });
    });
    assertLog(['Image requested [B]']);
    expect(getSuspenseyThingStatus('B')).toBe('pending');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);

    resolveSuspenseyThing('B');
    expect(getSuspenseyThingStatus('B')).toBe('fulfilled');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="B" />);
  });

  // @gate enableSuspenseyImages
  it('update to root with pending commit during another root render does not corrupt the rendering root', async () => {
    const Context = React.createContext('default');
    let store = 'a';
    const listeners = new Set();
    function subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    }
    function A({src}) {
      React.useSyncExternalStore(subscribe, () => store);
      return <SuspenseyImage src={src} />;
    }
    function Notify() {
      store += 'a';
      listeners.forEach(l => l());
      return null;
    }
    function Read() {
      return <Text text={React.useContext(Context)} />;
    }

    const rootA = ReactNoop.createRoot();
    const rootB = ReactNoop.createRoot();
    const rootC = ReactNoop.createRoot();
    await act(() => resolveSuspenseyThing('A1'));
    await act(() => rootA.render(<A src="A1" />));
    assertLog([]);

    await act(async () => {
      startTransition(() => rootA.render(<A src="A2" />));
    });
    assertLog(['Image requested [A2]']);

    await act(async () => {
      rootB.render(
        <Context.Provider value="provided">
          <Notify />
          <Read />
        </Context.Provider>,
      );
    });
    assertLog(['provided']);
    expect(rootB).toMatchRenderedOutput('provided');

    await act(() => rootC.render(<Read />));
    assertLog(['default']);
    expect(rootC).toMatchRenderedOutput('default');
  });

  // @gate enableSuspenseyImages
  it('suspend commit during urgent initial mount', async () => {
    const root = ReactNoop.createRoot();
    await act(async () => {
      root.render(
        <Suspense fallback={<Text text="Loading..." />}>
          <SuspenseyImage src="A" />
        </Suspense>,
      );
    });
    assertLog(['Image requested [A]', 'Loading...']);
    expect(getSuspenseyThingStatus('A')).toBe('pending');
    expect(root).toMatchRenderedOutput('Loading...');

    resolveSuspenseyThing('A');
    expect(getSuspenseyThingStatus('A')).toBe('fulfilled');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);
  });

  // @gate enableSuspenseyImages
  it('suspend commit during urgent update', async () => {
    const root = ReactNoop.createRoot();
    await act(() => resolveSuspenseyThing('A'));
    expect(getSuspenseyThingStatus('A')).toBe('fulfilled');
    await act(async () => {
      root.render(
        <Suspense fallback={<Text text="Loading..." />}>
          <SuspenseyImage src="A" />
        </Suspense>,
      );
    });
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);

    resolveSuspenseyThing('A');
    expect(getSuspenseyThingStatus('A')).toBe('fulfilled');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);

    await act(async () => {
      root.render(
        <Suspense fallback={<Text text="Loading..." />}>
          <SuspenseyImage src="B" />
        </Suspense>,
      );
    });
    assertLog(['Image requested [B]', 'Loading...']);
    expect(getSuspenseyThingStatus('B')).toBe('pending');
    expect(root).toMatchRenderedOutput(
      <>
        <suspensey-thing src="A" hidden={true} />
        {'Loading...'}
      </>,
    );

    resolveSuspenseyThing('B');
    expect(getSuspenseyThingStatus('B')).toBe('fulfilled');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="B" />);
  });

  // @gate enableSuspenseyImages
  it('suspends commit during urgent initial mount at the root', async () => {
    const root = ReactNoop.createRoot();
    await act(async () => {
      root.render(<SuspenseyImage src="A" />);
    });
    assertLog(['Image requested [A]']);
    expect(getSuspenseyThingStatus('A')).toBe('pending');
    expect(root).toMatchRenderedOutput(null);

    resolveSuspenseyThing('A');
    expect(getSuspenseyThingStatus('A')).toBe('fulfilled');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);
  });

  // @gate enableSuspenseyImages
  it('suspends commit during urgent update at the root', async () => {
    const root = ReactNoop.createRoot();
    await act(() => resolveSuspenseyThing('A'));
    expect(getSuspenseyThingStatus('A')).toBe('fulfilled');
    expect(root).toMatchRenderedOutput(null);
    await act(async () => {
      root.render(<SuspenseyImage src="A" />);
    });
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);

    await act(async () => {
      root.render(<SuspenseyImage src="B" />);
    });
    assertLog(['Image requested [B]']);
    expect(getSuspenseyThingStatus('B')).toBe('pending');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);

    resolveSuspenseyThing('B');
    expect(getSuspenseyThingStatus('B')).toBe('fulfilled');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="B" />);
  });

  // @gate enableSuspenseyImages
  it('does suspend commit during urgent initial mount at the root when sync rendering', async () => {
    const root = ReactNoop.createRoot();
    await act(async () => {
      ReactNoop.flushSync(() => {
        root.render(<SuspenseyImage src="A" />);
      });
    });
    assertLog(['Image requested [A]']);
    expect(getSuspenseyThingStatus('A')).toBe('pending');
    // Suspend the initial mount
    expect(root).toMatchRenderedOutput(null);

    resolveSuspenseyThing('A');
    expect(getSuspenseyThingStatus('A')).toBe('fulfilled');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);
  });

  // @gate enableSuspenseyImages
  it('does suspend commit during urgent update at the root when sync rendering', async () => {
    const root = ReactNoop.createRoot();
    await act(() => resolveSuspenseyThing('A'));
    expect(getSuspenseyThingStatus('A')).toBe('fulfilled');
    expect(root).toMatchRenderedOutput(null);
    await act(async () => {
      ReactNoop.flushSync(() => {
        root.render(<SuspenseyImage src="A" />);
      });
    });
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);

    await act(async () => {
      ReactNoop.flushSync(() => {
        root.render(<SuspenseyImage src="B" />);
      });
    });
    assertLog(['Image requested [B]']);
    expect(getSuspenseyThingStatus('B')).toBe('pending');
    // Suspend and remain on previous screen
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);

    resolveSuspenseyThing('B');
    expect(getSuspenseyThingStatus('B')).toBe('fulfilled');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="B" />);
  });

  // @gate enableSuspenseyImages
  it('an urgent update interrupts a suspended commit', async () => {
    const root = ReactNoop.createRoot();

    // Mount an image. This transition will suspend because it's not inside a
    // Suspense boundary.
    await act(() => {
      startTransition(() => {
        root.render(<SuspenseyImage src="A" />);
      });
    });
    assertLog(['Image requested [A]']);
    // Nothing showing yet.
    expect(root).toMatchRenderedOutput(null);

    // If there's an update, it should interrupt the suspended commit.
    await act(() => {
      root.render(<Text text="Something else" />);
    });
    assertLog(['Something else']);
    expect(root).toMatchRenderedOutput('Something else');
  });

  // @gate enableSuspenseyImages
  it('a transition update interrupts a suspended commit', async () => {
    const root = ReactNoop.createRoot();

    // Mount an image. This transition will suspend because it's not inside a
    // Suspense boundary.
    await act(() => {
      startTransition(() => {
        root.render(<SuspenseyImage src="A" />);
      });
    });
    assertLog(['Image requested [A]']);
    // Nothing showing yet.
    expect(root).toMatchRenderedOutput(null);

    // If there's an update, it should interrupt the suspended commit.
    await act(() => {
      startTransition(() => {
        root.render(<Text text="Something else" />);
      });
    });
    assertLog(['Something else']);
    expect(root).toMatchRenderedOutput('Something else');
  });

  // @gate enableSuspenseList && enableSuspenseyImages
  it('demonstrate current behavior when used with SuspenseList (not ideal)', async () => {
    function App() {
      return (
        <SuspenseList revealOrder="forwards" tail="visible">
          <Suspense fallback={<Text text="Loading A" />}>
            <SuspenseyImage src="A" />
          </Suspense>
          <Suspense fallback={<Text text="Loading B" />}>
            <SuspenseyImage src="B" />
          </Suspense>
          <Suspense fallback={<Text text="Loading C" />}>
            <SuspenseyImage src="C" />
          </Suspense>
        </SuspenseList>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      startTransition(() => {
        root.render(<App />);
      });
    });
    assertLog([
      'Image requested [A]',
      'Loading A',
      'Loading B',
      'Loading C',
      'Image requested [B]',
      'Image requested [C]',
    ]);
    expect(root).toMatchRenderedOutput('Loading ALoading BLoading C');

    // TODO: Notice that none of these items appear until they've all loaded.
    // That's not ideal; we should commit each row as it becomes ready to
    // commit. That means we need to prepare both the fallback and the primary
    // tree during the render phase. Related to Activity, too.
    resolveSuspenseyThing('A');
    expect(root).toMatchRenderedOutput('Loading ALoading BLoading C');
    resolveSuspenseyThing('B');
    expect(root).toMatchRenderedOutput('Loading ALoading BLoading C');
    resolveSuspenseyThing('C');
    expect(root).toMatchRenderedOutput(
      <>
        <suspensey-thing src="A" />
        <suspensey-thing src="B" />
        <suspensey-thing src="C" />
      </>,
    );
  });

  // @gate enableSuspenseyImages
  it('avoid triggering a fallback if resource loads immediately', async () => {
    const root = ReactNoop.createRoot();
    await act(async () => {
      startTransition(() => {
        // Intentionally rendering <suspensey-thing>s in a variety of tree
        // positions to test that the work loop resumes correctly in each case.
        root.render(
          <Suspense fallback={<Text text="Loading..." />}>
            <suspensey-thing
              src="A"
              onLoadStart={() => Scheduler.log('Request [A]')}>
              <suspensey-thing
                src="B"
                onLoadStart={() => Scheduler.log('Request [B]')}
              />
            </suspensey-thing>
            <suspensey-thing
              src="C"
              onLoadStart={() => Scheduler.log('Request [C]')}
            />
          </Suspense>,
        );
      });
      // React will yield right after the resource suspends.
      // TODO: The child is preloaded first because we preload in the complete
      // phase. Ideally it should be in the begin phase, but we currently don't
      // create the instance until complete. However, it's unclear if we even
      // need the instance for preloading. So we should probably move this to
      // the begin phase.
      await waitForPaint(['Request [B]']);
      // Resolve in an immediate task. This could happen if the resource is
      // already loaded into the cache.
      resolveSuspenseyThing('B');
      await waitForPaint(['Request [A]']);
      resolveSuspenseyThing('A');
      await waitForPaint(['Request [C]']);
      resolveSuspenseyThing('C');
    });
    expect(root).toMatchRenderedOutput(
      <>
        <suspensey-thing src="A">
          <suspensey-thing src="B" />
        </suspensey-thing>
        <suspensey-thing src="C" />
      </>,
    );
  });

  // @gate enableSuspenseyImages
  it("host instances don't suspend during prerendering, but do suspend when they are revealed", async () => {
    function More() {
      Scheduler.log('More');
      return <SuspenseyImage src="More" />;
    }

    function Details({showMore}) {
      Scheduler.log('Details');
      const more = useMemo(() => <More />, []);
      return (
        <>
          <div>Main Content</div>
          <Activity mode={showMore ? 'visible' : 'hidden'}>{more}</Activity>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(async () => {
      root.render(<Details showMore={false} />);
      // First render the outer component, without the hidden content
      await waitForPaint(['Details']);
      expect(root).toMatchRenderedOutput(<div>Main Content</div>);
    });
    // Then prerender the hidden content.
    assertLog(['More', 'Image requested [More]']);
    // The prerender should commit even though the image is still loading,
    // because it's hidden.
    expect(root).toMatchRenderedOutput(
      <>
        <div>Main Content</div>
        <suspensey-thing hidden={true} src="More" />
      </>,
    );

    // Reveal the prerendered content. This update should suspend, because the
    // image that is being revealed still hasn't loaded.
    await act(() => {
      startTransition(() => {
        root.render(<Details showMore={true} />);
      });
    });
    // The More component should not render again, because it was memoized,
    // and it already prerendered.
    assertLog(['Details']);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Main Content</div>
        <suspensey-thing hidden={true} src="More" />
      </>,
    );

    // Now resolve the image. The transition should complete.
    resolveSuspenseyThing('More');
    expect(root).toMatchRenderedOutput(
      <>
        <div>Main Content</div>
        <suspensey-thing src="More" />
      </>,
    );
  });

  // @gate enableSuspenseyImages
  it('host instances suspend when they are revealed, even if they are rendered again', async () => {
    function App({mode}) {
      return (
        <Activity mode={mode}>
          <SuspenseyImage src="A" />
        </Activity>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App mode="hidden" />);
    });
    assertLog(['Image requested [A]']);
    expect(root).toMatchRenderedOutput(
      <suspensey-thing hidden={true} src="A" />,
    );

    // Reveal the prerendered content. The image is rendered again with the
    // same props. This update should suspend, because the image still hasn't
    // loaded, and it has never been shown.
    await act(() => {
      startTransition(() => {
        root.render(<App mode="visible" />);
      });
    });
    expect(root).toMatchRenderedOutput(
      <suspensey-thing hidden={true} src="A" />,
    );

    // Now resolve the image. The transition should complete.
    resolveSuspenseyThing('A');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);
  });

  // @gate enableSuspenseyImages
  it("host instances in a Suspense boundary don't suspend during prerendering", async () => {
    function App({mode}) {
      const content = useMemo(
        () => (
          <Suspense fallback={<Text text="Loading..." />}>
            <SuspenseyImage src="A" />
          </Suspense>
        ),
        [],
      );
      return <Activity mode={mode}>{content}</Activity>;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App mode="hidden" />);
    });
    // The prerender commits even though the image is still loading, because
    // it's hidden. It does not show the fallback, and it is not retried.
    assertLog(['Image requested [A]']);
    expect(root).toMatchRenderedOutput(
      <suspensey-thing hidden={true} src="A" />,
    );

    // Reveal the prerendered content. This update should suspend, because the
    // image that is being revealed still hasn't loaded.
    await act(() => {
      startTransition(() => {
        root.render(<App mode="visible" />);
      });
    });
    assertLog([]);
    expect(root).toMatchRenderedOutput(
      <suspensey-thing hidden={true} src="A" />,
    );

    // Now resolve the image. The transition should complete.
    resolveSuspenseyThing('A');
    expect(root).toMatchRenderedOutput(<suspensey-thing src="A" />);
  });

  // FIXME: Should pass with `enableYieldingBeforePassive`
  // @gate !enableYieldingBeforePassive && enableSuspenseyImages
  it('runs passive effects after suspended commit resolves', async () => {
    function Effect() {
      React.useEffect(() => {
        Scheduler.log('flush effect');
      });
      return <Text text="render effect" />;
    }

    const root = ReactNoop.createRoot();

    await act(() => {
      root.render(
        <Suspense fallback={<Text text="Loading..." />}>
          <Effect />
          <SuspenseyImage src="A" />
        </Suspense>,
      );
    });

    assertLog([
      'render effect',
      'Image requested [A]',
      'Loading...',
      'render effect',
    ]);
    expect(root).toMatchRenderedOutput('Loading...');

    await act(() => {
      resolveSuspenseyThing('A');
    });

    assertLog(['flush effect']);
    expect(root).toMatchRenderedOutput(
      <>
        {'render effect'}
        <suspensey-thing src="A" />
      </>,
    );
  });

  // @gate enableSuspenseyImages
  it('commits a transition that waits for an image after an idle update', async () => {
    let setIdleText;
    function Idle() {
      const [text, setText] = useState('Idle 0');
      setIdleText = setText;
      return <Text text={text} />;
    }

    function App({src}) {
      return (
        <>
          {src !== null ? <SuspenseyImage src={src} /> : null}
          <Idle />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App src={null} />);
    });
    assertLog(['Idle 0']);

    // The transition is finished, but the commit waits for the image.
    await act(() => {
      startTransition(() => {
        root.render(<App src="A" />);
      });
    });
    assertLog(['Image requested [A]', 'Idle 0']);
    expect(root).toMatchRenderedOutput('Idle 0');

    // An idle update cancels the commit. Idle work does not start until the
    // transition is done, so the transition renders again and waits again.
    await act(() => {
      ReactNoop.idleUpdates(() => {
        setIdleText('Idle 1');
      });
    });
    assertLog(['Idle 0']);
    expect(root).toMatchRenderedOutput('Idle 0');

    // The image loads. The transition commits, and then the idle update.
    await act(() => {
      resolveSuspenseyThing('A');
    });
    assertLog(['Idle 1']);
    expect(root).toMatchRenderedOutput(
      <>
        <suspensey-thing src="A" />
        Idle 1
      </>,
    );
  });

  // @gate enableSuspenseyImages
  it('commits a transition that waits for an image after another root renders and an idle update', async () => {
    let setIdleText;
    function Idle() {
      const [text, setText] = useState('Idle 0');
      setIdleText = setText;
      return <Text text={text} />;
    }

    function App({src}) {
      return (
        <>
          {src !== null ? <SuspenseyImage src={src} /> : null}
          <Idle />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App src={null} />);
    });
    assertLog(['Idle 0']);

    // The transition is finished, but the commit waits for the image.
    await act(() => {
      startTransition(() => {
        root.render(<App src="A" />);
      });
    });
    assertLog(['Image requested [A]', 'Idle 0']);
    expect(root).toMatchRenderedOutput('Idle 0');

    // Another root renders while the commit waits.
    const otherRoot = ReactNoop.createRoot();
    await act(() => {
      otherRoot.render(<Text text="Other root" />);
    });
    assertLog(['Other root']);
    expect(otherRoot).toMatchRenderedOutput('Other root');

    // An idle update cancels the commit. Idle work does not start until the
    // transition is done, so the transition renders again and waits again.
    await act(() => {
      ReactNoop.idleUpdates(() => {
        setIdleText('Idle 1');
      });
    });
    assertLog(['Idle 0']);
    expect(root).toMatchRenderedOutput('Idle 0');

    // The image loads. The transition commits, and then the idle update.
    await act(() => {
      resolveSuspenseyThing('A');
    });
    assertLog(['Idle 1']);
    expect(root).toMatchRenderedOutput(
      <>
        <suspensey-thing src="A" />
        Idle 1
      </>,
    );
  });
});
