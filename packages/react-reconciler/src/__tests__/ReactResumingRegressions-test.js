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

// Cases that ReactResumingFuzz found, reduced and written out.

let React;
let ReactNoop;
let Scheduler;
let act;
let assertConsoleErrorDev;
let assertLog;
let waitFor;
let waitForAll;
let startTransition;
let useState;
let useEffect;

describe('ReactResumingRegressions', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    startTransition = React.startTransition;
    useState = React.useState;
    useEffect = React.useEffect;

    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    assertConsoleErrorDev = InternalTestUtils.assertConsoleErrorDev;
    assertLog = InternalTestUtils.assertLog;
    waitFor = InternalTestUtils.waitFor;
    waitForAll = InternalTestUtils.waitForAll;
  });

  it('does not include a waiting update in an urgent one to the same state', async () => {
    let setLog;
    let setCount;
    let setInput;
    function Counter() {
      const [count, _setCount] = useState(0);
      const [input, _setInput] = useState('');
      setCount = _setCount;
      setInput = _setInput;
      return `${count}${input}`;
    }
    function Page() {
      const [log, _setLog] = useState('');
      setLog = _setLog;
      Scheduler.log('Page:' + log);
      return (
        <>
          {log + ' '}
          <Counter />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Page />));
    assertLog(['Page:']);

    startTransition(() => {
      setLog(s => s + 'A');
      setCount(1);
    });
    // Commits the alternate of the page, so the transition works on the fiber
    // that it mounted with. That's the one that `setLog` knows.
    ReactNoop.flushSync(() => setInput('x'));
    await waitFor(['Page:A']);
    // That fiber belongs to the paused tree now, so this creates a third one.
    ReactNoop.flushSync(() => setInput('y'));
    // This has to render together with the first transition.
    startTransition(() => setCount(2));
    if (!gate(flags => flags.enableResumingInterruptedRenders)) {
      // So that starts over. It works on the second fiber.
      await waitFor(['Page:A']);
    }
    // Both fibers that `setLog` knows look like nothing is waiting.
    ReactNoop.flushSync(() => setLog(s => s + 'B'));
    assertLog(['Page:B']);
    expect(root).toMatchRenderedOutput('B 0y');
    await waitForAll(['Page:AB']);
    expect(root).toMatchRenderedOutput('AB 2y');
  });

  it('unmounts what was mounted while the deletion of its parent was paused', async () => {
    let setPage;
    let setShown;
    function Child() {
      useEffect(() => {
        Scheduler.log('mount');
        return () => Scheduler.log('unmount');
      }, []);
      return 'Child';
    }
    function Section() {
      const [shown, _setShown] = useState(false);
      setShown = _setShown;
      return shown ? <Child /> : null;
    }
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      Scheduler.log('Page' + page);
      return page === 0 ? (
        <div>
          <Section />
        </div>
      ) : (
        'empty'
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Page />));
    assertLog(['Page0']);

    // This deletes the section.
    startTransition(() => setPage(1));
    await waitFor(['Page1']);
    ReactNoop.flushSync(() => setShown(true));
    assertLog(['mount']);
    expect(root).toMatchRenderedOutput(<div>Child</div>);
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['unmount']
        : ['Page1', 'unmount'],
    );
    expect(root).toMatchRenderedOutput('empty');
  });

  it('continues with a sibling that got an update while the tree was paused', async () => {
    const set = {};
    function Item({name}) {
      const [value, setValue] = useState(0);
      set[name] = setValue;
      Scheduler.log(name + value);
      return <span prop={name + value} />;
    }
    function List() {
      return (
        <>
          <Item name="a" />
          <Item name="b" />
          <Item name="c" />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<List />));
    assertLog(['a0', 'b0', 'c0']);

    // The second part of an action renders together with the first.
    let finishAction;
    await act(() => {
      startTransition(async () => {
        set.b(1);
        await new Promise(resolve => (finishAction = resolve));
        startTransition(() => {
          set.a(1);
          set.c(1);
        });
      });
    });
    await act(() => finishAction());
    // Without resuming, some of these render twice.
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput(
      <>
        <span prop="a1" />
        <span prop="b1" />
        <span prop="c1" />
      </>,
    );
  });

  it('commits text that was finished before the pause if a sibling is replaced', async () => {
    let setCount;
    let setOther;
    function App() {
      const [count, _setCount] = useState(0);
      const [other, _setOther] = useState(0);
      setCount = _setCount;
      setOther = _setOther;
      Scheduler.log('App' + count);
      return (
        <div prop={other}>
          {'count: ' + count}
          <span key={count} />
          <Last />
          <Last />
        </div>
      );
    }
    function Last() {
      Scheduler.log('Last');
      return null;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['App0', 'Last', 'Last']);

    startTransition(() => setCount(1));
    await waitFor(['App1', 'Last']);
    ReactNoop.flushSync(() => setOther(1));
    assertLog(['App0', 'Last', 'Last']);
    await waitForAll(['App1', 'Last', 'Last']);
    expect(root).toMatchRenderedOutput(
      <div prop={1}>
        count: 1<span />
      </div>,
    );
  });

  it('keeps an update to a child of which the parent rendered in between', async () => {
    let setLog;
    let setCount;
    let setOther;
    function Child() {
      const [log, _setLog] = useState('');
      setLog = _setLog;
      Scheduler.log('Child:' + log);
      return <span prop={log} />;
    }
    const child = <Child />;
    function Parent() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      Scheduler.log('Parent' + count);
      return (
        <>
          <span prop={count} />
          {child}
          <Last />
        </>
      );
    }
    // So that there's something left to interrupt.
    function Last() {
      return null;
    }
    function Other() {
      const [other, _setOther] = useState(0);
      setOther = _setOther;
      return <span prop={other} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Parent />
          <Other />
        </>,
      ),
    );
    assertLog(['Parent0', 'Child:']);

    startTransition(() => {
      setLog(s => s + 'A');
      setCount(count => count + 10);
    });
    await waitFor(['Parent10', 'Child:A']);
    ReactNoop.flushSync(() => setCount(count => count + 1));
    ReactNoop.flushSync(() => setLog(s => s + 'B'));
    assertLog(['Parent1', 'Child:B']);
    // Continues, and is interrupted again before it gets to the child.
    await waitFor(['Parent11']);
    ReactNoop.flushSync(() => setOther(1));
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['Child:AB']
        : ['Parent11', 'Child:AB'],
    );
    expect(root).toMatchRenderedOutput(
      <>
        <span prop={11} />
        <span prop="AB" />
        <span prop={1} />
      </>,
    );
  });

  it('knows where a child is that was kept after it moved', async () => {
    let setOrder;
    let setA;
    function A() {
      const [value, _setValue] = useState(0);
      setA = _setValue;
      Scheduler.log('A' + value);
      return <span prop={'a' + value} />;
    }
    // So that there's something left to render after A.
    let setRest;
    function Rest() {
      const [value, _setValue] = useState(0);
      setRest = _setValue;
      Scheduler.log('Rest' + value);
      return null;
    }
    const items = {
      a: <A key="a" />,
      b: <span key="b" prop="b" />,
    };
    const rest = <Rest />;
    function List() {
      const [order, _setOrder] = useState('ab');
      setOrder = _setOrder;
      return (
        <>
          {Array.from(order, name => items[name])}
          {rest}
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<List />));
    assertLog(['A0', 'Rest0']);

    startTransition(() => {
      setA(1);
      setRest(1);
    });
    await waitFor(['A1']);
    // It's paused, so this isn't on the screen yet.
    expect(root).toMatchRenderedOutput(
      <>
        <span prop="a0" />
        <span prop="b" />
      </>,
    );
    ReactNoop.flushSync(() => setOrder('ba'));
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['Rest1']
        : ['A1', 'Rest1'],
    );
    expect(root).toMatchRenderedOutput(
      <>
        <span prop="b" />
        <span prop="a1" />
      </>,
    );
    ReactNoop.flushSync(() => setOrder('ab'));
    expect(root).toMatchRenderedOutput(
      <>
        <span prop="a1" />
        <span prop="b" />
      </>,
    );
  });

  it('creates a host node again if a context below it changed before it mounted', async () => {
    const Context = React.createContext(0);
    let setPage;
    let setValue;
    function Reader() {
      return <span prop={React.useContext(Context)} />;
    }
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return page === 0 ? null : (
        <>
          <div>
            <Reader />
          </div>
          <Last />
          <Last />
        </>
      );
    }
    function Last() {
      Scheduler.log('Last');
      return null;
    }
    const page = <Page />;
    function App() {
      const [value, _setValue] = useState(0);
      setValue = _setValue;
      return <Context value={value}>{page}</Context>;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));

    startTransition(() => setPage(1));
    await waitFor(['Last']);
    ReactNoop.flushSync(() => setValue(1));
    // This would report an error that was recovered from.
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['Last']
        : ['Last', 'Last'],
    );
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop={1} />
      </div>,
    );
  });

  it('renders a kept component again if a provider above it gets a new value', async () => {
    const Context = React.createContext('');
    let setItem;
    let setValue;
    const Reader = React.memo(() => {
      const value = React.useContext(Context);
      Scheduler.log('Reader' + value);
      return <span prop={value} />;
    });
    function Item() {
      const [item, _setItem] = useState(0);
      setItem = _setItem;
      Scheduler.log('Item' + item);
      return <span prop={item} />;
    }
    // One is a child of the provider, the other one is further down.
    const readers = [
      <Reader key="a" />,
      <div key="b">
        <Reader />
      </div>,
    ];
    function App() {
      const [value, _setValue] = useState(0);
      setValue = _setValue;
      Scheduler.log('App' + value);
      return (
        <Context value={value}>
          {readers}
          <Item />
        </Context>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['App0', 'Reader0', 'Reader0', 'Item0']);

    // Both parts of the action use the same lane, so the tree continues with a
    // new value.
    let continueAction;
    await act(() => {
      startTransition(async () => {
        setItem(1);
        await new Promise(resolve => (continueAction = resolve));
        startTransition(() => setValue(1));
      });
    });
    await act(() => continueAction());
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput(
      <>
        <span prop={1} />
        <div>
          <span prop={1} />
        </div>
        <span prop={1} />
      </>,
    );
  });

  it('deletes the current version of a component after the deletion was paused', async () => {
    let setSlow;
    let setOther;
    let setPage;
    let item;
    class Item extends React.Component {
      state = {count: 0};
      componentWillUnmount() {
        Scheduler.log('unmount' + this.state.count);
      }
      render() {
        item = this;
        return <span prop={this.state.count} />;
      }
    }
    function Slow() {
      const [slow, _setSlow] = useState(0);
      setSlow = _setSlow;
      Scheduler.log('Slow' + slow);
      return <Last />;
    }
    function Last() {
      Scheduler.log('Last');
      return null;
    }
    function Other() {
      const [other, _setOther] = useState(0);
      setOther = _setOther;
      return other;
    }
    function Page() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      Scheduler.log('Page' + page);
      return (
        <div>
          {page === 0 ? (
            <div>
              <Item />
            </div>
          ) : null}
          <Last />
          <Last />
        </div>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Slow />
          <Page />
          <Other />
        </>,
      ),
    );
    assertLog(['Slow0', 'Last', 'Page0', 'Last', 'Last']);

    // Commit once while something is paused, and once while nothing is.
    startTransition(() => setSlow(1));
    await waitFor(['Slow1']);
    ReactNoop.flushSync(() => item.setState({count: 1}));
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['Last']
        : ['Slow1', 'Last'],
    );
    ReactNoop.flushSync(() => item.setState({count: 2}));

    startTransition(() => setPage(1));
    await waitFor(['Page1', 'Last']);
    ReactNoop.flushSync(() => setOther(1));
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['Last', 'unmount2']
        : ['Page1', 'Last', 'Last', 'unmount2'],
    );
  });

  it('keeps a fallback that is still needed after a paused reveal continues', async () => {
    const pending = new Map();
    const resolved = new Set();
    function AsyncText({text}) {
      if (!resolved.has(text)) {
        if (!pending.has(text)) {
          let resolve;
          const promise = new Promise(r => (resolve = r));
          pending.set(text, {promise, resolve});
        }
        throw pending.get(text).promise;
      }
      return <span prop={text} />;
    }
    function resolveText(text) {
      resolved.add(text);
      pending.get(text).resolve();
    }
    function advance(ms) {
      Scheduler.unstable_advanceTime(ms);
      jest.advanceTimersByTime(ms);
    }
    let setCount;
    function Count() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      return <b prop={count} />;
    }
    function App() {
      return (
        <>
          <Count />
          <div>
            <React.Suspense fallback={<i prop="A" />}>
              <AsyncText text="A" />
            </React.Suspense>
          </div>
          <div>
            <React.Suspense fallback={<i prop="B" />}>
              <AsyncText text="B" />
            </React.Suspense>
          </div>
        </>
      );
    }
    const root = ReactNoop.createRoot();
    root.render(<App />);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput(
      <>
        <b prop={0} />
        <div>
          <i prop="A" />
        </div>
        <div>
          <i prop="B" />
        </div>
      </>,
    );

    // Both were tried again, and suspended again. This pauses that render. When
    // it continues, A is ready, but B still needs its fallback.
    ReactNoop.flushSync(() => setCount(1));
    resolved.add('A');
    await waitForAll([]);
    resolveText('A');
    await waitForAll([]);
    advance(1000);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput(
      <>
        <b prop={1} />
        <div>
          <span prop="A" />
        </div>
        <div>
          <i prop="B" />
        </div>
      </>,
    );
    resolveText('B');
    await waitForAll([]);
    advance(1000);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput(
      <>
        <b prop={1} />
        <div>
          <span prop="A" />
        </div>
        <div>
          <span prop="B" />
        </div>
      </>,
    );
  });

  it('keeps fallbacks if several roots try their boundaries again', async () => {
    const never = new Promise(() => {});
    function Never() {
      Scheduler.log('Never');
      throw never;
    }
    function App({name}) {
      return (
        <div>
          <React.Suspense fallback={<i prop={name + 1} />}>
            <Never />
          </React.Suspense>
          <React.Suspense fallback={<i prop={name + 2} />}>
            <p>
              <Never />
            </p>
          </React.Suspense>
        </div>
      );
    }
    const names = ['a', 'b', 'c', 'd'];
    const roots = names.map(() => ReactNoop.createRoot());
    roots.forEach((root, i) => root.render(<App name={names[i]} />));
    for (let step = 0; step < 20; step++) {
      await waitForAll([]).catch(() => {});
      Scheduler.unstable_clearLog();
      Scheduler.unstable_advanceTime(100);
      jest.advanceTimersByTime(100);
    }
    roots.forEach((root, i) => {
      expect(root).toMatchRenderedOutput(
        <div>
          <i prop={names[i] + 1} />
          <i prop={names[i] + 2} />
        </div>,
      );
    });
  });

  // @gate enableSuspenseList
  it('reveals all rows of a list after its finished retry was paused', async () => {
    const SuspenseList = React.unstable_SuspenseList || React.SuspenseList;
    const data = {};
    ['A', 'B'].forEach(name => {
      data[name] = {};
      data[name].promise = new Promise(resolve => {
        data[name].resolve = resolve;
      });
    });
    function Text({name}) {
      React.use(data[name].promise);
      return name;
    }
    let setInput;
    function Input() {
      const [input, _setInput] = useState('');
      setInput = _setInput;
      return `[${input}]`;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Input />
          <SuspenseList revealOrder="together">
            <React.Suspense fallback="a">
              <Text name="A" />
            </React.Suspense>
            <React.Suspense fallback="b">
              <Text name="B" />
            </React.Suspense>
          </SuspenseList>
        </>,
      ),
    );
    expect(root).toMatchRenderedOutput('[]ab');
    // This renders A, but B still has to load. So both keep their fallback.
    data.A.resolve();
    await waitForAll([]);
    ReactNoop.flushSync(() => setInput('x'));
    expect(root).toMatchRenderedOutput('[x]ab');
    await waitForAll([]);
    await act(() => data.B.resolve());
    expect(root).toMatchRenderedOutput('[x]AB');
  });

  // @gate __DEV__
  it('runs the effects of a new component twice in StrictMode after a pause', async () => {
    // Scheduler.log doesn't work while React runs them again.
    const effects = [];
    let setShow;
    let setInput;
    let resolve;
    const promise = new Promise(r => {
      resolve = r;
    });
    function Page() {
      React.use(promise);
      useEffect(() => {
        effects.push('mount');
        return () => effects.push('unmount');
      }, []);
      return 'Page';
    }
    function App() {
      const [show, _setShow] = useState(false);
      setShow = _setShow;
      return show ? <Page /> : 'Home';
    }
    function Input() {
      const [input, _setInput] = useState('');
      setInput = _setInput;
      return `[${input}]`;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <React.StrictMode>
          <Input />
          <App />
        </React.StrictMode>,
      ),
    );
    await act(() => startTransition(() => setShow(true)));
    await act(() => setInput('x'));
    expect(root).toMatchRenderedOutput('[x]Home');
    await act(() => resolve());
    expect(effects).toEqual(['mount', 'unmount', 'mount']);
    expect(root).toMatchRenderedOutput('[x]Page');
  });

  it('attaches the right ref if an urgent update changed which one', async () => {
    const refA = React.createRef();
    const refB = React.createRef();
    const Row = React.memo(
      function Row({text, ref}) {
        Scheduler.log(text);
        return <span ref={ref}>{text}</span>;
      },
      (prev, next) => prev.text === next.text,
    );
    let setApp;
    function App() {
      const [app, _setApp] = useState({page: 0, isFocused: false});
      setApp = _setApp;
      return (
        <>
          <Row
            text={'A' + app.page}
            ref={app.page === 1 && app.isFocused ? refB : refA}
          />
          <Row text={'B' + app.page} />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A0', 'B0']);
    startTransition(() => setApp(app => ({...app, page: 1})));
    await waitFor(['A1']);
    ReactNoop.flushSync(() => setApp(app => ({...app, isFocused: true})));
    await waitForAll(['A1', 'B1']);
    expect(refA.current).toBe(null);
    expect(refB.current).not.toBe(null);
  });

  // @gate !disableLegacyContext
  it('renders again if a legacy context changed', async () => {
    let setTheme;
    class Provider extends React.Component {
      state = {theme: 'light'};
      static childContextTypes = {theme() {}};
      getChildContext() {
        return {theme: this.state.theme};
      }
      render() {
        setTheme = theme => this.setState({theme});
        return this.props.children;
      }
    }
    class Themed extends React.Component {
      static contextTypes = {theme() {}};
      render() {
        Scheduler.log(this.context.theme);
        return this.context.theme;
      }
    }
    function Text({text}) {
      Scheduler.log(text);
      return text;
    }
    let setShow;
    function Page() {
      const [show, _setShow] = useState(false);
      setShow = _setShow;
      return show ? (
        <>
          <Themed />
          <Text text="A" />
        </>
      ) : null;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Provider>
          <Page />
        </Provider>,
      ),
    );
    assertConsoleErrorDev([
      'Provider uses the legacy childContextTypes API which will soon be removed. ' +
        'Use React.createContext() instead. (https://react.dev/link/legacy-context)' +
        '\n    in Provider (at **)',
    ]);
    startTransition(() => setShow(true));
    await waitFor(['light']);
    assertConsoleErrorDev([
      'Themed uses the legacy contextTypes API which will soon be removed. ' +
        'Use React.createContext() with static contextType instead. (https://react.dev/link/legacy-context)' +
        '\n    in Page (at **)',
    ]);
    ReactNoop.flushSync(() => setTheme('dark'));
    await waitForAll(['dark', 'A']);
    expect(root).toMatchRenderedOutput('darkA');
  });

  describe('with several paused renders or updates in between', () => {
    function createApp() {
      const app = {log: [], suspended: new Map()};
      app.Slow = function Slow({on, name, logs}) {
        if (logs) {
          Scheduler.log('Slow');
        }
        if (on && app.suspended.has(name)) {
          React.use(app.suspended.get(name).promise);
        }
        return null;
      };
      app.suspend = name => {
        const record = {};
        record.promise = new Promise(resolve => {
          record.resolve = resolve;
        });
        app.suspended.set(name, record);
        return record;
      };
      return app;
    }

    it('keeps the state of what is on the screen if only a context changed above', async () => {
      const Theme = React.createContext('');
      const {Slow} = createApp();
      let setTheme;
      let setPage;
      let setX;
      function M() {
        return <b>M</b>;
      }
      function X() {
        const [x, _setX] = useState('initial');
        setX = _setX;
        return <i>{x}</i>;
      }
      function App({children}) {
        const [theme, _setTheme] = useState('light');
        const [page, _setPage] = useState(0);
        setTheme = _setTheme;
        setPage = _setPage;
        return (
          <Theme value={theme}>
            <React.Suspense fallback={null}>{children}</React.Suspense>
            <Slow logs={true} />
            {page}
          </Theme>
        );
      }
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <App>
            <div>
              <M />
              <X />
            </div>
          </App>,
        ),
      );
      Scheduler.unstable_clearLog();
      startTransition(() => {
        setTheme('dark');
        setPage(1);
      });
      await waitFor(['Slow']);
      ReactNoop.flushSync(() => {
        setTheme('light');
        setX('updated');
      });
      Scheduler.unstable_clearLog();
      await act(() => {});
      Scheduler.unstable_clearLog();
      expect(root).toMatchRenderedOutput(
        <>
          <div>
            <b>M</b>
            <i>updated</i>
          </div>
          1
        </>,
      );
    });

    it('updates a consumer that had no work when the render was paused', async () => {
      const Context = React.createContext(false);
      const {Slow} = createApp();
      let setAdmin;
      let setEdit;
      let setItem;
      function Item() {
        const [item, _setItem] = useState(0);
        setItem = _setItem;
        return item;
      }
      function Reader() {
        return String(React.useContext(Context));
      }
      function App({children}) {
        const [admin, _setAdmin] = useState(false);
        const [edit, _setEdit] = useState(false);
        setAdmin = _setAdmin;
        setEdit = _setEdit;
        return (
          <Context value={admin && edit}>
            {children}
            <Slow logs={true} />
            <Slow logs={true} />
          </Context>
        );
      }
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <App>
            <div>
              <Item />
              <Reader />
            </div>
          </App>,
        ),
      );
      Scheduler.unstable_clearLog();
      startTransition(() => {
        setEdit(true);
        setItem(1);
      });
      await waitFor(['Slow']);
      ReactNoop.flushSync(() => setAdmin(true));
      Scheduler.unstable_clearLog();
      await act(() => {});
      Scheduler.unstable_clearLog();
      expect(root).toMatchRenderedOutput(<div>1true</div>);
    });

    it('renders an update that was made after its component was kept', async () => {
      const app = createApp();
      const {Slow} = app;
      let setA;
      let setB;
      let setD;
      function D() {
        const [d, _setD] = useState(0);
        setD = _setD;
        return <b>{d}</b>;
      }
      const d = <D />;
      const X = React.memo(function X({a, b}) {
        return (
          <div>
            {d}
            {a && <i />}
            {b && <u />}
          </div>
        );
      });
      function App() {
        const [a, _setA] = useState(false);
        const [b, _setB] = useState(false);
        setA = _setA;
        setB = _setB;
        return (
          <>
            <X a={a} b={b} />
            <React.Suspense fallback="Loading">
              <Slow on={a} name="a" />
            </React.Suspense>
            <React.Suspense fallback="Loading">
              <Slow on={b} name="b" />
            </React.Suspense>
            <Slow logs={true} />
            <Slow logs={true} />
          </>
        );
      }
      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      Scheduler.unstable_clearLog();
      const a = app.suspend('a');
      app.suspend('b');
      await act(() => startTransition(() => setA(true)));
      Scheduler.unstable_clearLog();
      await act(() => startTransition(() => setB(true)));
      Scheduler.unstable_clearLog();
      a.resolve();
      await a.promise;
      await waitFor(['Slow']);
      startTransition(() => setD(1));
      await act(() => {});
      Scheduler.unstable_clearLog();
      expect(root).toMatchRenderedOutput(
        <div>
          <b>1</b>
          <i />
        </div>,
      );
    });

    it('does not bring back an element that a paused render deleted', async () => {
      const app = createApp();
      const {Slow} = app;
      let setReversed;
      let setOn;
      let setOther;
      let setLast;
      function Below() {
        const [other, _setOther] = useState(0);
        setOther = _setOther;
        return <u>{other}</u>;
      }
      function X() {
        const [on, _setOn] = useState(false);
        setOn = _setOn;
        return (
          <>
            {on ? <i /> : <b />}
            <Below />
          </>
        );
      }
      const Item = React.memo(({name}) =>
        name === 'a' ? (
          <>
            <X />
            <s />
          </>
        ) : (
          <p />
        ),
      );
      function App() {
        const [reversed, _setReversed] = useState(false);
        const [last, _setLast] = useState(false);
        setReversed = _setReversed;
        setLast = _setLast;
        const names = reversed ? ['b', 'a'] : ['a', 'b'];
        return (
          <>
            <div>
              {names.map(name => (
                <Item key={name} name={name} />
              ))}
            </div>
            <React.Suspense fallback="Loading">
              <Slow on={reversed} name="first" />
            </React.Suspense>
            <React.Suspense fallback="Loading">
              <Slow on={last} name="last" />
            </React.Suspense>
          </>
        );
      }
      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      const first = app.suspend('first');
      app.suspend('last');
      await act(async () => {
        startTransition(() => {
          setReversed(true);
          setOn(true);
        });
        await null;
        startTransition(() => {
          setOther(1);
          setLast(true);
        });
      });
      await act(() => first.resolve());
      Scheduler.unstable_clearLog();
      expect(root).toMatchRenderedOutput(
        <div>
          <p />
          <i />
          <u>0</u>
          <s />
        </div>,
      );
    });

    it('mounts a component again that was deleted while a render was paused', async () => {
      const {Slow} = createApp();
      let setShow;
      let setTab;
      const compared = [];
      const Item = React.memo(
        function Item({id}) {
          return <b>{id}</b>;
        },
        (prev, next) => {
          compared.push(prev);
          return prev.id === next.id;
        },
      );
      function App() {
        const [show, _setShow] = useState(true);
        const [tab, _setTab] = useState('a');
        setShow = _setShow;
        setTab = _setTab;
        return (
          <div>
            {show || tab === 'b' ? <Item key="item" id={1} /> : null}
            <Slow logs={true} />
            <Slow logs={true} />
          </div>
        );
      }
      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      Scheduler.unstable_clearLog();
      startTransition(() => setTab('b'));
      await waitFor(['Slow']);
      await act(() => ReactNoop.flushSync(() => setShow(false)));
      Scheduler.unstable_clearLog();
      expect(compared).not.toContain(null);
      expect(root).toMatchRenderedOutput(
        <div>
          <b>1</b>
        </div>,
      );
    });

    it('compares an element with the props that it really has', async () => {
      const app = createApp();
      const {Slow} = app;
      let setOn;
      let setComp;
      let setOther;
      function Comp() {
        const [comp, _setComp] = useState(0);
        setComp = _setComp;
        return comp;
      }
      function Other() {
        const [, _setOther] = useState(0);
        setOther = _setOther;
        return null;
      }
      const child = (
        <section>
          <Comp />
        </section>
      );
      function P({on}) {
        return <div prop={on ? 'on' : 'off'}>{child}</div>;
      }
      function App() {
        const [on, _setOn] = useState(false);
        setOn = _setOn;
        return (
          <>
            <P on={on} />
            <React.Suspense fallback="Loading">
              <Slow on={on} name="on" />
            </React.Suspense>
            <Other />
          </>
        );
      }
      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      const on = app.suspend('on');
      await act(() => startTransition(() => setOn(true)));
      // There are 10 lanes for transitions. The last one uses the same again.
      for (let i = 1; i < 10; i++) {
        await act(() => startTransition(() => setOther(i)));
      }
      await act(() => startTransition(() => setComp(1)));
      await act(() => on.resolve());
      await act(() => setOn(false));
      Scheduler.unstable_clearLog();
      expect(root).toMatchRenderedOutput(
        <div prop="off">
          <section>1</section>
        </div>,
      );
    });
  });

  describe('when an effect updates a root that waits for its commit', () => {
    let first;
    let setOther;
    let log;
    // The other root is ready, but what's in it hasn't loaded.
    async function createRoots() {
      log = [];
      function Other() {
        const [other, _setOther] = useState(0);
        setOther = _setOther;
        return other;
      }
      const second = ReactNoop.createRoot();
      await act(() => second.render(<Other key="a" />));
      await act(() =>
        startTransition(() =>
          second.render([
            <Other key="a" />,
            <suspensey-thing key="b" src="A" timeout={100} />,
          ]),
        ),
      );
      expect(second).toMatchRenderedOutput('0');
      first = ReactNoop.createRoot();
    }

    // @gate enableSuspenseyImages
    it('still cleans up what was deleted', async () => {
      await createRoots();
      function Child() {
        useEffect(() => () => log.push('cleanup'), []);
        return null;
      }
      function Notifier({isShown}) {
        React.useLayoutEffect(() => {
          if (!isShown) {
            setOther(1);
          }
        }, [isShown]);
        return null;
      }
      const App = ({isShown}) => (
        <div>
          {isShown && <Child />}
          <Notifier isShown={isShown} />
        </div>
      );
      await act(() => first.render(<App isShown={true} />));
      await act(() => first.render(<App isShown={false} />));
      expect(log).toEqual(['cleanup']);
    });

    // @gate enableSuspenseyImages
    it('does not create what is next to a deleted component again', async () => {
      await createRoots();
      function Child() {
        useEffect(() => () => setOther(1), []);
        return null;
      }
      const App = ({isShown, count}) => (
        <div>
          {isShown && <Child />}
          <b />
          <i>{count}</i>
        </div>
      );
      await act(() => first.render(<App isShown={true} count={0} />));
      await act(() => first.render(<App isShown={false} count={0} />));
      await act(() => first.render(<App isShown={false} count={1} />));
      expect(first).toMatchRenderedOutput(
        <div>
          <b />
          <i>1</i>
        </div>,
      );
    });

    // @gate enableSuspenseyImages
    it('calls componentDidUpdate with the previous props', async () => {
      await createRoots();
      function Notifier({count}) {
        React.useLayoutEffect(() => {
          if (count === 1) {
            setOther(1);
          }
        }, [count]);
        return null;
      }
      class Counter extends React.Component {
        componentDidUpdate(previousProps) {
          log.push([previousProps.count, this.props.count]);
        }
        render() {
          return this.props.count;
        }
      }
      const App = ({count}) => (
        <>
          <Notifier count={count} />
          <Counter count={count} />
        </>
      );
      await act(() => first.render(<App count={0} />));
      await act(() => first.render(<App count={1} />));
      expect(log).toEqual([[0, 1]]);
    });
  });
});
