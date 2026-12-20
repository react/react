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
let waitForAll;
let startTransition;
let useState;
let Activity;
let Suspense;

// A transition is paused, and what interrupts it is an event or hydration.
describe('ReactDOMResuming', () => {
  let container;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Scheduler = require('scheduler');
    ({startTransition, useState, Activity, Suspense} = React);
    ({act, assertLog, waitFor, waitForAll} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  const boundaries = {
    Suspense: ({children}) => (
      <Suspense fallback="Loading">{children}</Suspense>
    ),
    Activity: ({children}) => <Activity>{children}</Activity>,
  };

  Object.keys(boundaries).forEach(name => {
    it(`hydrates ${name} for a click while a transition is paused`, async () => {
      const Boundary = boundaries[name];
      let setPage;
      function Text({text}) {
        Scheduler.log(text);
        return <i>{text}</i>;
      }
      function Button() {
        const [clicks, setClicks] = useState(0);
        Scheduler.log('Button' + clicks);
        return <button onClick={() => setClicks(c => c + 1)}>{clicks}</button>;
      }
      const dehydrated = (
        <Boundary>
          <Button />
        </Boundary>
      );
      function Page() {
        const [page, _setPage] = useState(0);
        setPage = _setPage;
        return ['A', 'B', 'C'].map(key => <Text key={key} text={key + page} />);
      }
      function App() {
        return (
          <>
            <p>
              <Page />
            </p>
            {dehydrated}
          </>
        );
      }
      container.innerHTML = ReactDOMServer.renderToString(<App />);
      Scheduler.unstable_clearLog();
      const button = container.getElementsByTagName('button')[0];
      const text = () => container.getElementsByTagName('p')[0].textContent;

      await act(async () => {
        ReactDOMClient.hydrateRoot(container, <App />);
        // Hydrates the shell, but not the boundary.
        await waitFor(['A0', 'B0', 'C0']);

        startTransition(() => setPage(1));
        await waitFor(['A1']);
        expect(text()).toBe('A0B0C0');
        button.click();
        await null;
        // The click hydrates the boundary first, then updates it.
        expect(button.textContent).toBe('1');
        expect(text()).toBe('A0B0C0');
        assertLog(['Button0', 'Button1']);
        button.click();
        await null;
        expect(button.textContent).toBe('2');
        assertLog(['Button2']);
        await waitForAll(
          gate(flags => flags.enableResumingInterruptedRenders)
            ? ['B1', 'C1']
            : ['A1', 'B1', 'C1'],
        );
      });
      expect(text()).toBe('A1B1C1');
      // It's the server's node, and still works.
      expect(container.getElementsByTagName('button')[0]).toBe(button);
      expect(button.textContent).toBe('2');
      await act(() => button.click());
      assertLog(['Button3']);
      expect(button.textContent).toBe('3');
    });
  });

  it('handles every click while a transition is paused', async () => {
    let setPage;
    function Text({text}) {
      Scheduler.log(text);
      return <i>{text}</i>;
    }
    function Button({page}) {
      const [clicks, setClicks] = useState(0);
      return (
        <button onClick={() => setClicks(c => c + 1)}>
          {clicks}:{page}
        </button>
      );
    }
    function App() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return (
        <div>
          <Button page={page} />
          {['A', 'B', 'C'].map(key => (
            <Text key={key} text={key + page} />
          ))}
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    assertLog(['A0', 'B0', 'C0']);
    const button = container.getElementsByTagName('button')[0];

    await act(async () => {
      // The transition has already rendered the button.
      startTransition(() => setPage(1));
      await waitFor(['A1']);
      for (let clicks = 1; clicks <= 4; clicks++) {
        button.click();
        await null;
        expect(button.textContent).toBe(clicks + ':0');
      }
      await waitForAll(
        gate(flags => flags.enableResumingInterruptedRenders)
          ? ['B1', 'C1']
          : ['A1', 'B1', 'C1'],
      );
    });
    expect(button.textContent).toBe('4:1');
    await act(() => button.click());
    expect(button.textContent).toBe('5:1');
  });

  it('keeps finished parts of a page if typing renders what is above it', async () => {
    const created = [];
    const createElement = document.createElement;
    const spy = jest
      .spyOn(document, 'createElement')
      .mockImplementation(function (type) {
        created.push(type);
        return createElement.apply(document, arguments);
      });
    const Row = React.memo(function Row({text}) {
      const [clicks, setClicks] = useState(0);
      Scheduler.log(text);
      return (
        <button onClick={() => setClicks(clicks + 1)}>
          {text}:{clicks}
        </button>
      );
    });
    function Page() {
      return (
        <main>
          <section>
            <Row text="A" />
            <Row text="B" />
          </section>
          <section>
            <Row text="C" />
            <Row text="D" />
          </section>
        </main>
      );
    }
    let setApp;
    function App() {
      const [app, _setApp] = useState({input: '', page: 0});
      setApp = _setApp;
      return (
        <>
          <p>{app.input}</p>
          {app.page === 1 && <Page />}
        </>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    created.length = 0;

    const kept = gate(flags => flags.enableResumingInterruptedRenders);
    const all = ['A', 'B', 'C', 'D'];
    await act(async () => {
      startTransition(() => setApp(app => ({...app, page: 1})));
      await waitFor(['A', 'B', 'C']);
      ReactDOM.flushSync(() => setApp(app => ({...app, input: 'x'})));
      expect(container.innerHTML).toBe('<p>x</p>');
      // Continue for a bit, so that it's interrupted a second time.
      await waitFor(kept ? ['D'] : all.slice(0, 3));
      ReactDOM.flushSync(() => setApp(app => ({...app, input: 'xy'})));
      expect(container.innerHTML).toBe('<p>xy</p>');
      await waitForAll(kept ? [] : all);
    });
    spy.mockRestore();
    expect(created.filter(type => type === 'button').length).toBe(kept ? 4 : 8);
    const buttons = container.querySelectorAll('button');
    expect(buttons.length).toBe(4);
    for (let i = 0; i < buttons.length; i++) {
      await act(() => buttons[i].click());
      assertLog([['A', 'B', 'C', 'D'][i]]);
    }
    expect(container.textContent).toBe('xyA:1B:1C:1D:1');
    await act(() => setApp(app => ({...app, page: 0})));
    expect(container.innerHTML).toBe('<p>xy</p>');
  });

  it('selects the right option if the default changed during a pause', async () => {
    const Choice = React.memo(function Choice({value}) {
      return <option value={value}>{value}</option>;
    });
    function Text({text}) {
      Scheduler.log(text);
      return text;
    }
    let setApp;
    function App() {
      const [app, _setApp] = useState({preset: 'two', page: 0});
      setApp = _setApp;
      return (
        app.page === 1 && (
          <>
            <select defaultValue={app.preset}>
              <Choice value="one" />
              <Choice value="two" />
            </select>
            <Text text="A" />
            <Text text="B" />
          </>
        )
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    await act(async () => {
      startTransition(() => setApp(app => ({...app, page: 1})));
      await waitFor(['A']);
      ReactDOM.flushSync(() => setApp(app => ({...app, preset: 'one'})));
      await waitForAll(['A', 'B']);
    });
    const [one, two] = container.querySelectorAll('option');
    expect(container.querySelector('select').value).toBe('one');
    expect([one.defaultSelected, two.defaultSelected]).toEqual([true, false]);
  });

  it('shows that a form is pending if its status mounts in a paused render', async () => {
    const {useFormStatus} = require('react-dom');
    let setShown;
    let finishAction;
    function Status() {
      const {pending} = useFormStatus();
      Scheduler.log(pending ? 'pending' : 'idle');
      return <i>{pending ? 'pending' : 'idle'}</i>;
    }
    function Later() {
      Scheduler.log('Later');
      return null;
    }
    function Fields() {
      const [shown, _setShown] = useState(false);
      setShown = _setShown;
      return React.useDeferredValue(shown) ? (
        <>
          <Status />
          <Later />
          <Later />
        </>
      ) : null;
    }
    const formRef = React.createRef();
    const action = () => new Promise(resolve => (finishAction = resolve));
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <form ref={formRef} action={action}>
          <Fields />
        </form>,
      ),
    );

    await act(async () => {
      setShown(true);
      await waitFor(['idle', 'Later']);
      formRef.current.requestSubmit();
    });
    Scheduler.unstable_clearLog();
    expect(container.textContent).toBe('pending');
    await act(() => finishAction());
    Scheduler.unstable_clearLog();
    expect(container.textContent).toBe('idle');
  });
});
