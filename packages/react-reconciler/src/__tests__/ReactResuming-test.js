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
let act;
let assertConsoleErrorDev;
let assertLog;
let waitFor;
let waitForAll;
let waitForPaint;
let ContinuousEventPriority;
let startTransition;
let useState;
let useEffect;
let useMemo;
let useRef;
let useContext;
let useReducer;
let useDeferredValue;
let useSyncExternalStore;
let use;
let memo;
let Suspense;
let Activity;

describe('ReactResuming', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    startTransition = React.startTransition;
    useState = React.useState;
    useEffect = React.useEffect;
    useMemo = React.useMemo;
    useRef = React.useRef;
    useContext = React.useContext;
    useReducer = React.useReducer;
    useDeferredValue = React.useDeferredValue;
    useSyncExternalStore = React.useSyncExternalStore;
    use = React.use;
    memo = React.memo;
    Suspense = React.Suspense;
    Activity = React.Activity;

    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    assertConsoleErrorDev = InternalTestUtils.assertConsoleErrorDev;
    assertLog = InternalTestUtils.assertLog;
    waitFor = InternalTestUtils.waitFor;
    waitForAll = InternalTestUtils.waitForAll;
    waitForPaint = InternalTestUtils.waitForPaint;
    ContinuousEventPriority =
      require('react-reconciler/constants').ContinuousEventPriority;
  });

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  // An input next to a page. Updating the input interrupts the page.
  let setInput;
  function Input() {
    const [value, _setInput] = useState('');
    setInput = _setInput;
    return `[${value}]`;
  }

  async function renderNextToInput(element) {
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Input />
          {element}
        </>,
      ),
    );
    return root;
  }

  it('adds to the state on the screen after another render had skipped it', async () => {
    let resolve;
    const promises = [null, new Promise(r => (resolve = r))];
    let setCount;
    let setData;
    function Data() {
      const [index, _setData] = useState(0);
      setData = _setData;
      return index === 0 ? 'old' : use(promises[index]);
    }
    function Counter() {
      const [count, _setCount] = useState('');
      setCount = _setCount;
      Scheduler.log('Counter' + count);
      return (
        <>
          <Text text={count} />
          <Data />
        </>
      );
    }
    let setTitle;
    function App() {
      const [title, _setTitle] = useState('a');
      setTitle = _setTitle;
      return (
        <>
          {title}
          <Counter />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();

    startTransition(() => setCount(c => c + '1'));
    await waitFor(['Counter1']);
    // This renders the counter without the transition, but suspends.
    ReactNoop.flushSync(() => {
      setData(1);
      setTitle('b');
    });
    assertLog(['Counter', '']);
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('a1old');

    ReactNoop.flushSync(() => setCount(c => c + '2'));
    Scheduler.unstable_clearLog();
    await act(() => resolve('new'));
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('b12new');
  });

  it('commits a class component with its own state after it was hidden', async () => {
    const {IdleEventPriority} = require('react-reconciler/constants');
    let resolve;
    const promises = [null, new Promise(r => (resolve = r))];
    let counter;
    const seen = [];
    class Counter extends React.Component {
      state = {count: 0};
      componentDidUpdate() {
        seen.push(this.state.count);
      }
      componentWillUnmount() {}
      render() {
        counter = this;
        return <Text text={'Count' + this.state.count} />;
      }
    }
    let setData;
    function Data({children}) {
      const [index, _setData] = useState(0);
      setData = _setData;
      if (index === 1) {
        use(promises[1]);
      }
      return children;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="loading">
          <Data>
            <Counter />
            <Text text="A" />
            <Text text="B" />
          </Data>
        </Suspense>,
      ),
    );
    Scheduler.unstable_clearLog();

    ReactNoop.unstable_runWithPriority(IdleEventPriority, () => {
      counter.setState({count: 1});
    });
    await waitFor(['Count1']);
    // This hides it, which sets the state of the instance to what's on the screen.
    ReactNoop.flushSync(() => setData(1));
    await act(() => resolve());
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('Count1AB');
    expect(seen).toEqual([1]);
  });

  // @gate enableResumingInterruptedRenders
  it('does not render finished components again after an interruption', async () => {
    let setPage;
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      Scheduler.log('Page' + page);
      return ['A', 'B', 'C', 'D'].map(name => (
        <Text key={name} text={name + page} />
      ));
    }
    const root = await renderNextToInput(<Page />);
    assertLog(['Page0', 'A0', 'B0', 'C0', 'D0']);

    startTransition(() => setPage(1));
    await waitFor(['Page1', 'A1', 'B1']);
    ReactNoop.flushSync(() => setInput('x'));
    expect(root).toMatchRenderedOutput('[x]A0B0C0D0');
    await waitFor(['C1']);
    ReactNoop.flushSync(() => setInput('xy'));
    expect(root).toMatchRenderedOutput('[xy]A0B0C0D0');
    await waitForAll(['D1']);
    expect(root).toMatchRenderedOutput('[xy]A1B1C1D1');
  });

  // @gate enableResumingInterruptedRenders
  it('keeps the state of components that were mounting', async () => {
    let setShow;
    const setCounts = {};
    function Counter({name}) {
      const [count, setCount] = useState(() => {
        Scheduler.log('init ' + name);
        return 0;
      });
      const id = useMemo(() => {
        Scheduler.log('memo ' + name);
        return name.toLowerCase();
      }, [name]);
      const ref = useRef(null);
      useEffect(() => {
        Scheduler.log('effect ' + name);
        ref.current = id;
        return () => Scheduler.log('cleanup ' + name);
      }, [name, id]);
      setCounts[name] = setCount;
      return <span prop={id}>{count}</span>;
    }
    function Page() {
      const [show, _setShow] = useState(false);
      setShow = _setShow;
      return show ? (
        <div>
          <Counter name="A" />
          <Counter name="B" />
        </div>
      ) : null;
    }
    const root = await renderNextToInput(<Page />);

    startTransition(() => setShow(true));
    await waitFor(['init A', 'memo A']);
    ReactNoop.flushSync(() => setInput('x'));
    await waitForAll(['init B', 'memo B', 'effect A', 'effect B']);
    expect(root).toMatchRenderedOutput(
      <>
        [x]
        <div>
          <span prop="a">0</span>
          <span prop="b">0</span>
        </div>
      </>,
    );

    // The state setter that the interrupted attempt created has to update the
    // component that ended up on the screen.
    await act(() => setCounts.A(1));
    assertLog([]);
    expect(root).toMatchRenderedOutput(
      <>
        [x]
        <div>
          <span prop="a">1</span>
          <span prop="b">0</span>
        </div>
      </>,
    );
    await act(() => setShow(false));
    assertLog(['cleanup A', 'cleanup B']);
  });

  // @gate enableResumingInterruptedRenders
  it('does not start over when data arrives', async () => {
    let setPage;
    let resolve;
    const data = new Promise(r => (resolve = r));
    function Data() {
      return <Text text={use(data)} />;
    }
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return (
        <>
          <Text text={'A' + page} />
          {page === 1 ? <Data /> : null}
          <Text text={'B' + page} />
        </>
      );
    }
    const root = await renderNextToInput(<Page />);
    assertLog(['A0', 'B0']);

    await act(() => startTransition(() => setPage(1)));
    assertLog(['A1', 'B1']);
    expect(root).toMatchRenderedOutput('[]A0B0');
    await act(() => resolve('data'));
    assertLog(['data']);
    expect(root).toMatchRenderedOutput('[]A1dataB1');
  });

  // @gate enableResumingInterruptedRenders
  it('keeps a promise that was created while mounting', async () => {
    let setShow;
    const resolvers = [];
    function Child({promise}) {
      return use(promise);
    }
    function Parent() {
      const [promise] = useState(() => {
        Scheduler.log('fetch');
        return new Promise(r => resolvers.push(r));
      });
      return <Child promise={promise} />;
    }
    function Page() {
      const [show, _setShow] = useState(false);
      setShow = _setShow;
      return show ? <Parent /> : 'old';
    }
    const root = await renderNextToInput(<Page />);

    await act(() => startTransition(() => setShow(true)));
    assertLog(['fetch']);
    expect(root).toMatchRenderedOutput('[]old');
    await act(() => resolvers[0]('new'));
    // Starting over would have created a promise that never resolves.
    assertLog([]);
    expect(root).toMatchRenderedOutput('[]new');
  });

  it('renders a component again if it was updated', async () => {
    const setCounts = {};
    let setPage;
    function Row({name, page}) {
      const [count, setCount] = useState(0);
      setCounts[name] = setCount;
      return <Text text={`${name}${page}:${count}`} />;
    }
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return ['A', 'B', 'C'].map(name => (
        <Row key={name} name={name} page={page} />
      ));
    }
    const root = await renderNextToInput(<Page />);
    assertLog(['A0:0', 'B0:0', 'C0:0']);

    startTransition(() => setPage(1));
    await waitFor(['A1:0', 'B1:0']);
    // An urgent update to a component that already finished.
    ReactNoop.flushSync(() => setCounts.A(c => c + 1));
    assertLog(['A0:1']);
    expect(root).toMatchRenderedOutput('[]A0:1B0:0C0:0');
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['A1:1', 'C1:0']
        : ['A1:1', 'B1:0', 'C1:0'],
    );
    expect(root).toMatchRenderedOutput('[]A1:1B1:0C1:0');
  });

  it('applies every update of the same transition', async () => {
    let setCount;
    let setOther;
    function Counter() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      return <Text text={'Count:' + count} />;
    }
    function Other() {
      const [other, _setOther] = useState(0);
      setOther = _setOther;
      return <Text text={' Other:' + other} />;
    }
    const root = await renderNextToInput(
      <>
        <Counter />
        <Other />
      </>,
    );
    assertLog(['Count:0', ' Other:0']);

    let finish;
    // Updates that are made while an action is pending share a lane.
    await act(() => {
      startTransition(async () => {
        setCount(c => c + 1);
        setOther(1);
        await new Promise(r => (finish = r));
      });
    });
    Scheduler.unstable_clearLog();
    await act(() => startTransition(() => setCount(c => c + 10)));
    Scheduler.unstable_clearLog();
    await act(() => finish());
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('[]Count:11 Other:1');
  });

  it('does not lose an urgent update to a parent of the interrupted work', async () => {
    let setShown;
    const setCounts = {};
    function Child({name}) {
      const [count, setCount] = useState(0);
      setCounts[name] = setCount;
      return <Text text={name + count} />;
    }
    function Parent() {
      const [shown, _setShown] = useState(true);
      setShown = _setShown;
      return shown ? (
        <>
          <Child name="A" />
          <Child name="B" />
        </>
      ) : (
        'hidden'
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Parent />));
    assertLog(['A0', 'B0']);
    // Update once, so that the state setters belong to fibers that the next
    // render works on.
    await act(() => {
      setCounts.A(1);
      setCounts.B(1);
    });
    assertLog(['A1', 'B1']);

    startTransition(() => {
      setCounts.A(2);
      setCounts.B(2);
    });
    await waitFor(['A2']);
    ReactNoop.unstable_runWithPriority(ContinuousEventPriority, () => {
      setShown(false);
    });
    await waitForPaint([]);
    expect(root).toMatchRenderedOutput('hidden');
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('hidden');
  });

  it('includes an urgent update that was made before the transition ones', async () => {
    let dispatch;
    let setPage;
    function Log() {
      const [log, _dispatch] = useReducer((s, a) => s + a, '');
      dispatch = _dispatch;
      return <Text text={'log:' + log} />;
    }
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return <Text text={' page:' + page} />;
    }
    const root = await renderNextToInput(
      <>
        <Log />
        <Page />
      </>,
    );
    assertLog(['log:', ' page:0']);

    startTransition(() => {
      dispatch('A');
      setPage(1);
    });
    await waitFor(['log:A']);
    ReactNoop.flushSync(() => dispatch('B'));
    assertLog(['log:B']);
    expect(root).toMatchRenderedOutput('[]log:B page:0');
    await waitForAll(['log:AB', ' page:1']);
    expect(root).toMatchRenderedOutput('[]log:AB page:1');
  });

  it('renders again if a context it read has changed', async () => {
    const Theme = React.createContext('light');
    let setTheme;
    let setPage;
    function Themed({name, page}) {
      return <Text text={`${name}${page}:${useContext(Theme)}`} />;
    }
    function Provider({children}) {
      const [theme, _setTheme] = useState('light');
      setTheme = _setTheme;
      return <Theme value={theme}>{children}</Theme>;
    }
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return (
        <>
          <Themed name="A" page={page} />
          {page === 1 ? <Themed name="New" page={page} /> : null}
          <Text text={'B' + page} />
          <Text text={'C' + page} />
        </>
      );
    }
    const root = await renderNextToInput(
      <Provider>
        <Page />
      </Provider>,
    );
    assertLog(['A0:light', 'B0', 'C0']);

    startTransition(() => setPage(1));
    await waitFor(['A1:light', 'New1:light', 'B1']);
    ReactNoop.flushSync(() => setTheme('dark'));
    assertLog(['A0:dark']);
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['A1:dark', 'New1:dark', 'C1']
        : ['A1:dark', 'New1:dark', 'B1', 'C1'],
    );
    expect(root).toMatchRenderedOutput('[]A1:darkNew1:darkB1C1');
  });

  // @gate enableResumingInterruptedRenders
  it('continues a memoized component inside of elements when their parent renders again', async () => {
    const Item = memo(({text}) => <Text text={text} />);
    const Page = memo(({page}) => {
      return (
        <p>
          {['A', 'B', 'C', 'D', 'E'].map(name => (
            <Item key={name} text={name + page} />
          ))}
        </p>
      );
    });
    let setState;
    function App() {
      const [state, _setState] = useState({input: '', page: 0});
      setState = _setState;
      return (
        <div>
          <b>{state.input}</b>
          <section>
            <Page page={state.page} />
          </section>
        </div>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A0', 'B0', 'C0', 'D0', 'E0']);
    startTransition(() => setState(s => ({...s, page: 1})));
    await waitFor(['A1', 'B1']);
    // Each of these renders everything around the page again.
    ReactNoop.flushSync(() => setState(s => ({...s, input: 'x'})));
    await waitFor(['C1']);
    ReactNoop.flushSync(() => setState(s => ({...s, input: 'xy'})));
    await waitFor(['D1']);
    ReactNoop.flushSync(() => setState(s => ({...s, input: 'xyz'})));
    await waitForAll(['E1']);
    expect(root).toMatchRenderedOutput(
      <div>
        <b>xyz</b>
        <section>
          <p>A1B1C1D1E1</p>
        </section>
      </div>,
    );
  });

  // @gate enableResumingInterruptedRenders
  it('continues a memoized component when its parent renders again', async () => {
    let setState;
    const Row = memo(function Row({text}) {
      return <Text text={text} />;
    });
    function App() {
      const [state, _setState] = useState({input: '', page: 0});
      setState = _setState;
      return (
        <>
          {`[${state.input}]`}
          <Row text={'A' + state.page} />
          <Row text={'B' + state.page} />
          <Row text={'C' + state.page} />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A0', 'B0', 'C0']);

    startTransition(() => setState(s => ({...s, page: 1})));
    await waitFor(['A1', 'B1']);
    ReactNoop.flushSync(() => setState(s => ({...s, input: 'x'})));
    expect(root).toMatchRenderedOutput('[x]A0B0C0');
    await waitForAll(['C1']);
    expect(root).toMatchRenderedOutput('[x]A1B1C1');
  });

  describe('when a parent of a page that is opening renders again', () => {
    // The app has urgent state above the page that a transition opens.
    let setApp;
    function createApp(Page) {
      return function App() {
        const [app, _setApp] = useState({input: '', page: 0});
        setApp = _setApp;
        return (
          <>
            {`[${app.input}]`}
            {app.page === 0 ? 'Home' : <Page />}
          </>
        );
      };
    }

    async function interruptAfter(Page, finished, remaining) {
      const App = createApp(Page);
      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      startTransition(() => setApp(app => ({...app, page: 1})));
      await waitFor(finished);
      ReactNoop.flushSync(() => setApp(app => ({...app, input: 'x'})));
      expect(root).toMatchRenderedOutput('[x]Home');
      await waitForAll(remaining);
      return root;
    }

    const names = ['A', 'B', 'C'];
    const mounts = {
      'keeps memoized components': Row => () =>
        names.map(name => <Row key={name} text={name} />),
      'keeps them without keys': Row => () => (
        <>
          <Row text="A" />
          <Row text="B" />
          <Row text="C" />
        </>
      ),
      'keeps them next to other children': Row => () => [
        'Header ',
        names.map(name => <Row key={name} text={name} />),
      ],
      'keeps them in Suspense': Row => () => (
        <Suspense fallback="Loading">
          {names.map(name => (
            <Row key={name} text={name} />
          ))}
        </Suspense>
      ),
      'keeps them in Activity': Row => () => (
        <Activity>
          {names.map(name => (
            <Row key={name} text={name} />
          ))}
        </Activity>
      ),
    };
    for (const description in mounts) {
      // @gate enableResumingInterruptedRenders
      it(`${description}`, async () => {
        const Row = memo(function Row({text}) {
          const [state] = useState(() => {
            Scheduler.log('init ' + text);
            return text;
          });
          return <Text text={state} />;
        });
        const root = await interruptAfter(
          mounts[description](Row),
          ['init A', 'A', 'init B', 'B'],
          ['init C', 'C'],
        );
        expect(root).toMatchRenderedOutput(
          description === 'keeps them next to other children'
            ? '[x]Header ABC'
            : '[x]ABC',
        );
      });
    }

    // @gate enableResumingInterruptedRenders
    it('only renders what is different', async () => {
      const Row = memo(Text);
      let setPrefix;
      const Prefix = React.createContext('');
      function Rows() {
        const prefix = useContext(Prefix);
        return names.map(name => (
          <Row key={name} text={name === 'B' ? prefix + name : name} />
        ));
      }
      function Provider({children}) {
        const [prefix, _setPrefix] = useState('');
        setPrefix = _setPrefix;
        return <Prefix value={prefix}>{children}</Prefix>;
      }
      const App = createApp(Rows);
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <Provider>
            <App />
          </Provider>,
        ),
      );
      startTransition(() => setApp(app => ({...app, page: 1})));
      await waitFor(['A', 'B']);
      ReactNoop.flushSync(() => setPrefix('new '));
      expect(root).toMatchRenderedOutput('[]Home');
      await waitForAll(['new B', 'C']);
      expect(root).toMatchRenderedOutput('[]Anew BC');
    });

    // @gate enableResumingInterruptedRenders
    it('keeps what is in elements that had finished', async () => {
      const Row = memo(Text);
      const Rows = () => (
        <>
          <div>
            <Row text="A" />
            <span>
              <Row text="B" />
            </span>
          </div>
          <Row text="C" />
          <Row text="D" />
        </>
      );
      const root = await interruptAfter(Rows, ['A', 'B', 'C'], ['D']);
      expect(root).toMatchRenderedOutput(
        <>
          [x]
          <div>
            A<span>B</span>
          </div>
          {'C'}
          {'D'}
        </>,
      );
    });

    // @gate enableResumingInterruptedRenders
    it('keeps elements that are the same as before', async () => {
      const content = (
        <div>
          <Text text="A" />
          <Text text="B" />
          <Text text="C" />
        </div>
      );
      const root = await interruptAfter(() => content, ['A', 'B'], ['C']);
      expect(root).toMatchRenderedOutput(
        <>
          [x]<div>ABC</div>
        </>,
      );
    });
  });

  it('renders again if an external store has changed', async () => {
    let value = 'v1';
    const listeners = new Set();
    let setPage;
    function Reader({page}) {
      const v = useSyncExternalStore(
        l => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        () => value,
      );
      return <Text text={`${v}:${page}`} />;
    }
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return (
        <>
          <Text text={'A' + page} />
          {page === 1 ? <Reader page={page} /> : null}
          <Text text={'B' + page} />
        </>
      );
    }
    const root = await renderNextToInput(<Page />);
    assertLog(['A0', 'B0']);

    startTransition(() => setPage(1));
    await waitFor(['A1', 'v1:1']);
    // Nothing subscribes yet, because the reader hasn't mounted.
    value = 'v2';
    ReactNoop.flushSync(() => setInput('x'));
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['v2:1', 'B1']
        : ['A1', 'v2:1', 'B1'],
    );
    expect(root).toMatchRenderedOutput('[x]A1v2:1B1');
  });

  // @gate enableResumingInterruptedRenders
  it('only renders what read a store if it changed before the commit', async () => {
    let value = 'A';
    const store = {
      subscribe: () => () => {},
      getSnapshot: () => value,
    };
    function StoreText() {
      const current = useSyncExternalStore(store.subscribe, store.getSnapshot);
      return <Text text={'Store ' + current} />;
    }
    function App() {
      return (
        <>
          <Text text="Before" />
          <StoreText />
          <Text text="Between" />
          <StoreText />
          <Text text="After" />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(async () => {
      startTransition(() => root.render(<App />));
      await waitFor(['Before', 'Store A', 'Between']);
      // Nothing is subscribed yet, so React only finds this out at the end.
      value = 'B';
    });
    assertLog(['Store B', 'After', 'Store B']);
    expect(root).toMatchRenderedOutput('BeforeStore BBetweenStore BAfter');
  });

  ['forwards', 'together', 'independent'].forEach(revealOrder => {
    // @gate enableSuspenseList && enableResumingInterruptedRenders
    it(`keeps finished rows of a SuspenseList (${revealOrder})`, async () => {
      let setPage;
      function Page() {
        const [page, _setPage] = useState(0);
        setPage = _setPage;
        return page === 0 ? null : (
          <React.unstable_SuspenseList
            revealOrder={revealOrder}
            tail={revealOrder === 'forwards' ? 'visible' : undefined}>
            {['a', 'b', 'c', 'd', 'e'].map(name => (
              <Suspense key={name} fallback="loading">
                <Text text={name} />
              </Suspense>
            ))}
          </React.unstable_SuspenseList>
        );
      }
      const root = await renderNextToInput(<Page />);
      startTransition(() => setPage(1));
      await waitFor(['a', 'b', 'c']);
      ReactNoop.flushSync(() => setInput('x'));
      await act(() => {});
      const rendered = Scheduler.unstable_clearLog();
      expect(rendered).not.toContain('a');
      expect(rendered).not.toContain('b');
      expect(root).toMatchRenderedOutput('[x]abcde');
    });
  });

  ['forwards', 'backwards'].forEach(revealOrder => {
    // @gate enableSuspenseList && enableResumingInterruptedRenders
    it(`keeps finished rows of a SuspenseList that shows fallbacks (${revealOrder})`, async () => {
      let resolve;
      const promise = new Promise(r => (resolve = r));
      function Data() {
        return use(promise);
      }
      let setPage;
      function Page() {
        const [page, _setPage] = useState(0);
        setPage = _setPage;
        return page === 0 ? null : (
          <>
            <React.unstable_SuspenseList
              revealOrder={revealOrder}
              tail="visible">
              {['a', 'b', 'c', 'd'].map(name => (
                <Suspense key={name} fallback={`(${name})`}>
                  <Text text={name} />
                  {name === 'c' ? <Data /> : null}
                </Suspense>
              ))}
            </React.unstable_SuspenseList>
            <Text text="|" />
            <Text text="after" />
          </>
        );
      }
      const root = await renderNextToInput(<Page />);
      startTransition(() => setPage(1));
      await waitFor(['a', 'b', 'c', '|']);
      ReactNoop.flushSync(() => setInput('x'));
      await waitForAll(['after']);
      expect(root).toMatchRenderedOutput(
        revealOrder === 'forwards' ? '[x]ab(c)(d)|after' : '[x](d)(c)ba|after',
      );
      await act(() => resolve('!'));
      assertLog(['d']);
      expect(root).toMatchRenderedOutput(
        revealOrder === 'forwards' ? '[x]abc!d|after' : '[x]dc!ba|after',
      );
    });
  });

  // @gate enableSuspenseList
  it('does not show finished rows of a SuspenseList before one that suspends now', async () => {
    const Context = React.createContext(false);
    const promise = new Promise(() => {});
    let setIsWaiting;
    function Provider({children}) {
      const [isWaiting, _setIsWaiting] = useState(false);
      setIsWaiting = _setIsWaiting;
      return <Context value={isWaiting}>{children}</Context>;
    }
    function First() {
      Scheduler.log('a');
      return useContext(Context) ? use(promise) : 'a';
    }
    let setPage;
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return page === 0 ? null : (
        <React.unstable_SuspenseList revealOrder="forwards" tail="visible">
          <Suspense fallback="(a)">
            <First />
          </Suspense>
          <Suspense fallback="(b)">
            <Text text="b" />
          </Suspense>
          <Suspense fallback="(c)">
            <Text text="c" />
          </Suspense>
        </React.unstable_SuspenseList>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Provider>
          <Page />
        </Provider>,
      ),
    );
    startTransition(() => setPage(1));
    await waitFor(['a', 'b', 'c']);
    ReactNoop.flushSync(() => setIsWaiting(true));
    await waitForAll(['a']);
    expect(root).toMatchRenderedOutput('(a)(b)(c)');
  });

  // Otherwise they're gone after a fallback, because they can only be read once.
  [1, 2, 3, 4].forEach(position => {
    it(`keeps children from an iterator (interrupted after ${position})`, async () => {
      // It warns about these.
      const consoleError = jest
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const Theme = React.createContext('light');
      let setTheme;
      function ThemeProvider({children}) {
        const [theme, _setTheme] = useState('light');
        setTheme = _setTheme;
        return <Theme value={theme}>{children}</Theme>;
      }
      let resolve;
      const data = new Promise(_resolve => (resolve = _resolve));
      function Data() {
        return use(data) + useContext(Theme);
      }
      let setPage;
      function Page() {
        const [page, _setPage] = useState(0);
        setPage = _setPage;
        if (page === 0) {
          return null;
        }
        const rows = new Map(
          ['a', 'b', 'c'].map(name => [
            name,
            <b key={name}>
              <Text text={name} />
            </b>,
          ]),
        );
        return (
          <Suspense fallback="loading">
            <Text text="before" />
            <ul title={useContext(Theme)}>{rows.values()}</ul>
            <Data />
          </Suspense>
        );
      }
      const root = await renderNextToInput(
        <ThemeProvider>
          <Page />
        </ThemeProvider>,
      );
      startTransition(() => setPage(1));
      Scheduler.unstable_flushNumberOfYields(position);
      ReactNoop.flushSync(() => setInput('x'));
      ReactNoop.flushSync(() => setTheme('dark'));
      Scheduler.unstable_clearLog();
      await act(() => {});
      Scheduler.unstable_clearLog();
      await act(() => resolve('data '));
      Scheduler.unstable_clearLog();
      consoleError.mockRestore();
      const list = root
        .getChildrenAsJSX()
        .props.children.find(child => child.type === 'ul');
      const rows = React.Children.map(
        list.props.children,
        row => row.props.children,
      );
      expect(rows || []).toEqual(
        gate(flags => flags.enableResumingInterruptedRenders)
          ? ['a', 'b', 'c']
          : [],
      );
    });
  });

  it('spawns the deferred render again', async () => {
    let setPage;
    function Deferred({page}) {
      const deferred = useDeferredValue(page, 'initial');
      return <Text text={'deferred:' + deferred} />;
    }
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return page === 1 ? (
        <>
          <Deferred page={page} />
          <Text text={'A' + page} />
        </>
      ) : null;
    }
    const root = await renderNextToInput(<Page />);

    startTransition(() => setPage(1));
    await waitFor(['deferred:initial']);
    ReactNoop.flushSync(() => setInput('x'));
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['A1', 'deferred:1']
        : ['deferred:initial', 'A1', 'deferred:1'],
    );
    expect(root).toMatchRenderedOutput('[x]deferred:1A1');
  });

  it('does not share state when the same element is rendered twice', async () => {
    let setShow;
    const setters = [];
    function Counter() {
      const [count, setCount] = useState(0);
      if (!setters.includes(setCount)) {
        setters.push(setCount);
      }
      Scheduler.log('Counter');
      return <span>{count}</span>;
    }
    const element = <Counter />;
    function Page() {
      const [show, _setShow] = useState(false);
      setShow = _setShow;
      return show ? [<p key="1">{element}</p>, <p key="2">{element}</p>] : null;
    }
    const root = await renderNextToInput(<Page />);

    startTransition(() => setShow(true));
    await waitFor(['Counter']);
    ReactNoop.flushSync(() => setInput('x'));
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['Counter']
        : ['Counter', 'Counter'],
    );
    await act(() => setters[setters.length - 1](1));
    assertLog(['Counter']);
    expect(root).toMatchRenderedOutput(
      <>
        [x]
        <p>
          <span>0</span>
        </p>
        <p>
          <span>1</span>
        </p>
      </>,
    );
  });

  it('starts over to recover from an error', async () => {
    let shouldThrow = true;
    let setPage;
    function Throws() {
      if (shouldThrow) {
        Scheduler.log('throw');
        // It's different the next time.
        shouldThrow = false;
        throw new Error('data race');
      }
      return <Text text="ok" />;
    }
    function Reads() {
      return <Text text={'shouldThrow:' + shouldThrow} />;
    }
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return page === 1 ? (
        <>
          <Reads />
          <Throws />
        </>
      ) : null;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Page />));

    startTransition(() => setPage(1));
    // The component that already rendered has to see the new value, too.
    await waitForAll(['shouldThrow:true', 'throw', 'shouldThrow:false', 'ok']);
    assertConsoleErrorDev([
      'Error: There was an error during concurrent rendering but React was able to recover by instead synchronously rendering the entire root.' +
        '\n    in <stack>',
    ]);
    expect(root).toMatchRenderedOutput('shouldThrow:falseok');
  });

  it('does not bring back work after its transition has finished', async () => {
    let setPage;
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return page % 2 === 1 ? (
        <>
          <Text text={'A' + page} />
          <Text text={'B' + page} />
        </>
      ) : (
        'empty'
      );
    }
    const root = await renderNextToInput(<Page />);

    startTransition(() => setPage(1));
    await waitFor(['A1']);
    // The transition is superseded before it finishes.
    ReactNoop.flushSync(() => setPage(2));
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('[]empty');
    startTransition(() => setPage(3));
    await waitForAll(['A3', 'B3']);
    expect(root).toMatchRenderedOutput('[]A3B3');
  });

  // @gate enableResumingInterruptedRenders
  it('continues inside of Suspense and Activity', async () => {
    let setPage;
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return page === 1 ? (
        <Suspense fallback="Loading">
          <Text text="A" />
          <Activity mode="visible">
            <Text text="B" />
            <Text text="C" />
          </Activity>
        </Suspense>
      ) : null;
    }
    const root = await renderNextToInput(<Page />);

    startTransition(() => setPage(1));
    await waitFor(['A', 'B']);
    ReactNoop.flushSync(() => setInput('x'));
    await waitForAll(['C']);
    expect(root).toMatchRenderedOutput('[x]ABC');
  });

  // @gate enableResumingInterruptedRenders
  it('is not held up by updates that keep coming', async () => {
    let setPage;
    let renders = 0;
    function Row({n}) {
      renders++;
      Scheduler.log('Row' + n);
      return n;
    }
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return page === 0
        ? null
        : Array.from({length: 10}, (_, n) => <Row key={n} n={n} />);
    }
    const root = await renderNextToInput(<Page />);

    startTransition(() => setPage(1));
    for (let n = 0; n < 10; n++) {
      await waitFor(['Row' + n]);
      ReactNoop.flushSync(() => setInput(n));
    }
    await waitForAll([]);
    expect(renders).toBe(10);
    expect(root).toMatchRenderedOutput('[9]0123456789');
  });

  describe('bugs of earlier implementations', () => {
    it('deletes what is current when a kept parent removes a child', async () => {
      let setPage;
      let setCount;
      function Counter() {
        const [count, _setCount] = useState(0);
        setCount = _setCount;
        useEffect(() => {
          Scheduler.log('mount ' + count);
          return () => Scheduler.log('unmount ' + count);
        }, [count]);
        return <span>{count}</span>;
      }
      function Page() {
        const [page, _setPage] = useState(0);
        setPage = _setPage;
        return (
          <>
            {page === 0 ? <Counter key="counter" /> : null}
            <Text key="A" text={'A' + page} />
            <Text key="B" text={'B' + page} />
          </>
        );
      }
      const root = await renderNextToInput(<Page />);
      assertLog(['A0', 'B0', 'mount 0']);

      startTransition(() => setPage(1));
      await waitFor(['A1']);
      // The paused tree has already decided to delete this component.
      ReactNoop.flushSync(() => setCount(1));
      assertLog(['unmount 0', 'mount 1']);
      expect(root).toMatchRenderedOutput(
        <>
          []
          <span>1</span>
          {'A0'}
          {'B0'}
        </>,
      );
      await waitForAll(
        gate(flags => flags.enableResumingInterruptedRenders)
          ? ['B1', 'unmount 1']
          : ['A1', 'B1', 'unmount 1'],
      );
      expect(root).toMatchRenderedOutput('[]A1B1');
    });

    it('mounts again if a context changed that only a new component reads', async () => {
      const Theme = React.createContext('light');
      let setTheme;
      let setPage;
      function New() {
        return <Text text={'new:' + useContext(Theme)} />;
      }
      function Provider({children}) {
        const [theme, _setTheme] = useState('light');
        setTheme = _setTheme;
        return <Theme value={theme}>{children}</Theme>;
      }
      function Page() {
        const [page, _setPage] = useState(0);
        setPage = _setPage;
        return page === 1 ? (
          <div>
            <New />
            <Text text="B" />
          </div>
        ) : null;
      }
      const root = await renderNextToInput(
        <Provider>
          <Page />
        </Provider>,
      );
      startTransition(() => setPage(1));
      await waitFor(['new:light']);
      ReactNoop.flushSync(() => setTheme('dark'));
      await act(() => {});
      Scheduler.unstable_clearLog();
      expect(root).toMatchRenderedOutput(
        <>
          []<div>new:darkB</div>
        </>,
      );
    });

    it('commits a class with its own props and state', async () => {
      let setPage;
      let setOther;
      let instance;
      class Class extends React.Component {
        state = {derived: null};
        static getDerivedStateFromProps(props) {
          return {derived: 'state' + props.page};
        }
        componentDidUpdate(prevProps, prevState) {
          Scheduler.log(
            `update ${prevProps.page}->${this.props.page} ` +
              `${prevState.derived}->${this.state.derived}`,
          );
        }
        render() {
          instance = this;
          return <Text text={'class' + this.props.page} />;
        }
      }
      function Page() {
        const [page, _setPage] = useState(0);
        const [other, _setOther] = useState(0);
        setPage = _setPage;
        setOther = _setOther;
        return (
          <>
            <Class page={page} other={other} />
            <Text text={'B' + page} />
          </>
        );
      }
      const root = await renderNextToInput(<Page />);
      assertLog(['class0', 'B0']);

      startTransition(() => setPage(1));
      await waitFor(['class1']);
      // Unrelated, so the class is kept.
      ReactNoop.flushSync(() => setInput('x'));
      await waitForAll(
        gate(flags => flags.enableResumingInterruptedRenders)
          ? ['B1', 'update 0->1 state0->state1']
          : ['class1', 'B1', 'update 0->1 state0->state1'],
      );
      expect(instance.props.page).toBe(1);

      startTransition(() => setPage(2));
      await waitFor(['class2']);
      // Renders the class again, with other props.
      ReactNoop.flushSync(() => setOther(1));
      assertLog(['class1', 'B1', 'update 1->1 state1->state1']);
      expect(instance.props.page).toBe(1);
      expect(instance.state.derived).toBe('state1');
      await waitForAll(['class2', 'B2', 'update 1->2 state1->state2']);
      expect(instance.props.page).toBe(2);
      expect(instance.state.derived).toBe('state2');
      expect(root).toMatchRenderedOutput('[x]class2B2');
    });

    it('does not bring back an interrupted update that was undone', async () => {
      const setLeaves = [];
      let setStep;
      function Leaf({n, step}) {
        const [active, setActive] = useState(false);
        Scheduler.log('render');
        setLeaves[n] = setActive;
        return `${step}${active ? '*' : ''} `;
      }
      function Branch({from, depth, step}) {
        const [own, setOwn] = useState(0);
        Scheduler.log('render');
        if (depth === 0) {
          setStep = setOwn;
        }
        const value = depth === 0 ? own : step;
        const size = 27 / 3 ** depth;
        return size === 1 ? (
          <Leaf n={from} step={value} />
        ) : (
          [0, 1, 2].map(i => (
            <Branch
              key={i}
              from={from + (i * size) / 3}
              depth={depth + 1}
              step={value}
            />
          ))
        );
      }
      const components = 40 + 27;
      // Interrupt after every third component.
      for (let n = 1; n < components; n += 3) {
        const root = ReactNoop.createRoot();
        await act(() => root.render(<Branch from={0} depth={0} />));
        assertLog(new Array(components).fill('render'));

        startTransition(() => setStep(1));
        await waitFor(new Array(n).fill('render'));
        ReactNoop.flushSync(() => setLeaves[17](true));
        assertLog(['render']);
        startTransition(() => setStep(0));
        await act(() => {});
        Scheduler.unstable_clearLog();
        const expected = Array.from({length: 27}, (_, leaf) =>
          leaf === 17 ? '0* ' : '0 ',
        ).join('');
        expect(root).toMatchRenderedOutput(expected);
      }
    });
  });

  describe('several updates', () => {
    // Two counters and an input. Remembers everything that was on the screen.
    async function setup() {
      const set = {};
      const screens = [];
      const values = {};
      function Counter({name}) {
        const [value, setValue] = useState('');
        set[name] = setValue;
        React.useLayoutEffect(() => {
          values[name] = value;
          if (name === 'C' || value !== '') {
            screens.push(JSON.stringify(values));
          }
        }, [name, value]);
        return <Text text={`${name}:${value} `} />;
      }
      const root = await renderNextToInput(
        <>
          <Counter name="A" />
          <Counter name="B" />
          <Counter name="C" />
        </>,
      );
      Scheduler.unstable_clearLog();
      const add = (name, letter) => set[name](v => v + letter);
      screens.length = 0;
      return {root, add, screens};
    }

    it('shows updates in the same lane together if one is made while paused', async () => {
      const {root, add, screens} = await setup();
      let setOther;
      function Other() {
        const [other, _setOther] = useState(0);
        setOther = _setOther;
        return other;
      }
      const otherRoot = ReactNoop.createRoot();
      await act(() => otherRoot.render(<Other />));

      startTransition(() => {
        add('A', '1');
        add('B', '1');
        add('C', '1');
      });
      await waitFor(['A:1 ']);
      ReactNoop.flushSync(() => setInput('x'));

      // There are 10 lanes for transitions, and they are reused in order. Go
      // through all the others, so that the next one is in the paused lane.
      for (let i = 0; i < 9; i++) {
        startTransition(() => setOther(i));
        await null;
      }
      startTransition(() => add('A', '2'));
      await act(() => {});
      Scheduler.unstable_clearLog();
      expect(root).toMatchRenderedOutput('[x]A:12 B:1 C:1 ');
      expect(screens.filter(screen => screen.includes('"A":"1"'))).toEqual([]);
    });

    it('keeps the order of updates to the same state', async () => {
      const {root, add} = await setup();
      startTransition(() => {
        add('A', '1');
        add('B', '1');
      });
      await waitFor(['A:1 ']);
      ReactNoop.flushSync(() => add('A', '2'));
      startTransition(() => add('A', '3'));
      ReactNoop.flushSync(() => add('A', '4'));
      Scheduler.unstable_clearLog();
      expect(root).toMatchRenderedOutput('[]A:24 B: C: ');
      await act(() => {});
      Scheduler.unstable_clearLog();
      expect(root).toMatchRenderedOutput('[]A:1234 B:1 C: ');
    });

    it('finishes several transitions that interrupt each other', async () => {
      const {root, add} = await setup();
      startTransition(() => {
        add('A', '1');
        add('B', '1');
      });
      await waitFor(['A:1 ']);
      ReactNoop.flushSync(() => setInput('x'));
      await null;
      startTransition(() => {
        add('B', '2');
        add('C', '2');
      });
      ReactNoop.flushSync(() => add('C', '3'));
      await null;
      startTransition(() => add('A', '4'));
      ReactNoop.flushSync(() => setInput('xy'));
      Scheduler.unstable_clearLog();
      await act(() => {});
      Scheduler.unstable_clearLog();
      expect(root).toMatchRenderedOutput('[xy]A:14 B:12 C:23 ');
    });
  });

  describe('several paused transitions', () => {
    // Pages with their own state. Each logs when one of its rows renders.
    async function setup(names) {
      const set = {};
      function Row({text}) {
        return <Text text={text} />;
      }
      function Page({name}) {
        const [page, setPage] = useState(0);
        set[name] = setPage;
        return [1, 2, 3].map(n => (
          <Row key={n} text={`${name}${n}:${page} `} />
        ));
      }
      const root = await renderNextToInput(
        names.map(name => (
          <div key={name}>
            <Page name={name} />
          </div>
        )),
      );
      Scheduler.unstable_clearLog();
      return {root, set};
    }

    // @gate enableResumingInterruptedRenders
    it('continues each of them', async () => {
      const {root, set} = await setup(['A', 'B', 'C']);
      const rendered = [];
      const collect = () => rendered.push(...Scheduler.unstable_clearLog());
      startTransition(() => set.A(1));
      await waitFor(['A1:1 ']);
      rendered.push('A1:1 ');
      // Interrupted by an urgent update, then by other transitions.
      ReactNoop.flushSync(() => setInput('x'));
      startTransition(() => set.B(1));
      await null;
      startTransition(() => set.C(1));
      await waitFor(['A2:1 ']);
      rendered.push('A2:1 ');
      ReactNoop.flushSync(() => setInput('xy'));
      await waitFor(['A3:1 ', 'B1:1 ']);
      rendered.push('A3:1 ', 'B1:1 ');
      ReactNoop.flushSync(() => setInput('xyz'));
      await waitFor(['B2:1 ', 'B3:1 ', 'C1:1 ']);
      rendered.push('B2:1 ', 'B3:1 ', 'C1:1 ');
      ReactNoop.flushSync(() => setInput('done'));
      await waitForAll(['C2:1 ', 'C3:1 ']);
      collect();
      expect(root.getChildrenAsJSX()).toEqual(
        <>
          [done]
          <div>A1:1 A2:1 A3:1 </div>
          <div>B1:1 B2:1 B3:1 </div>
          <div>C1:1 C2:1 C3:1 </div>
        </>,
      );
    });

    // @gate enableResumingInterruptedRenders
    it('keeps two unfinished transitions at the same time', async () => {
      const {set} = await setup(['A', 'B']);
      // Go through the lanes, so that the next transition is in the last one
      // and the one after that starts over at the first, which goes first.
      let setOther;
      const other = ReactNoop.createRoot();
      function Other() {
        const [, _setOther] = useState(0);
        setOther = _setOther;
        return null;
      }
      await act(() => other.render(<Other />));
      const transitionLanes = 10;
      let paused = null;
      for (let i = 0; i < transitionLanes && paused === null; i++) {
        await act(() => startTransition(() => setOther(i)));
        // Try A in this lane and B in the next.
        startTransition(() => set.A(v => v + 1));
        await waitFor([`A1:${i + 1} `]);
        startTransition(() => set.B(v => v + 1));
        await null;
        const log = [];
        while (log.length < 5) {
          await waitFor([]);
          Scheduler.unstable_flushNumberOfYields(1);
          log.push(...Scheduler.unstable_clearLog());
          if (log.length === 1 && log[0].startsWith('B')) {
            // Now both are unfinished. Pause them both.
            ReactNoop.flushSync(() => setInput('x'));
            expect(Scheduler.unstable_clearLog()).toEqual([]);
          }
        }
        if (log[0].startsWith('B')) {
          paused = log;
        } else {
          await act(() => {});
          Scheduler.unstable_clearLog();
        }
      }
      // B went first. Neither of them rendered its first row again.
      expect(paused).not.toBe(null);
      expect(paused.map(text => text.slice(0, 2))).toEqual([
        'B1',
        'B2',
        'B3',
        'A2',
        'A3',
      ]);
    });
  });

  describe('cache and stores', () => {
    // @gate !disableClientCache
    it('uses the same cached values after a pause', async () => {
      const load = React.cache(key => {
        Scheduler.log('load ' + key);
        return {key};
      });
      const seen = [];
      let setPage;
      function Reader({name, page}) {
        const value = load('page' + page);
        seen.push(value);
        return <Text text={name + value.key} />;
      }
      function Urgent() {
        const [count, setCount] = useState(0);
        setInput = setCount;
        // In another lane, so it has its own cache.
        load('urgent' + count);
        return count;
      }
      function Page() {
        const [page, _setPage] = useState(0);
        setPage = _setPage;
        return ['A', 'B', 'C'].map(name => (
          <Reader key={name} name={name} page={page} />
        ));
      }
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <>
            <Urgent />
            <Page />
          </>,
        ),
      );
      Scheduler.unstable_clearLog();
      seen.length = 0;

      startTransition(() => setPage(1));
      await waitFor(['load page1', 'Apage1']);
      ReactNoop.flushSync(() => setInput(1));
      assertLog(['load urgent1']);
      await waitFor(
        gate(flags => flags.enableResumingInterruptedRenders)
          ? ['Bpage1']
          : ['Apage1', 'Bpage1'],
      );
      ReactNoop.flushSync(() => setInput(2));
      assertLog(['load urgent2']);
      // It's never loaded again.
      await waitForAll(
        gate(flags => flags.enableResumingInterruptedRenders)
          ? ['Cpage1']
          : ['Apage1', 'Bpage1', 'Cpage1'],
      );
      expect(new Set(seen).size).toBe(1);
      expect(root).toMatchRenderedOutput('2Apage1Bpage1Cpage1');
    });

    [false, true].forEach(expires => {
      it(`never shows an outdated store value${expires ? ' if the transition expires' : ''}`, async () => {
        let value = 'old';
        const subscribe = () => () => {};
        const shown = [];
        let setPage;
        function Reader({name}) {
          const current = useSyncExternalStore(subscribe, () => value);
          React.useLayoutEffect(() => {
            shown.push(name + current);
          });
          return <Text text={name + current} />;
        }
        function Page() {
          const [page, _setPage] = useState(0);
          setPage = _setPage;
          return page === 1
            ? ['A', 'B', 'C'].map(name => <Reader key={name} name={name} />)
            : null;
        }
        const root = await renderNextToInput(<Page />);

        startTransition(() => setPage(1));
        await waitFor(['Aold']);
        ReactNoop.flushSync(() => setInput('x'));
        // Nothing is subscribed yet, so React isn't told.
        value = 'new';
        if (expires) {
          Scheduler.unstable_advanceTime(10000);
        }
        await act(() => {});
        Scheduler.unstable_clearLog();
        expect(root).toMatchRenderedOutput('[x]AnewBnewCnew');
        expect(shown).toEqual(['Anew', 'Bnew', 'Cnew']);
      });
    });
  });
});
