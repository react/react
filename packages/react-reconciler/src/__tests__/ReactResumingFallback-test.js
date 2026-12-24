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

describe('ReactResumingFallback', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({act, assertLog, waitFor} = require('internal-test-utils'));
  });

  it('checks a store again that something behind a fallback has read', async () => {
    const isResuming = gate(flags => flags.enableResumingInterruptedRenders);
    if (isResuming) {
      // With this, a render that reveals a boundary isn't continued.
      require('shared/ReactFeatureFlags').enableSuspenseThrottleConfig = false;
    }
    let value = 0;
    const subscribe = () => () => {};
    const seen = [];
    let resolve;
    const data = new Promise(_resolve => (resolve = _resolve));
    function Reader() {
      const current = React.useSyncExternalStore(subscribe, () => value);
      Scheduler.log('Reader');
      React.useLayoutEffect(() => {
        seen.push(current);
      });
      return current;
    }
    function Data() {
      const result = React.use(data);
      Scheduler.log('Data');
      return result;
    }
    const reader = <Reader />;
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <React.Suspense fallback="loading">
          {reader}
          <Data />
          <b />
        </React.Suspense>,
      ),
    );
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('loading');
    await act(async () => {
      resolve('data');
      await waitFor([...(isResuming ? [] : ['Reader']), 'Data']);
      // The reader was kept. Nothing has subscribed yet, so only React can notice.
      value = 1;
    });
    Scheduler.unstable_clearLog();
    expect(seen).toEqual([1]);
  });

  it('keeps what mounted next to something that suspended', async () => {
    const isResuming = gate(flags => flags.enableResumingInterruptedRenders);
    let resolve;
    const data = new Promise(_resolve => (resolve = _resolve));
    let created = 0;
    const ids = [];
    function Sibling({name}) {
      const [id] = React.useState(() => ++created);
      Scheduler.log('Sibling ' + name);
      React.useEffect(() => {
        Scheduler.log('mount ' + name);
      }, [name]);
      ids.push(id);
      return <b>{name}</b>;
    }
    function Data() {
      return <i>{React.use(data)}</i>;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <React.Suspense fallback="loading">
          <Sibling name="before" />
          <section>
            <Sibling name="inside" />
            <Data />
          </section>
          <Sibling name="after" />
        </React.Suspense>,
      ),
    );
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('loading');
    await act(() => resolve('data'));
    assertLog(
      isResuming
        ? ['mount before', 'mount inside', 'mount after']
        : [
            'Sibling before',
            'Sibling inside',
            'Sibling after',
            'mount before',
            'mount inside',
            'mount after',
          ],
    );
    expect(root).toMatchRenderedOutput(
      <>
        <b>before</b>
        <section>
          <b>inside</b>
          <i>data</i>
        </section>
        <b>after</b>
      </>,
    );
    // Without this, their state is created again, and what was in it is lost.
    expect(created).toBe(isResuming ? 3 : ids.length);
  });

  describe('while a boundary waits', () => {
    let resolvers;
    let created;
    const promises = new Map();
    beforeEach(() => {
      resolvers = {};
      created = 0;
      promises.clear();
    });

    function read(name) {
      if (!promises.has(name)) {
        promises.set(
          name,
          new Promise(resolve => {
            resolvers[name] = () => resolve(name);
          }),
        );
      }
      return React.use(promises.get(name));
    }
    function Data({name}) {
      return <i>{read(name)}</i>;
    }
    // Shows how many of them were created.
    function Stateful({label}) {
      const [id] = React.useState(() => ++created);
      return <b>{label + id}</b>;
    }
    const isResuming = () =>
      gate(flags => flags.enableResumingInterruptedRenders);

    it('renders what reads a context again if that changed', async () => {
      const Theme = React.createContext('light');
      const Themed = React.memo(function Themed() {
        return <b>{React.useContext(Theme)}</b>;
      });
      const boundary = (
        <React.Suspense fallback="loading">
          <section>
            <Themed />
          </section>
          <Stateful label="state" />
          <Data name="data" />
        </React.Suspense>
      );
      const root = ReactNoop.createRoot();
      await act(() => root.render(<Theme value="light">{boundary}</Theme>));
      expect(root).toMatchRenderedOutput('loading');
      await act(() => root.render(<Theme value="dark">{boundary}</Theme>));
      await act(() => resolvers.data());
      expect(root).toMatchRenderedOutput(
        <>
          <section>
            <b>dark</b>
          </section>
          <b>{'state' + created}</b>
          <i>data</i>
        </>,
      );
    });

    it('uses the newest props', async () => {
      const App = ({label}) => (
        <React.Suspense fallback="loading">
          <Stateful label={label} />
          <section>
            <Stateful label="same" />
          </section>
          <Data name="data" />
        </React.Suspense>
      );
      const root = ReactNoop.createRoot();
      await act(() => root.render(<App label="first" />));
      await act(() => root.render(<App label="second" />));
      expect(root).toMatchRenderedOutput('loading');
      await act(() => resolvers.data());
      const [first, section] = root.getChildrenAsJSX().props.children;
      expect(first.props.children).toMatch(/^second/);
      expect(section.props.children.props.children).toMatch(/^same/);
    });

    it('keeps state in nested boundaries', async () => {
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <React.Suspense fallback="outer">
            <Stateful label="a" />
            <React.Suspense fallback="inner">
              <Stateful label="b" />
              <Data name="second" />
            </React.Suspense>
            <Data name="first" />
          </React.Suspense>,
        ),
      );
      expect(root).toMatchRenderedOutput('outer');
      await act(() => resolvers.first());
      await act(() => resolvers.second());
      if (isResuming()) {
        expect(created).toBe(2);
      }
      expect(root.getChildrenAsJSX().props.children.length).toBe(4);
    });

    it('does not wait for data in a nested boundary that is there already', async () => {
      let resolve;
      const data = new Promise(_resolve => (resolve = _resolve));
      function Fallback() {
        React.useLayoutEffect(() => {
          Scheduler.log('show inner fallback');
        }, []);
        return 'loading inner';
      }
      function Inner() {
        return (
          <React.Suspense fallback={<Fallback />}>
            <Stateful label="inner" />
            <i>{data}</i>
          </React.Suspense>
        );
      }
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <React.Suspense fallback="loading">
            <i>{data}</i>
            <Inner />
          </React.Suspense>,
        ),
      );
      expect(root).toMatchRenderedOutput('loading');
      await act(() => {
        resolve('data');
        const then = data.then;
        data.then = function () {
          Scheduler.log('wait');
          return then.apply(this, arguments);
        };
      });
      assertLog([]);
      expect(root).toMatchRenderedOutput(
        <>
          <i>data</i>
          <b>{'inner' + created}</b>
          <i>data</i>
        </>,
      );
      if (isResuming()) {
        expect(created).toBe(1);
      }
    });

    it('never shows an outdated store value in what was kept', async () => {
      let value = 'old';
      function Reader() {
        const current = React.useSyncExternalStore(
          () => () => {},
          () => value,
        );
        React.useLayoutEffect(() => {
          Scheduler.log('show ' + current);
        });
        return <b>{current}</b>;
      }
      const root = ReactNoop.createRoot();
      // React doesn't check stores before the commit if a render is urgent.
      await act(() =>
        ReactNoop.flushSync(() =>
          root.render(
            <React.Suspense fallback="loading">
              <Reader />
              <Data name="data" />
            </React.Suspense>,
          ),
        ),
      );
      expect(root).toMatchRenderedOutput('loading');
      // Nothing is subscribed yet, so React isn't told.
      value = 'new';
      await act(() => resolvers.data());
      assertLog(['show new']);
      expect(root).toMatchRenderedOutput(
        <>
          <b>new</b>
          <i>data</i>
        </>,
      );
    });

    // React waits a bit before it commits another fallback. Fast requests are done
    // before that.
    it('keeps what mounted if the data arrives early', async () => {
      const {waitForAll} = require('internal-test-utils');
      function Row({name}) {
        Scheduler.log(name);
        return <b>{name}</b>;
      }
      const root = ReactNoop.createRoot();
      ReactNoop.flushSync(() =>
        root.render(
          <React.Suspense fallback="loading">
            <Data name="data" />
            <Row name="a" />
            <Row name="b" />
          </React.Suspense>,
        ),
      );
      expect(root).toMatchRenderedOutput('loading');
      await waitForAll(['a', 'b']);
      resolvers.data();
      for (let i = 0; i < 5; i++) {
        await null;
      }
      await waitForAll(isResuming() ? [] : ['a', 'b']);
      jest.advanceTimersByTime(1000);
      Scheduler.unstable_advanceTime(1000);
      await waitForAll([]);
      expect(root).toMatchRenderedOutput(
        <>
          <i>data</i>
          <b>a</b>
          <b>b</b>
        </>,
      );
    });

    it('waits for one thing after another', async () => {
      const root = ReactNoop.createRoot();
      const names = ['one', 'two', 'three'];
      await act(() =>
        root.render(
          <React.Suspense fallback="loading">
            {names.map(name => (
              <section key={name}>
                <Stateful label={name} />
                <Data name={name} />
              </section>
            ))}
          </React.Suspense>,
        ),
      );
      for (let i = 0; i < names.length; i++) {
        expect(root).toMatchRenderedOutput('loading');
        // They may only be requested once the one before is there.
        await act(() => resolvers[names[i]]());
      }
      if (isResuming()) {
        expect(created).toBe(3);
      }
      expect(root.getChildrenAsJSX().props.children.length).toBe(3);
    });

    it('unmounts what was kept if the boundary goes away', async () => {
      const root = ReactNoop.createRoot();
      const log = [];
      function Effect() {
        React.useEffect(() => {
          log.push('mount');
          return () => log.push('unmount');
        }, []);
        return null;
      }
      const boundary = (
        <React.Suspense fallback="loading">
          <Effect />
          <Data name="data" />
        </React.Suspense>
      );
      await act(() => root.render(boundary));
      await act(() => root.render(null));
      await act(() => resolvers.data());
      expect(log).toEqual([]);
      await act(() => root.render(boundary));
      expect(root).toMatchRenderedOutput(<i>data</i>);
      expect(log).toEqual(['mount']);
    });
  });
});
