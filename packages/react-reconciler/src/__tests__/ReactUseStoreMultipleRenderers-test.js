/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */
'use strict';

let React;
let ReactNoop;
let ReactNoopSecond;
let Scheduler;
let act;
let use;
let useState;
let startTransition;
let assertLog;
let createStore;

describe('ReactUseStoreMultipleRenderers', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    Scheduler = require('scheduler');
    ReactNoop = require('react-noop-renderer');
    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    assertLog = InternalTestUtils.assertLog;

    // A second copy of the reconciler, like react-dom and react-art on the
    // same page. It shares React and the Scheduler with the first one.
    if (gate(flags => flags.source)) {
      const internals = require('shared/ReactSharedInternals');
      jest.doMock('shared/ReactSharedInternals', () => internals);
    }
    jest.resetModules();
    jest.doMock('react', () => React);
    jest.doMock('scheduler', () => Scheduler);
    ReactNoopSecond = require('react-noop-renderer');

    use = React.use;
    useState = React.useState;
    startTransition = React.startTransition;
    createStore = React.unstable_createStore;
  });

  afterEach(() => {
    // Restore the mocks of the test setup.
    global.__unmockReact();
    jest.doMock('scheduler', () =>
      jest.requireActual('scheduler/unstable_mock'),
    );
  });

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  async function useUpTransitionLane(renderer) {
    // Each renderer assigns transition lanes on its own. Use one up in this
    // renderer, so the renderers pick different lanes for the next one.
    const root = renderer.createRoot();
    await act(() => {
      startTransition(() => {
        root.render(<Text text="Other root" />);
      });
    });
    assertLog(['Other root']);
  }

  async function testHeldUpdate(readingRenderer, otherRenderer) {
    const store = createStore(1);

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    let setShow;
    function App() {
      const [show, _setShow] = useState(false);
      setShow = _setShow;
      return show ? <Reader /> : <Text text="Nothing" />;
    }

    await useUpTransitionLane(otherRenderer);

    const root = readingRenderer.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['Nothing']);

    await act(() => readingRenderer.flushSync(() => setShow(true)));
    assertLog(['Reader: 1']);
    let resolve;
    await act(() => {
      startTransition(async () => {
        store.set(2);
        await new Promise(r => (resolve = r));
      });
    });

    expect(root).toMatchRenderedOutput('Reader: 1');

    await act(() => resolve());
    assertLog(['Reader: 2']);
    expect(root).toMatchRenderedOutput('Reader: 2');

    // A fresh reader on the other renderer should see the settled value too.
    const other = otherRenderer.createRoot();
    await act(() => otherRenderer.flushSync(() => other.render(<Reader />)));
    assertLog(['Reader: 2']);
    expect(other).toMatchRenderedOutput('Reader: 2');
  }

  // @gate enableStore
  it('holds an update until its async action is done in the first renderer', async () => {
    await testHeldUpdate(ReactNoop, ReactNoopSecond);
  });

  // @gate enableStore
  it('holds an update until its async action is done in the last renderer', async () => {
    await testHeldUpdate(ReactNoopSecond, ReactNoop);
  });

  // @gate enableStore
  it('schedules readers in independent renderers', async () => {
    const store = createStore(1);
    function Reader() {
      return use(store);
    }
    const a = ReactNoop.createRoot();
    const b = ReactNoopSecond.createRoot();
    await act(() => a.render(<Reader />));
    await act(() => b.render(<Reader />));
    await act(() => store.set(3));
    expect(a).toMatchRenderedOutput('3');
    expect(b).toMatchRenderedOutput('3');
    await act(() => a.render(null));
    await act(() => store.set(2));
    expect(b).toMatchRenderedOutput('2');
  });
});
