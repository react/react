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
let ReactDOM;
let ReactDOMClient;
let ReactDOMServer;
let Scheduler;
let act;
let assertLog;
let waitFor;
let waitForPaint;
let container;

describe('ReactDOMResumingHydration', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Scheduler = require('scheduler');
    ({act, assertLog, waitFor, waitForPaint} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  it('keeps what a transition finished before a boundary had to hydrate', async () => {
    let setTheme;
    const Row = React.memo(function Row({name, theme}) {
      Scheduler.log(name + ' ' + theme);
      return <b>{name + ' ' + theme}</b>;
    });
    function App() {
      const [theme, _setTheme] = React.useState('light');
      setTheme = _setTheme;
      Scheduler.log('App');
      return (
        <div>
          <Row name="first" theme={theme} />
          <Row name="second" theme={theme} />
          <React.Suspense fallback="loading">
            <Row name="boundary" theme={theme} />
          </React.Suspense>
          <Row name="last" theme={theme} />
        </div>
      );
    }
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    const boundary = container.querySelectorAll('b')[2];
    Scheduler.unstable_clearLog();
    ReactDOMClient.hydrateRoot(container, <App />);
    await waitForPaint(['App', 'first light', 'second light', 'last light']);
    // The boundary isn't hydrated yet.
    React.startTransition(() => setTheme('dark'));
    await act(() => {});
    const isResuming = gate(flags => flags.enableResumingInterruptedRenders);
    assertLog(
      isResuming
        ? [
            'App',
            'first dark',
            'second dark',
            'boundary light',
            'boundary dark',
            'last dark',
          ]
        : [
            'App',
            'first dark',
            'second dark',
            'boundary light',
            'App',
            'first dark',
            'second dark',
            'boundary dark',
            'last dark',
          ],
    );
    expect(container.textContent).toBe(
      'first darksecond darkboundary darklast dark',
    );
    expect(container.querySelectorAll('b')[2]).toBe(boundary);
  });

  it('hydrates with the previous context if a transition changed it and was paused', async () => {
    const Context = React.createContext('light');
    const Text = React.memo(function Text() {
      const theme = React.useContext(Context);
      Scheduler.log('Text ' + theme);
      return <b>{theme}</b>;
    });
    let setTheme;
    let setCount;
    const Before = React.memo(function Before() {
      Scheduler.log('Before ' + React.useContext(Context));
      return null;
    });
    const boundary = (
      <React.Suspense fallback="loading">
        <Text />
      </React.Suspense>
    );
    const Parent = React.memo(function Parent() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <div>
          {count}
          <Before />
          {boundary}
        </div>
      );
    });
    function App() {
      const [theme, _setTheme] = React.useState('light');
      setTheme = _setTheme;
      return (
        <Context value={theme}>
          <Parent />
        </Context>
      );
    }
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    const text = container.querySelector('b');
    Scheduler.unstable_clearLog();
    const errors = [];
    ReactDOMClient.hydrateRoot(container, <App />, {
      onRecoverableError: error => errors.push(error.message),
    });
    await waitForPaint(['Before light']);
    React.startTransition(() => setTheme('dark'));
    await waitFor(['Before dark']);
    ReactDOM.flushSync(() => setCount(1));
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(errors).toEqual([]);
    expect(container.textContent).toBe('1dark');
    expect(container.querySelector('b')).toBe(text);
  });
});
