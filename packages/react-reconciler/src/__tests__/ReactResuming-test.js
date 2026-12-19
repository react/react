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
    await waitForAll(['deferred:initial', 'A1', 'deferred:1']);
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
    await waitFor(['shouldThrow:true']);
    await waitFor(['throw']);
    // The component that already rendered has to see the new value, too.
    shouldThrow = false;
    await waitForAll(['shouldThrow:false', 'ok']);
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
});
