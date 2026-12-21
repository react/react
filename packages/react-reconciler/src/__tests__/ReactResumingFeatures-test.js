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
let assertLog;
let waitFor;
let waitForAll;
let startTransition;
let useState;
let Suspense;

// Features that the randomized test doesn't cover, when a transition that uses
// them is interrupted.
describe('ReactResumingFeatures', () => {
  let set;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({startTransition, useState, Suspense} = React);
    ({act, assertLog, waitFor, waitForAll} = require('internal-test-utils'));
    set = {};
  });

  const isResuming = () => gate(f => f.enableResumingInterruptedRenders);

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  function Input() {
    const [value, setValue] = useState('');
    set.input = setValue;
    return `[${value}]`;
  }

  // Renders nothing until the page is opened in a transition.
  async function setup(renderPage) {
    function Page() {
      const [page, setPage] = useState(0);
      set.page = setPage;
      return page === 0 ? null : renderPage(page);
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Input />
          <Page />
        </>,
      ),
    );
    Scheduler.unstable_clearLog();
    return root;
  }

  it('continues inside of a portal', async () => {
    const container = {rootID: 'portal', children: [], pendingChildren: []};
    const root = await setup(() => (
      <>
        {ReactNoop.createPortal(
          <>
            <Text text="A" />
            <Text text="B" />
          </>,
          container,
          null,
        )}
        <Text text="C" />
      </>
    ));
    startTransition(() => set.page(1));
    await waitFor(['A']);
    ReactNoop.flushSync(() => set.input('x'));
    await waitForAll(isResuming() ? ['B', 'C'] : ['A', 'B', 'C']);
    expect(root).toMatchRenderedOutput('[x]C');
    expect(container.children.map(child => child.text)).toEqual(['A', 'B']);
  });

  it('lets an error boundary handle an error after a pause', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error !== null ? (
          <Text text={'Caught: ' + this.state.error.message} />
        ) : (
          this.props.children
        );
      }
    }
    function Throws() {
      Scheduler.log('throw');
      throw new Error('Oops');
    }
    const root = await setup(() => (
      <>
        <Text text="A" />
        <ErrorBoundary>
          <Text text="B" />
          <Throws />
        </ErrorBoundary>
        <Text text="C" />
      </>
    ));
    startTransition(() => set.page(1));
    await waitFor(['A', 'B']);
    ReactNoop.flushSync(() => set.input('x'));
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('[x]ACaught: OopsC');
    // It still works after that.
    ReactNoop.flushSync(() => set.input('xy'));
    expect(root).toMatchRenderedOutput('[xy]ACaught: OopsC');
  });

  it('keeps ids unique', async () => {
    const ids = [];
    function Id() {
      const id = React.useId();
      Scheduler.log('Id');
      React.useLayoutEffect(() => {
        ids.push(id);
      }, [id]);
      return null;
    }
    await setup(() => [1, 2, 3, 4].map(key => <Id key={key} />));
    startTransition(() => set.page(1));
    await waitFor(['Id', 'Id']);
    ReactNoop.flushSync(() => set.input('x'));
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(ids.length).toBe(4);
    expect(new Set(ids).size).toBe(4);
  });

  it('uses the latest function in an effect event', async () => {
    const seen = [];
    function Component({page}) {
      const onEffect = React.useEffectEvent(() => seen.push(page));
      React.useEffect(() => {
        onEffect();
      }, [page]);
      return <Text text={'page' + page} />;
    }
    await setup(page => (
      <>
        <Component page={page} />
        <Text text={'rest' + page} />
      </>
    ));
    for (let page = 1; page <= 3; page++) {
      startTransition(() => set.page(page));
      await waitFor(['page' + page]);
      ReactNoop.flushSync(() => set.input('x' + page));
      await act(() => {});
      Scheduler.unstable_clearLog();
    }
    expect(seen).toEqual([1, 2, 3]);
  });

  it('continues after a lazy component loads', async () => {
    let load;
    const Lazy = React.lazy(
      () =>
        new Promise(resolve => {
          load = () => resolve({default: Text});
        }),
    );
    const root = await setup(() => (
      <>
        <Text text="A" />
        <Lazy text="Lazy" />
        <Text text="B" />
      </>
    ));
    await act(() => startTransition(() => set.page(1)));
    assertLog(['A', 'B']);
    ReactNoop.flushSync(() => set.input('x'));
    expect(root).toMatchRenderedOutput('[x]');
    await act(() => load());
    assertLog(isResuming() ? ['Lazy'] : ['A', 'Lazy', 'B']);
    expect(root).toMatchRenderedOutput('[x]ALazyB');
  });

  it('keeps a memo component that its own comparison accepts', async () => {
    const Row = React.memo(
      ({text}) => <Text text={text} />,
      (prev, next) => prev.text === next.text,
    );
    function App() {
      const [state, setState] = useState({input: '', page: 0});
      set.state = setState;
      return ['A', 'B', 'C'].map(name => (
        // The object is a different one every time.
        <Row key={name} text={name + state.page} extra={{}} />
      ));
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();
    startTransition(() => set.state(s => ({...s, page: 1})));
    await waitFor(['A1', 'B1']);
    ReactNoop.flushSync(() => set.state(s => ({...s, input: 'x'})));
    Scheduler.unstable_clearLog();
    await waitForAll(isResuming() ? ['C1'] : ['A1', 'B1', 'C1']);
    expect(root).toMatchRenderedOutput('A1B1C1');
  });

  it('keeps what finished in a boundary that would show its fallback', async () => {
    const resolve = {};
    const promises = {};
    function Data({name}) {
      if (promises[name] === undefined) {
        promises[name] = new Promise(r => (resolve[name] = () => r(name)));
      }
      return <Text text={React.use(promises[name])} />;
    }
    function App() {
      const [page, setPage] = useState(0);
      set.page = setPage;
      return (
        <>
          <Input />
          <Suspense fallback={<Text text="Loading" />}>
            <Text text={'A' + page} />
            {page === 1 ? <Data name="1" /> : null}
            <Text text={'B' + page} />
            {page === 1 ? <Data name="2" /> : null}
            <Text text={'C' + page} />
          </Suspense>
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A0', 'B0', 'C0']);
    // The boundary is already on the screen, so the transition waits.
    await act(() => startTransition(() => set.page(1)));
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('[]A0B0C0');
    ReactNoop.flushSync(() => set.input('x'));
    Scheduler.unstable_clearLog();
    await act(() => resolve[2]());
    const second = Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('[x]A0B0C0');
    await act(() => resolve[1]());
    const last = Scheduler.unstable_clearLog();
    if (isResuming()) {
      expect(second.filter(text => text !== 'Loading')).toEqual(['2']);
      expect(last).toEqual(['1']);
    }
    expect(root).toMatchRenderedOutput('[x]A11B12C1');
  });

  it('lets go of paused work when the root renders something else', async () => {
    const root = await setup(() => (
      <>
        <Text text="A" />
        <Text text="B" />
      </>
    ));
    startTransition(() => set.page(1));
    await waitFor(['A']);
    ReactNoop.flushSync(() => set.input('x'));
    ReactNoop.flushSync(() => root.render('done'));
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('done');
  });

  describe('what is kept behind a fallback', () => {
    function createData() {
      let resolve;
      const promise = new Promise(r => (resolve = r));
      return {
        Data: () => <i>{React.use(promise)}</i>,
        resolve: () => resolve('data'),
      };
    }

    it('is dropped if the boundary shows something else', async () => {
      const {Data, resolve} = createData();
      let created = 0;
      const Stateful = React.memo(() => {
        const [id] = React.useState(() => ++created);
        return <b>{id}</b>;
      });
      const App = ({isOpen}) => (
        <React.Suspense fallback="loading">
          {isOpen ? (
            <>
              <Stateful />
              <Data />
            </>
          ) : null}
        </React.Suspense>
      );
      const root = ReactNoop.createRoot();
      await act(() => root.render(<App isOpen={true} />));
      await act(() => root.render(<App isOpen={false} />));
      expect(root).toMatchRenderedOutput(null);
      const before = created;
      await act(() => resolve());
      await act(() => root.render(<App isOpen={true} />));
      // It was closed since, so this is a new one.
      expect(created).toBe(before + 1);
    });

    it('is not shown with an update that it never got', async () => {
      const {Data, resolve} = createData();
      let store = 'old';
      const listeners = new Set();
      class Subscribed extends React.Component {
        state = {value: store};
        UNSAFE_componentWillMount() {
          this.listener = () => this.setState({value: store});
          listeners.add(this.listener);
        }
        componentDidMount() {
          mounted.push(this.state.value);
        }
        render() {
          return <b>{this.state.value}</b>;
        }
      }
      const mounted = [];
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <React.Suspense fallback="loading">
            <Subscribed />
            <Data />
          </React.Suspense>,
        ),
      );
      if (__DEV__) {
        // It says that an update to something that hasn't mounted is lost.
        spyOnDev(console, 'error').mockImplementation(() => {});
      }
      await act(() => {
        store = 'new';
        listeners.forEach(listener => listener());
      });
      if (__DEV__) {
        console.error.mockRestore();
      }
      await act(() => resolve());
      expect(mounted).toEqual(['new']);
      expect(root).toMatchRenderedOutput(
        <>
          <b>new</b>
          <i>data</i>
        </>,
      );
    });

    it('renders again after an error', async () => {
      const first = createData();
      const second = createData();
      let source = 'old';
      let shouldThrow = false;
      const Reads = () => <b>{source}</b>;
      const Throws = () => {
        if (shouldThrow) {
          shouldThrow = false;
          throw new Error('Changed while it rendered');
        }
        return null;
      };
      // It mounts once the data is there.
      const First = () => (
        <>
          {first.Data()}
          <Throws />
        </>
      );
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <>
            <React.Suspense fallback="loading">
              <First />
            </React.Suspense>
            <React.Suspense fallback="loading">
              <Reads />
              <second.Data />
            </React.Suspense>
          </>,
        ),
      );
      // It says that it could recover.
      const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
      await act(() => {
        source = 'new';
        shouldThrow = true;
        first.resolve();
        second.resolve();
      });
      spy.mockRestore();
      expect(root).toMatchRenderedOutput(
        <>
          <i>data</i>
          <b>new</b>
          <i>data</i>
        </>,
      );
    });

    // @gate !disableLegacyContext
    it('gets the legacy context from when it is shown', async () => {
      const {Data, resolve} = createData();
      let provider;
      class Provider extends React.Component {
        static childContextTypes = {theme: () => null};
        state = {theme: 'light'};
        getChildContext() {
          return {theme: this.state.theme};
        }
        render() {
          provider = this;
          return this.props.children;
        }
      }
      class Consumer extends React.Component {
        static contextTypes = {theme: () => null};
        render() {
          return <b>{this.context.theme}</b>;
        }
      }
      if (__DEV__) {
        // Legacy context is deprecated.
        spyOnDev(console, 'error').mockImplementation(() => {});
      }
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <Provider>
            <React.Suspense fallback="loading">
              <Consumer />
              <Data />
            </React.Suspense>
          </Provider>,
        ),
      );
      await act(() => provider.setState({theme: 'dark'}));
      await act(() => resolve());
      if (__DEV__) {
        console.error.mockRestore();
      }
      expect(root).toMatchRenderedOutput(
        <>
          <b>dark</b>
          <i>data</i>
        </>,
      );
    });
  });

  // @gate enableProfilerTimer && enableProfilerCommitHooks
  it('profiles each render once if it was paused', async () => {
    const calls = {onRender: [], onCommit: [], onPostCommit: []};
    const setters = {};
    const Slow = ({name, ms}) => {
      Scheduler.unstable_advanceTime(ms);
      Scheduler.log(name);
      React.useLayoutEffect(() => {
        Scheduler.unstable_advanceTime(3);
      }, [name]);
      React.useEffect(() => {
        Scheduler.unstable_advanceTime(30);
      }, [name]);
      return name;
    };
    const Urgent = React.memo(() => {
      const [count, setCount] = React.useState(0);
      setters.count = setCount;
      Scheduler.unstable_advanceTime(1);
      React.useLayoutEffect(() => {
        Scheduler.unstable_advanceTime(2);
      }, [count]);
      React.useEffect(() => {
        Scheduler.unstable_advanceTime(20);
      }, [count]);
      return count;
    });
    function App() {
      const [page, setPage] = React.useState(0);
      setters.page = setPage;
      return (
        <React.Profiler
          id="app"
          onRender={(id, phase, actual, base) =>
            calls.onRender.push([actual, base])
          }
          onCommit={(id, phase, duration) => calls.onCommit.push(duration)}
          onPostCommit={(id, phase, duration) =>
            calls.onPostCommit.push(duration)
          }>
          <div>
            <Slow name={'a' + page} ms={5} />
            <Urgent />
          </div>
          <Slow name={'b' + page} ms={7} />
          <Slow name={'c' + page} ms={3} />
        </React.Profiler>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();
    calls.onRender = [];
    calls.onCommit = [];
    calls.onPostCommit = [];
    await act(async () => {
      startTransition(() => setters.page(1));
      await waitFor(['a1', 'b1']);
      // The div had finished, and completes again because of this.
      ReactNoop.flushSync(() => setters.count(1));
    });
    Scheduler.unstable_clearLog();
    expect(calls).toEqual({
      onRender: [
        [1, 16],
        [15, 16],
      ],
      onCommit: [2, 9],
      onPostCommit: [20, 90],
    });
  });
});
