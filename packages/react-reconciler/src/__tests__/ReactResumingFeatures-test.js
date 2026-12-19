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
});
