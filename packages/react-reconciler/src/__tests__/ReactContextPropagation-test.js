let React;
let ReactNoop;
let Scheduler;
let act;
let use;
let useState;
let useContext;
let Suspense;
let SuspenseList;
let Activity;
let getCacheForType;
let caches;
let seededCache;
let assertLog;
let waitFor;

describe('ReactLazyContextPropagation', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    use = React.use;
    useState = React.useState;
    useContext = React.useContext;
    Suspense = React.Suspense;
    Activity = React.Activity;
    if (gate(flags => flags.enableSuspenseList)) {
      SuspenseList = React.unstable_SuspenseList;
    }

    const InternalTestUtils = require('internal-test-utils');
    assertLog = InternalTestUtils.assertLog;
    waitFor = InternalTestUtils.waitFor;

    getCacheForType = React.unstable_getCacheForType;

    caches = [];
    seededCache = null;
  });

  function createTextCache() {
    if (seededCache !== null) {
      // Trick to seed a cache before it exists.
      // TODO: Need a built-in API to seed data before the initial render (i.e.
      // not a refresh because nothing has mounted yet).
      const cache = seededCache;
      seededCache = null;
      return cache;
    }

    const data = new Map();
    const version = caches.length + 1;
    const cache = {
      version,
      data,
      resolve(text) {
        const record = data.get(text);
        if (record === undefined) {
          const newRecord = {
            status: 'resolved',
            value: text,
          };
          data.set(text, newRecord);
        } else if (record.status === 'pending') {
          const thenable = record.value;
          record.status = 'resolved';
          record.value = text;
          thenable.pings.forEach(t => t());
        }
      },
      reject(text, error) {
        const record = data.get(text);
        if (record === undefined) {
          const newRecord = {
            status: 'rejected',
            value: error,
          };
          data.set(text, newRecord);
        } else if (record.status === 'pending') {
          const thenable = record.value;
          record.status = 'rejected';
          record.value = error;
          thenable.pings.forEach(t => t());
        }
      },
    };
    caches.push(cache);
    return cache;
  }

  function readText(text) {
    const textCache = getCacheForType(createTextCache);
    const record = textCache.data.get(text);
    if (record !== undefined) {
      switch (record.status) {
        case 'pending':
          Scheduler.log(`Suspend! [${text}]`);
          throw record.value;
        case 'rejected':
          Scheduler.log(`Error! [${text}]`);
          throw record.value;
        case 'resolved':
          return textCache.version;
      }
    } else {
      Scheduler.log(`Suspend! [${text}]`);

      const thenable = {
        pings: [],
        then(resolve) {
          if (newRecord.status === 'pending') {
            thenable.pings.push(resolve);
          } else {
            Promise.resolve().then(() => resolve(newRecord.value));
          }
        },
      };

      const newRecord = {
        status: 'pending',
        value: thenable,
      };
      textCache.data.set(text, newRecord);

      throw thenable;
    }
  }

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  // function AsyncText({text, showVersion}) {
  //   const version = readText(text);
  //   const fullText = showVersion ? `${text} [v${version}]` : text;
  //   Scheduler.log(fullText);
  //   return text;
  // }

  function seedNextTextCache(text) {
    if (seededCache === null) {
      seededCache = createTextCache();
    }
    seededCache.resolve(text);
  }

  function resolveMostRecentTextCache(text) {
    if (caches.length === 0) {
      throw Error('Cache does not exist.');
    } else {
      // Resolve the most recently created cache. An older cache can by
      // resolved with `caches[index].resolve(text)`.
      caches[caches.length - 1].resolve(text);
    }
  }

  const resolveText = resolveMostRecentTextCache;

  // function rejectMostRecentTextCache(text, error) {
  //   if (caches.length === 0) {
  //     throw Error('Cache does not exist.');
  //   } else {
  //     // Resolve the most recently created cache. An older cache can by
  //     // resolved with `caches[index].reject(text, error)`.
  //     caches[caches.length - 1].reject(text, error);
  //   }
  // }

  it(
    'context change should prevent bailout of memoized component (useMemo -> ' +
      'no intermediate fiber)',
    async () => {
      const root = ReactNoop.createRoot();

      const Context = React.createContext(0);

      let setValue;
      function App() {
        const [value, _setValue] = useState(0);
        setValue = _setValue;

        // NOTE: It's an important part of this test that we're memoizing the
        // props of the Consumer component, as opposed to wrapping in an
        // additional memoized fiber, because the implementation propagates
        // context changes whenever a fiber bails out.
        const consumer = React.useMemo(() => <Consumer />, []);

        return <Context.Provider value={value}>{consumer}</Context.Provider>;
      }

      function Consumer() {
        const value = useContext(Context);
        // Even though Consumer is memoized, Consumer should re-render
        // DeepChild whenever the context value changes. Otherwise DeepChild
        // won't receive the new value.
        return <DeepChild value={value} />;
      }

      function DeepChild({value}) {
        return <Text text={value} />;
      }

      await act(() => {
        root.render(<App />);
      });
      assertLog([0]);
      expect(root).toMatchRenderedOutput('0');

      await act(() => {
        setValue(1);
      });
      assertLog([1]);
      expect(root).toMatchRenderedOutput('1');
    },
  );

  it('context change should prevent bailout of memoized component (memo HOC)', async () => {
    const root = ReactNoop.createRoot();

    const Context = React.createContext(0);

    let setValue;
    function App() {
      const [value, _setValue] = useState(0);
      setValue = _setValue;
      return (
        <Context.Provider value={value}>
          <Consumer />
        </Context.Provider>
      );
    }

    const Consumer = React.memo(() => {
      const value = useContext(Context);
      // Even though Consumer is memoized, Consumer should re-render
      // DeepChild whenever the context value changes. Otherwise DeepChild
      // won't receive the new value.
      return <DeepChild value={value} />;
    });

    function DeepChild({value}) {
      return <Text text={value} />;
    }

    await act(() => {
      root.render(<App />);
    });
    assertLog([0]);
    expect(root).toMatchRenderedOutput('0');

    await act(() => {
      setValue(1);
    });
    assertLog([1]);
    expect(root).toMatchRenderedOutput('1');
  });

  it('context change should prevent bailout of memoized component (PureComponent)', async () => {
    const root = ReactNoop.createRoot();

    const Context = React.createContext(0);

    let setValue;
    function App() {
      const [value, _setValue] = useState(0);
      setValue = _setValue;
      return (
        <Context.Provider value={value}>
          <Consumer />
        </Context.Provider>
      );
    }

    class Consumer extends React.PureComponent {
      static contextType = Context;
      render() {
        // Even though Consumer is memoized, Consumer should re-render
        // DeepChild whenever the context value changes. Otherwise DeepChild
        // won't receive the new value.
        return <DeepChild value={this.context} />;
      }
    }

    function DeepChild({value}) {
      return <Text text={value} />;
    }

    await act(() => {
      root.render(<App />);
    });
    assertLog([0]);
    expect(root).toMatchRenderedOutput('0');

    await act(() => {
      setValue(1);
    });
    assertLog([1]);
    expect(root).toMatchRenderedOutput('1');
  });

  it("context consumer bails out if context hasn't changed", async () => {
    const root = ReactNoop.createRoot();

    const Context = React.createContext(0);

    function App() {
      return (
        <Context.Provider value={0}>
          <Consumer />
        </Context.Provider>
      );
    }

    let setOtherValue;
    const Consumer = React.memo(() => {
      const value = useContext(Context);

      const [, _setOtherValue] = useState(0);
      setOtherValue = _setOtherValue;

      Scheduler.log('Consumer');

      return <Text text={value} />;
    });

    await act(() => {
      root.render(<App />);
    });
    assertLog(['Consumer', 0]);
    expect(root).toMatchRenderedOutput('0');

    await act(() => {
      // Intentionally calling setState to some other arbitrary value before
      // setting it back to the current one. That way an update is scheduled,
      // but we'll bail out during render when nothing has changed.
      setOtherValue(1);
      setOtherValue(0);
    });
    // NOTE: If this didn't yield anything, that indicates that we never visited
    // the consumer during the render phase, which probably means the eager
    // bailout mechanism kicked in. Because we're testing the _lazy_ bailout
    // mechanism, update this test to foil the _eager_ bailout, somehow. Perhaps
    // by switching to useReducer.
    assertLog(['Consumer']);
    expect(root).toMatchRenderedOutput('0');
  });

  // @gate enableLegacyCache
  it('context is propagated across retries', async () => {
    const root = ReactNoop.createRoot();

    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context.Provider value={value}>
          <Suspense fallback={<Text text="Loading..." />}>
            <Async />
          </Suspense>
          <Text text={value} />
        </Context.Provider>
      );
    }

    function Async() {
      const value = useContext(Context);
      readText(value);

      // When `readText` suspends, we haven't yet visited Indirection and all
      // of its children. They won't get rendered until a later retry.
      return <Indirection />;
    }

    const Indirection = React.memo(() => {
      // This child must always be consistent with the sibling Text component.
      return <DeepChild />;
    });

    function DeepChild() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    await seedNextTextCache('A');
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');

    await act(() => {
      // Intentionally not wrapping in startTransition, so that the fallback
      // the fallback displays despite this being a refresh.
      setContext('B');
    });
    assertLog([
      'Suspend! [B]',
      'Loading...',
      'B',
      // pre-warming
      'Suspend! [B]',
    ]);
    expect(root).toMatchRenderedOutput('Loading...B');

    await act(async () => {
      await resolveText('B');
    });
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('BB');
  });

  // @gate enableLegacyCache
  it('multiple contexts are propagated across retries', async () => {
    // Same as previous test, but with multiple context providers
    const root = ReactNoop.createRoot();

    const Context1 = React.createContext('A');
    const Context2 = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context1.Provider value={value}>
          <Context2.Provider value={value}>
            <Suspense fallback={<Text text="Loading..." />}>
              <Async />
            </Suspense>
            <Text text={value} />
          </Context2.Provider>
        </Context1.Provider>
      );
    }

    function Async() {
      const value = useContext(Context1);
      readText(value);

      // When `readText` suspends, we haven't yet visited Indirection and all
      // of its children. They won't get rendered until a later retry.
      return (
        <>
          <Indirection1 />
          <Indirection2 />
        </>
      );
    }

    const Indirection1 = React.memo(() => {
      // This child must always be consistent with the sibling Text component.
      return <DeepChild1 />;
    });

    const Indirection2 = React.memo(() => {
      // This child must always be consistent with the sibling Text component.
      return <DeepChild2 />;
    });

    function DeepChild1() {
      const value = useContext(Context1);
      return <Text text={value} />;
    }

    function DeepChild2() {
      const value = useContext(Context2);
      return <Text text={value} />;
    }

    await seedNextTextCache('A');
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A', 'A']);
    expect(root).toMatchRenderedOutput('AAA');

    await act(() => {
      // Intentionally not wrapping in startTransition, so that the fallback
      // the fallback displays despite this being a refresh.
      setContext('B');
    });
    assertLog([
      'Suspend! [B]',
      'Loading...',
      'B',
      // pre-warming
      'Suspend! [B]',
    ]);
    expect(root).toMatchRenderedOutput('Loading...B');

    await act(async () => {
      await resolveText('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('BBB');
  });

  // @gate enableLegacyCache && enableLegacyHidden
  it('context is propagated through offscreen trees', async () => {
    const LegacyHidden = React.unstable_LegacyHidden;

    const root = ReactNoop.createRoot();

    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context.Provider value={value}>
          <LegacyHidden mode="hidden">
            <Indirection />
          </LegacyHidden>
          <Text text={value} />
        </Context.Provider>
      );
    }

    const Indirection = React.memo(() => {
      // This child must always be consistent with the sibling Text component.
      return <DeepChild />;
    });

    function DeepChild() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    await seedNextTextCache('A');
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');

    await act(() => {
      setContext('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('BB');
  });

  // @gate enableLegacyCache && enableLegacyHidden
  it('multiple contexts are propagated across through offscreen trees', async () => {
    // Same as previous test, but with multiple context providers
    const LegacyHidden = React.unstable_LegacyHidden;

    const root = ReactNoop.createRoot();

    const Context1 = React.createContext('A');
    const Context2 = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context1.Provider value={value}>
          <Context2.Provider value={value}>
            <LegacyHidden mode="hidden">
              <Indirection1 />
              <Indirection2 />
            </LegacyHidden>
            <Text text={value} />
          </Context2.Provider>
        </Context1.Provider>
      );
    }

    const Indirection1 = React.memo(() => {
      // This child must always be consistent with the sibling Text component.
      return <DeepChild1 />;
    });

    const Indirection2 = React.memo(() => {
      // This child must always be consistent with the sibling Text component.
      return <DeepChild2 />;
    });

    function DeepChild1() {
      const value = useContext(Context1);
      return <Text text={value} />;
    }

    function DeepChild2() {
      const value = useContext(Context2);
      return <Text text={value} />;
    }

    await seedNextTextCache('A');
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A', 'A']);
    expect(root).toMatchRenderedOutput('AAA');

    await act(() => {
      setContext('B');
    });
    assertLog(['B', 'B', 'B']);
    expect(root).toMatchRenderedOutput('BBB');
  });

  // @gate enableSuspenseList
  it('contexts are propagated through SuspenseList', async () => {
    // This kinda tests an implementation detail. SuspenseList has an early
    // bailout that doesn't use `bailoutOnAlreadyFinishedWork`. It probably
    // should just use that function, though.
    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      const children = React.useMemo(
        () => (
          <SuspenseList revealOrder="forwards" tail="visible">
            <Child />
            <Child />
          </SuspenseList>
        ),
        [],
      );
      return <Context.Provider value={value}>{children}</Context.Provider>;
    }

    function Child() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');

    await act(() => {
      setContext('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('BB');
  });

  it('nested bailouts', async () => {
    // Lazy context propagation will stop propagating when it hits the first
    // match. If we bail out again inside that tree, we must resume propagating.

    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context.Provider value={value}>
          <ChildIndirection />
        </Context.Provider>
      );
    }

    const ChildIndirection = React.memo(() => {
      return <Child />;
    });

    function Child() {
      const value = useContext(Context);
      return (
        <>
          <Text text={value} />
          <DeepChildIndirection />
        </>
      );
    }

    const DeepChildIndirection = React.memo(() => {
      return <DeepChild />;
    });

    function DeepChild() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');

    await act(() => {
      setContext('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('BB');
  });

  // @gate enableLegacyCache
  it('nested bailouts across retries', async () => {
    // Lazy context propagation will stop propagating when it hits the first
    // match. If we bail out again inside that tree, we must resume propagating.

    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context.Provider value={value}>
          <Suspense fallback={<Text text="Loading..." />}>
            <Async value={value} />
          </Suspense>
        </Context.Provider>
      );
    }

    function Async({value}) {
      // When this suspends, we won't be able to visit its children during the
      // current render. So we must take extra care to propagate the context
      // change in such a way that they're aren't lost when we retry in a
      // later render.
      readText(value);
      return <Child value={value} />;
    }

    function Child() {
      const value = useContext(Context);
      return (
        <>
          <Text text={value} />
          <DeepChildIndirection />
        </>
      );
    }

    const DeepChildIndirection = React.memo(() => {
      return <DeepChild />;
    });

    function DeepChild() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await seedNextTextCache('A');
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');

    await act(() => {
      setContext('B');
    });
    assertLog([
      'Suspend! [B]',
      'Loading...',
      // pre-warming
      'Suspend! [B]',
    ]);
    expect(root).toMatchRenderedOutput('Loading...');

    await act(async () => {
      await resolveText('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('BB');
  });

  // @gate enableLegacyCache && enableLegacyHidden
  it('nested bailouts through offscreen trees', async () => {
    // Lazy context propagation will stop propagating when it hits the first
    // match. If we bail out again inside that tree, we must resume propagating.

    const LegacyHidden = React.unstable_LegacyHidden;

    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context.Provider value={value}>
          <LegacyHidden mode="hidden">
            <Child />
          </LegacyHidden>
        </Context.Provider>
      );
    }

    function Child() {
      const value = useContext(Context);
      return (
        <>
          <Text text={value} />
          <DeepChildIndirection />
        </>
      );
    }

    const DeepChildIndirection = React.memo(() => {
      return <DeepChild />;
    });

    function DeepChild() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');

    await act(() => {
      setContext('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('BB');
  });

  it('finds context consumers in multiple sibling branches', async () => {
    // This test confirms that when we find a matching context consumer during
    // propagation, we continue propagating to its sibling branches.

    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context.Provider value={value}>
          <Blah />
        </Context.Provider>
      );
    }

    const Blah = React.memo(() => {
      return (
        <>
          <Indirection />
          <Indirection />
        </>
      );
    });

    const Indirection = React.memo(() => {
      return <Child />;
    });

    function Child() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');

    await act(() => {
      setContext('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('BB');
  });

  it('regression: context change triggers retry of suspended Suspense boundary on initial mount', async () => {
    // Regression test for a bug where a context change above a suspended
    // Suspense boundary would fail to trigger a retry. When a Suspense
    // boundary suspends during initial mount, the primary children's fibers
    // are discarded because there is no current tree to preserve them. If
    // the suspended promise never resolves, the only way to retry is
    // something external — like a context change. Context propagation must
    // mark suspended Suspense boundaries for retry even though the consumer
    // fibers no longer exist in the tree.
    //
    // The Provider component owns the state update. The children are
    // passed in from above, so they are not re-created when the Provider
    // re-renders — this means the Suspense boundary bails out, exercising
    // the lazy context propagation path where the bug manifests.
    const Context = React.createContext(null);
    const neverResolvingPromise = new Promise(() => {});
    const resolvedThenable = {status: 'fulfilled', value: 'Result', then() {}};

    function Consumer() {
      return <Text text={use(use(Context))} />;
    }

    let setPromise;
    function Provider({children}) {
      const [promise, _setPromise] = useState(neverResolvingPromise);
      setPromise = _setPromise;
      return <Context.Provider value={promise}>{children}</Context.Provider>;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Provider>
          <Suspense fallback={<Text text="Loading" />}>
            <Consumer />
          </Suspense>
        </Provider>,
      );
    });
    assertLog(['Loading']);
    expect(root).toMatchRenderedOutput('Loading');

    await act(() => {
      setPromise(resolvedThenable);
    });
    assertLog(['Result']);
    expect(root).toMatchRenderedOutput('Result');
  });

  it('regression: context change triggers retry of suspended Suspense boundary on initial mount (nested)', async () => {
    // Same as above, but with an additional indirection component between
    // the provider and the Suspense boundary. This exercises the
    // propagateContextChanges walker path rather than the
    // propagateParentContextChanges path.
    const Context = React.createContext(null);
    const neverResolvingPromise = new Promise(() => {});
    const resolvedThenable = {status: 'fulfilled', value: 'Result', then() {}};

    function Consumer() {
      return <Text text={use(use(Context))} />;
    }

    function Indirection({children}) {
      Scheduler.log('Indirection');
      return children;
    }

    let setPromise;
    function Provider({children}) {
      const [promise, _setPromise] = useState(neverResolvingPromise);
      setPromise = _setPromise;
      return <Context.Provider value={promise}>{children}</Context.Provider>;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Provider>
          <Indirection>
            <Suspense fallback={<Text text="Loading" />}>
              <Consumer />
            </Suspense>
          </Indirection>
        </Provider>,
      );
    });
    assertLog(['Indirection', 'Loading']);
    expect(root).toMatchRenderedOutput('Loading');

    // Indirection should not re-render — only the Suspense boundary
    // should be retried.
    await act(() => {
      setPromise(resolvedThenable);
    });
    assertLog(['Result']);
    expect(root).toMatchRenderedOutput('Result');
  });

  // @gate enableLegacyCache
  it('context change propagates to Suspense fallback (memo boundary)', async () => {
    // When a context change occurs above a Suspense boundary that is currently
    // showing its fallback, the fallback's context consumers should re-render
    // with the updated value — even if there's a memo boundary between the
    // provider and the Suspense boundary that prevents the fallback element
    // references from changing.
    const root = ReactNoop.createRoot();
    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, _setValue] = useState('A');
      setContext = _setValue;
      return (
        <Context.Provider value={value}>
          <MemoizedWrapper />
          <Text text={value} />
        </Context.Provider>
      );
    }

    const MemoizedWrapper = React.memo(function MemoizedWrapper() {
      return (
        <Suspense fallback={<FallbackConsumer />}>
          <AsyncChild />
        </Suspense>
      );
    });

    function FallbackConsumer() {
      const value = useContext(Context);
      return <Text text={'Fallback: ' + value} />;
    }

    function AsyncChild() {
      readText('async');
      return <Text text="Content" />;
    }

    // Initial render — primary content suspends, fallback is shown
    await act(() => {
      root.render(<App />);
    });
    assertLog([
      'Suspend! [async]',
      'Fallback: A',
      'A',
      // pre-warming
      'Suspend! [async]',
    ]);
    expect(root).toMatchRenderedOutput('Fallback: AA');

    // Update context while still suspended. The fallback consumer should
    // re-render with the new value.
    await act(() => {
      setContext('B');
    });
    assertLog([
      // The Suspense boundary retries the primary children first
      'Suspend! [async]',
      'Fallback: B',
      'B',
      // pre-warming
      'Suspend! [async]',
    ]);
    expect(root).toMatchRenderedOutput('Fallback: BB');

    // Unsuspend. The primary content should render with the latest context.
    await act(async () => {
      await resolveText('async');
    });
    assertLog(['Content']);
    expect(root).toMatchRenderedOutput('ContentB');
  });

  it('context change while a fallback is showing reaches content that stays mounted', async () => {
    const Context = React.createContext('A');

    let setContext;
    function App({children}) {
      const [value, _setContext] = useState('A');
      setContext = _setContext;
      return <Context.Provider value={value}>{children}</Context.Provider>;
    }

    let resolve;
    const promise = new Promise(r => (resolve = r));
    let setIsLoading;
    function Data() {
      const [isLoading, _setIsLoading] = useState(false);
      setIsLoading = _setIsLoading;
      if (isLoading) {
        use(promise);
      }
      return <span prop="Data" />;
    }

    function Consumer() {
      const value = useContext(Context);
      return <span prop={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <App>
          <div>
            <Suspense fallback={<span prop="Loading" />}>
              <Data />
              <div>
                <Consumer />
              </div>
            </Suspense>
          </div>
        </App>,
      );
    });

    // The content is already mounted when it suspends. It stays mounted,
    // hidden, while the fallback shows.
    await act(() => setIsLoading(true));
    expect(root).toMatchRenderedOutput(
      <div>
        <span hidden={true} prop="Data" />
        <div hidden={true}>
          <span prop="A" />
        </div>
        <span prop="Loading" />
      </div>,
    );

    // Update context while the fallback is showing. The host element between
    // the boundary and the consumer has no work of its own.
    await act(() => setContext('B'));

    // Unsuspend. The consumer should render with the latest context.
    await act(() => resolve());
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="Data" />
        <div>
          <span prop="B" />
        </div>
      </div>,
    );
  });

  it('context change in the render that shows a fallback reaches content that stays mounted', async () => {
    const Context = React.createContext('A');

    let setContext;
    function App({children}) {
      const [value, _setContext] = useState('A');
      setContext = _setContext;
      return <Context.Provider value={value}>{children}</Context.Provider>;
    }

    let resolve;
    const promise = new Promise(r => (resolve = r));
    let setIsLoading;
    function Data() {
      const [isLoading, _setIsLoading] = useState(false);
      setIsLoading = _setIsLoading;
      if (isLoading) {
        use(promise);
      }
      return <span prop="Data" />;
    }

    function Consumer() {
      const value = useContext(Context);
      return <span prop={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <App>
          <div>
            <Suspense fallback={<span prop="Loading" />}>
              <Data />
              <div>
                <Consumer />
              </div>
            </Suspense>
          </div>
        </App>,
      );
    });

    // In one render, the context changes and the content suspends. The
    // render does not get to the consumer, which stays mounted, hidden.
    await act(() => {
      setContext('B');
      setIsLoading(true);
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <span hidden={true} prop="Data" />
        <div hidden={true}>
          <span prop="A" />
        </div>
        <span prop="Loading" />
      </div>,
    );

    // Unsuspend. The consumer should render with the latest context.
    await act(() => resolve());
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="Data" />
        <div>
          <span prop="B" />
        </div>
      </div>,
    );
  });

  it('context change while a fallback is showing reaches content that resumes in the same render', async () => {
    const Context = React.createContext('A');

    let setContext;
    function App({children}) {
      const [value, _setContext] = useState('A');
      setContext = _setContext;
      return <Context.Provider value={value}>{children}</Context.Provider>;
    }

    let resolve;
    const promise = new Promise(r => (resolve = r));
    let setIsLoading;
    function Data() {
      const [isLoading, _setIsLoading] = useState(false);
      setIsLoading = _setIsLoading;
      if (isLoading) {
        use(promise);
      }
      return <span prop="Data" />;
    }

    function Consumer() {
      const value = useContext(Context);
      return <span prop={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <App>
          <div>
            <Suspense fallback={<span prop="Loading" />}>
              <Data />
              <div>
                <Consumer />
              </div>
            </Suspense>
          </div>
        </App>,
      );
    });

    await act(() => setIsLoading(true));
    expect(root).toMatchRenderedOutput(
      <div>
        <span hidden={true} prop="Data" />
        <div hidden={true}>
          <span prop="A" />
        </div>
        <span prop="Loading" />
      </div>,
    );

    // The data arrives, and then the context changes. The render that
    // changes the context also shows the content again.
    await act(async () => {
      resolve();
      await promise;
      setContext('B');
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="Data" />
        <div>
          <span prop="B" />
        </div>
      </div>,
    );
  });

  it('context change reaches a consumer below another consumer in content that suspends', async () => {
    const Context = React.createContext('A');

    let setContext;
    function App({children}) {
      const [value, _setContext] = useState('A');
      setContext = _setContext;
      return <Context.Provider value={value}>{children}</Context.Provider>;
    }

    let resolve;
    const promise = new Promise(r => (resolve = r));
    function Data() {
      const value = useContext(Context);
      if (value === 'B') {
        use(promise);
      }
      return <span prop="Data" />;
    }

    function Outer({children}) {
      useContext(Context);
      return children;
    }

    function Inner() {
      const value = useContext(Context);
      return <span prop={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <App>
          <div>
            <Suspense fallback={<span prop="Loading" />}>
              <Data />
              <Outer>
                <div>
                  <Inner />
                </div>
              </Outer>
            </Suspense>
          </div>
        </App>,
      );
    });

    // The context change makes the content suspend. The render does not
    // get to the consumers after the component that suspended.
    await act(() => setContext('B'));
    expect(root).toMatchRenderedOutput(
      <div>
        <span hidden={true} prop="Data" />
        <div hidden={true}>
          <span prop="A" />
        </div>
        <span prop="Loading" />
      </div>,
    );

    // Unsuspend. The inner consumer should render with the latest context.
    await act(() => resolve());
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="Data" />
        <div>
          <span prop="B" />
        </div>
      </div>,
    );
  });

  it('context change reaches a consumer below another consumer in a hidden Activity', async () => {
    const Context = React.createContext('A');

    let setContext;
    function App({children}) {
      const [value, _setContext] = useState('A');
      setContext = _setContext;
      return <Context.Provider value={value}>{children}</Context.Provider>;
    }

    let setMode;
    function Toggle({children}) {
      const [mode, _setMode] = useState('hidden');
      setMode = _setMode;
      return <Activity mode={mode}>{children}</Activity>;
    }

    function Outer({children}) {
      useContext(Context);
      return children;
    }

    function Inner() {
      const value = useContext(Context);
      return <span prop={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <App>
          <div>
            <Toggle>
              <Outer>
                <div>
                  <Inner />
                </div>
              </Outer>
            </Toggle>
          </div>
        </App>,
      );
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <div hidden={true}>
          <span prop="A" />
        </div>
      </div>,
    );

    // Update context while the content is hidden.
    await act(() => setContext('B'));
    expect(root).toMatchRenderedOutput(
      <div>
        <div hidden={true}>
          <span prop="B" />
        </div>
      </div>,
    );

    await act(() => setMode('visible'));
    expect(root).toMatchRenderedOutput(
      <div>
        <div>
          <span prop="B" />
        </div>
      </div>,
    );
  });

  // The tests below cover the per-render cache of the parent context walk
  // (enableCachedParentContextWalk). They share one shape: a stateful
  // component re-renders a chain of plain Boxes, and the items below them are
  // created once by the test and passed down unchanged. So every item bails out
  // and walks up through the re-rendering Boxes, and later items reuse the walk
  // of earlier ones. When `boxesReadContext` is true, every Box reads an
  // unrelated context, so the walk passes fibers with NeedsPropagation.
  // Each test runs both ways, and must behave the same with the flag off.

  function createBoxes(boxesReadContext) {
    const Unrelated = React.createContext('unrelated');
    function Box({children}) {
      if (boxesReadContext) {
        useContext(Unrelated);
      }
      return children;
    }
    function Chain({depth, children}) {
      let tree = children;
      for (let i = 0; i < depth; i++) {
        tree = <Box>{tree}</Box>;
      }
      return tree;
    }
    return {Box, Chain};
  }

  function ContextText({id, context}) {
    const value = useContext(context);
    return <Text text={id + ':' + value} />;
  }

  describe.each([
    ['', false],
    [' (ancestors read context)', true],
  ])('parent walk cache%s', (_, boxesReadContext) => {
    it('gives every bailout exactly the providers that changed above it', async () => {
      const {Chain} = createBoxes(boxesReadContext);
      const ContextA = React.createContext('A0');
      const ContextB = React.createContext('B0');

      let setA;
      let setB;
      function Providers({children}) {
        const [a, _setA] = useState('A0');
        const [b, _setB] = useState('B0');
        setA = _setA;
        setB = _setB;
        return (
          <ContextA.Provider value={a}>
            <Chain depth={3}>
              <ContextB.Provider value={b}>
                <Chain depth={3}>{children}</Chain>
              </ContextB.Provider>
            </Chain>
          </ContextA.Provider>
        );
      }

      const items = (
        <>
          <ContextText id="1" context={ContextA} />
          <ContextText id="2" context={ContextB} />
          <span>
            <ContextText id="3" context={ContextA} />
            <ContextText id="4" context={ContextB} />
          </span>
          <ContextText id="5" context={ContextA} />
        </>
      );

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(<Providers>{items}</Providers>);
      });
      assertLog(['1:A0', '2:B0', '3:A0', '4:B0', '5:A0']);

      await act(() => {
        setA('A1');
      });
      assertLog(['1:A1', '3:A1', '5:A1']);

      await act(() => {
        setB('B1');
      });
      assertLog(['2:B1', '4:B1']);

      await act(() => {
        setA('A2');
        setB('B2');
      });
      assertLog(['1:A2', '2:B2', '3:A2', '4:B2', '5:A2']);
      expect(root).toMatchRenderedOutput(
        <>
          {'1:A2'}
          {'2:B2'}
          <span>3:A24:B2</span>
          {'5:A2'}
        </>,
      );
    });

    it('respects an inner provider of the same context', async () => {
      const {Chain} = createBoxes(boxesReadContext);
      const Context = React.createContext('none');

      let setOuter;
      let setInner;
      function Providers({outerItems, innerItems}) {
        const [outer, _setOuter] = useState('O0');
        const [inner, _setInner] = useState('I0');
        setOuter = _setOuter;
        setInner = _setInner;
        return (
          <Context.Provider value={outer}>
            <Chain depth={2}>
              {outerItems}
              <Context.Provider value={inner}>
                <Chain depth={2}>{innerItems}</Chain>
              </Context.Provider>
            </Chain>
          </Context.Provider>
        );
      }

      const outerItems = <ContextText id="outer" context={Context} />;
      const innerItems = (
        <>
          <ContextText id="inner1" context={Context} />
          <span>
            <ContextText id="inner2" context={Context} />
          </span>
        </>
      );

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(
          <Providers outerItems={outerItems} innerItems={innerItems} />,
        );
      });
      assertLog(['outer:O0', 'inner1:I0', 'inner2:I0']);

      await act(() => {
        setOuter('O1');
      });
      // The inner consumers read the inner provider, so they don't re-render.
      assertLog(['outer:O1']);

      await act(() => {
        setInner('I1');
      });
      assertLog(['inner1:I1', 'inner2:I1']);
      expect(root).toMatchRenderedOutput(
        <>
          {'outer:O1'}
          {'inner1:I1'}
          <span>{'inner2:I1'}</span>
        </>,
      );
    });

    it('reaches bailouts at many depths below a long chain', async () => {
      const {Box} = createBoxes(boxesReadContext);
      const Context = React.createContext(0);

      function Level({depth, slots}) {
        return (
          <Box>
            {slots[depth]}
            {depth + 1 < slots.length ? (
              <Level depth={depth + 1} slots={slots} />
            ) : null}
          </Box>
        );
      }

      let setValue;
      function Providers({slots}) {
        const [value, _setValue] = useState(0);
        setValue = _setValue;
        return (
          <Context.Provider value={value}>
            <Level depth={0} slots={slots} />
          </Context.Provider>
        );
      }

      const slots = [];
      const expectedIds = [];
      for (let i = 0; i < 12; i++) {
        if (i % 3 === 0) {
          slots.push(<ContextText id={'c' + i} context={Context} />);
          expectedIds.push('c' + i);
        } else {
          slots.push(<span>{'n' + i}</span>);
        }
      }

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(<Providers slots={slots} />);
      });
      assertLog(expectedIds.map(id => id + ':0'));

      await act(() => {
        setValue(1);
      });
      assertLog(expectedIds.map(id => id + ':1'));

      await act(() => {
        setValue(2);
      });
      assertLog(expectedIds.map(id => id + ':2'));
    });

    it('stays correct when a time-sliced render yields between bailouts', async () => {
      const {Chain} = createBoxes(boxesReadContext);
      const Context = React.createContext(0);

      function Logger({id, children}) {
        Scheduler.log(id);
        return children;
      }

      let setValue;
      function Providers({first, second}) {
        const [value, _setValue] = useState(0);
        setValue = _setValue;
        return (
          <Context.Provider value={value}>
            <Chain depth={2}>
              <Logger id="first">
                <Chain depth={2}>{first}</Chain>
              </Logger>
              <Logger id="second">
                <Chain depth={2}>{second}</Chain>
              </Logger>
            </Chain>
          </Context.Provider>
        );
      }

      // Wrapped in spans: a consumer finds its own change without walking, so
      // the walk runs on the spans that bail out above them.
      const first = (
        <>
          <span>
            <ContextText id="1" context={Context} />
          </span>
          <span>
            <ContextText id="2" context={Context} />
          </span>
        </>
      );
      const second = (
        <span>
          <ContextText id="3" context={Context} />
        </span>
      );

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(<Providers first={first} second={second} />);
      });
      assertLog(['first', '1:0', '2:0', 'second', '3:0']);

      await act(async () => {
        React.startTransition(() => {
          setValue(1);
        });
        // Yield after the first group, then finish the render.
        await waitFor(['first', '1:1', '2:1']);
        expect(root).toMatchRenderedOutput(
          <>
            <span>1:0</span>
            <span>2:0</span>
            <span>3:0</span>
          </>,
        );
      });
      assertLog(['second', '3:1']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>1:1</span>
          <span>2:1</span>
          <span>3:1</span>
        </>,
      );
    });

    it('does not carry walk results into a render that restarts', async () => {
      const {Chain} = createBoxes(boxesReadContext);
      const Context = React.createContext(0);

      function Logger({id, children}) {
        Scheduler.log(id);
        return children;
      }

      let setValue;
      function Providers({first, second}) {
        const [value, _setValue] = useState(0);
        setValue = _setValue;
        return (
          <Context.Provider value={value}>
            <Chain depth={2}>
              <Logger id="first">
                <Chain depth={2}>{first}</Chain>
              </Logger>
              <Logger id="second">
                <Chain depth={2}>{second}</Chain>
              </Logger>
            </Chain>
          </Context.Provider>
        );
      }

      const first = (
        <span>
          <ContextText id="1" context={Context} />
        </span>
      );
      const second = (
        <span>
          <ContextText id="2" context={Context} />
        </span>
      );

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(<Providers first={first} second={second} />);
      });
      assertLog(['first', '1:0', 'second', '2:0']);

      await act(async () => {
        React.startTransition(() => {
          setValue(1);
        });
        await waitFor(['first', '1:1']);
        // Interrupt with an urgent update to the same provider. The
        // interrupted render's walk results must not leak into the new one.
        ReactNoop.flushSync(() => {
          setValue(2);
        });
        assertLog(['first', '1:2', 'second', '2:2']);
      });
      expect(root).toMatchRenderedOutput(
        <>
          <span>1:2</span>
          <span>2:2</span>
        </>,
      );
    });

    // @gate enableLegacyCache
    it('stays correct after a sibling boundary suspends and unwinds', async () => {
      const {Chain} = createBoxes(boxesReadContext);
      const Context = React.createContext('A');

      function AsyncConsumer() {
        const value = useContext(Context);
        readText(value);
        return <Text text={'async:' + value} />;
      }

      let setValue;
      function Providers({before, async, after}) {
        const [value, _setValue] = useState('A');
        setValue = _setValue;
        return (
          <Context.Provider value={value}>
            <Chain depth={2}>
              <Chain depth={2}>{before}</Chain>
              <Suspense fallback={<Text text="Loading..." />}>
                <Chain depth={2}>{async}</Chain>
              </Suspense>
              <Chain depth={2}>{after}</Chain>
            </Chain>
          </Context.Provider>
        );
      }

      const before = <ContextText id="before" context={Context} />;
      const async = <AsyncConsumer />;
      const after = (
        <>
          <ContextText id="after1" context={Context} />
          <span>
            <ContextText id="after2" context={Context} />
          </span>
        </>
      );

      const root = ReactNoop.createRoot();
      await seedNextTextCache('A');
      await act(() => {
        root.render(<Providers before={before} async={async} after={after} />);
      });
      assertLog(['before:A', 'async:A', 'after1:A', 'after2:A']);

      await act(() => {
        setValue('B');
      });
      assertLog([
        'before:B',
        'Suspend! [B]',
        'Loading...',
        'after1:B',
        'after2:B',
        // pre-warming
        'Suspend! [B]',
      ]);

      await act(async () => {
        await resolveText('B');
      });
      assertLog(['async:B']);
      expect(root).toMatchRenderedOutput(
        <>
          {'before:B'}
          {'async:B'}
          {'after1:B'}
          <span>{'after2:B'}</span>
        </>,
      );
    });
  });

  it('keeps the two walk states apart below an ancestor that already propagated', async () => {
    // Outer bails out with no work below it, so it propagates the change
    // (setting DidPropagateContext) and marks Reader, the first consumer below
    // it. Middle bails out without propagating, because it now has work below.
    // - The spans below Reader walk past Reader, which read context in this
    //   render (NeedsPropagation), so they ignore Outer's flag and find the
    //   change. That's how the consumers inside them get updated.
    // - The sibling span stops at Outer and finds nothing.
    // Both walks pass through Middle, so Middle gets an entry in each state,
    // and the two entries differ.
    const Context = React.createContext(0);

    function Outer({children}) {
      return children;
    }
    function Reader({children}) {
      const value = useContext(Context);
      Scheduler.log('Reader:' + value);
      return children;
    }
    function Middle({readerItems, siblingItems}) {
      return (
        <>
          <Reader>{readerItems}</Reader>
          {siblingItems}
        </>
      );
    }
    let setValue;
    function Providers({children}) {
      const [value, _setValue] = useState(0);
      setValue = _setValue;
      return <Context.Provider value={value}>{children}</Context.Provider>;
    }

    const readerItems = (
      <>
        <span>
          <ContextText id="r1" context={Context} />
        </span>
        <span>
          <ContextText id="r2" context={Context} />
        </span>
      </>
    );
    const siblingItems = <span>sibling</span>;

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Providers>
          <Outer>
            <Middle readerItems={readerItems} siblingItems={siblingItems} />
          </Outer>
        </Providers>,
      );
    });
    assertLog(['Reader:0', 'r1:0', 'r2:0']);

    await act(() => {
      setValue(1);
    });
    assertLog(['Reader:1', 'r1:1', 'r2:1']);

    await act(() => {
      setValue(2);
    });
    assertLog(['Reader:2', 'r1:2', 'r2:2']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>r1:2</span>
        <span>r2:2</span>
        <span>sibling</span>
      </>,
    );
  });

  it('does not reuse parent context changes from a previous render', async () => {
    // Fibers are reused across renders (current and alternate swap), so any
    // memoized ancestor walk must not leak from one render into the next.
    const Context = React.createContext(0);

    function Consumer() {
      const value = useContext(Context);
      Scheduler.log('Consumer:' + value);
      return value;
    }

    // Bails out on every render, so it walks its ancestors each time. The
    // consumer is below it, so a stale walk result would re-render it.
    const Wrapper = React.memo(() => <Consumer />);

    const Counter = React.memo(({count}) => <Text text={'Count:' + count} />);

    let setValue;
    let setCount;
    function App() {
      const [value, _setValue] = useState(0);
      const [count, _setCount] = useState(0);
      setValue = _setValue;
      setCount = _setCount;
      return (
        <Context.Provider value={value}>
          <Wrapper />
          <Counter count={count} />
        </Context.Provider>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['Consumer:0', 'Count:0']);

    await act(() => {
      setValue(1);
    });
    assertLog(['Consumer:1']);

    // These renders don't change the context, so the consumer must bail out
    // even though the fibers it walked through are reused.
    await act(() => {
      setCount(1);
    });
    assertLog(['Count:1']);
    await act(() => {
      setCount(2);
    });
    assertLog(['Count:2']);
    expect(root).toMatchRenderedOutput('1Count:2');
  });
});
