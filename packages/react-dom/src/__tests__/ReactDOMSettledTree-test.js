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
let Scheduler;
let act;
let container;

// These look at the tree between a commit and when its content has moved into
// the permanent fibers, or at what's left of the work fibers afterwards. Some
// only fail in production, because DEV always measures durations.
describe('ReactDOMSettledTree', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    ({act} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  function moveMouse(from, to) {
    from.dispatchEvent(
      new MouseEvent('mouseout', {
        bubbles: true,
        cancelable: true,
        relatedTarget: to,
      }),
    );
  }

  const wrappers = {
    Suspense: children => <React.Suspense>{children}</React.Suspense>,
    Activity: children => <React.Activity>{children}</React.Activity>,
    Profiler: children => (
      <React.Profiler id="test" onRender={() => {}}>
        {children}
      </React.Profiler>
    ),
    Context: children => <Theme.Consumer>{() => children}</Theme.Consumer>,
  };
  let Theme;
  Object.keys(wrappers).forEach(name => {
    it(`does not leave an element if the mouse moves out of ${name} inside of it`, async () => {
      Theme = React.createContext(null);
      const log = [];
      const panel = wrappers[name](<b>inside</b>);
      let setShown;
      function App() {
        const [shown, _setShown] = React.useState(false);
        setShown = _setShown;
        return (
          <div
            onMouseEnter={() => log.push('enter')}
            onMouseLeave={() => log.push('leave')}>
            {shown && <p />}
            {panel}
            <i>outside</i>
          </div>
        );
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      await act(() => setShown(true));
      const b = container.querySelector('b');
      const i = container.querySelector('i');
      moveMouse(b, i);
      moveMouse(i, b);
      await act(() => setShown(false));
      moveMouse(b, i);
      moveMouse(i, b);
      expect(log).toEqual([]);
    });
  });

  it('keeps updated text and elements hidden in a hidden Activity', async () => {
    function Wrapper({children}) {
      return children;
    }
    function Counter({value}) {
      const [state] = React.useState('state');
      return <i>{state + value}</i>;
    }
    function App({count, mode}) {
      return (
        <React.Activity mode={mode}>
          <Wrapper>
            Count: {count}
            <p style={{display: count === 0 ? 'block' : 'flex'}}>{count}</p>
            <Counter value={count} />
          </Wrapper>
        </React.Activity>
      );
    }
    const isVisible = node =>
      node.nodeType === 3
        ? node.nodeValue !== ''
        : node.style.getPropertyValue('display') !== 'none';
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App mode="hidden" count={0} />));
    expect(Array.from(container.childNodes).filter(isVisible)).toEqual([]);
    await act(() => root.render(<App mode="hidden" count={1} />));
    expect(Array.from(container.childNodes).filter(isVisible)).toEqual([]);
    await act(() => root.render(<App mode="visible" count={1} />));
    expect(container.textContent).toBe('Count: 11state1');
    expect(Array.from(container.childNodes).filter(isVisible).length).toBe(4);
  });

  it('hides everything in an Activity that is in a hidden one', async () => {
    const Theme2 = React.createContext(null);
    function Bar({mode}) {
      return <i>{mode}</i>;
    }
    function App({outer, inner}) {
      return (
        <React.Activity mode={outer}>
          <div>
            <React.Activity mode={inner}>
              <Theme2 value={null}>
                <p>static</p>
                <Bar mode={inner} />
              </Theme2>
            </React.Activity>
          </div>
        </React.Activity>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App outer="hidden" inner="visible" />));
    await act(() => root.render(<App outer="hidden" inner="hidden" />));
    await act(() => root.render(<App outer="visible" inner="hidden" />));
    expect(container.querySelector('p').style.display).toBe('none');
    expect(container.querySelector('i').style.display).toBe('none');
  });

  it('can render again before the effects of a commit are done', async () => {
    let setToast;
    let update;
    let shouldThrow = false;
    function Toast() {
      const [toast, _setToast] = React.useState('');
      setToast = _setToast;
      return <output>{toast}</output>;
    }
    function Throws() {
      const [count, setCount] = React.useState(0);
      update = setCount;
      if (shouldThrow) {
        shouldThrow = false;
        throw new Error('data race');
      }
      return <i>{count}</i>;
    }
    function Static() {
      return <b>static</b>;
    }
    function App() {
      return (
        <div>
          <Static />
          <Throws />
          <Toast />
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container, {
      onRecoverableError() {
        ReactDOM.flushSync(() => setToast('recovered'));
      },
    });
    await act(() => root.render(<App />));
    shouldThrow = true;
    // Not in act, which would flush the passive effects.
    React.startTransition(() => update(1));
    Scheduler.unstable_flushAllWithoutAsserting();
    await null;
    Scheduler.unstable_flushAllWithoutAsserting();
    expect(container.innerHTML).toBe(
      '<div><b>static</b><i>1</i><output>recovered</output></div>',
    );
    await act(() => root.render(null));
    expect(container.innerHTML).toBe('');
  });

  it('can render in an effect that StrictMode runs again', async () => {
    let setCount;
    let setShown;
    function Child() {
      const isFirst = React.useRef(true);
      React.useLayoutEffect(() => {
        if (isFirst.current) {
          isFirst.current = false;
          return;
        }
        // It's not in the commit anymore.
        ReactDOM.flushSync(() => setCount(1));
      }, []);
      return <i>child</i>;
    }
    function Header() {
      return <h1>Header</h1>;
    }
    function Panel() {
      const [shown, _setShown] = React.useState(false);
      setShown = _setShown;
      return <section>{shown && <Child />}</section>;
    }
    function App() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return [<Header key="h" />, <Panel key="p" />, <b key="c">{count}</b>];
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <React.StrictMode>
          <App />
        </React.StrictMode>,
      ),
    );
    await act(() => setShown(true));
    expect(container.innerHTML).toBe(
      `<h1>Header</h1><section><i>child</i></section><b>${__DEV__ ? 1 : 0}</b>`,
    );
    await act(() => root.render(null));
    expect(container.innerHTML).toBe('');
  });

  // @gate enableLegacyHidden
  it('shows everything of a boundary after a LegacyHidden component rendered', async () => {
    let resolve;
    let suspend;
    const promise = new Promise(r => {
      resolve = r;
    });
    function Async() {
      const [isSuspended, setIsSuspended] = React.useState(false);
      suspend = () => setIsSuspended(true);
      return isSuspended ? React.use(promise) : 'ready';
    }
    function Wrapper({children}) {
      return children;
    }
    function App({count}) {
      return (
        <>
          <div hidden={true}>
            <React.unstable_LegacyHidden mode="unstable-defer-without-hiding">
              {count}
            </React.unstable_LegacyHidden>
          </div>
          <React.Suspense fallback="Loading">
            <Wrapper>
              <p>static</p>
              <Async />
            </Wrapper>
          </React.Suspense>
        </>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App count={0} />));
    await act(() => root.render(<App count={1} />));
    await act(() => root.render(<App count={2} />));
    const p = container.querySelector('p');
    await act(() => suspend());
    expect(p.style.display).toBe('none');
    await act(() => resolve('data'));
    expect(p.style.display).toBe('');
  });

  it('keeps what is on the screen when a component continues with its data', async () => {
    let setPromise;
    let setCount;
    function Data({promise, children}) {
      return (
        <div>
          <p>{React.use(promise)}</p>
          {children}
        </div>
      );
    }
    function Counter() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return <i>{count}</i>;
    }
    const children = <b>same</b>;
    function App({initial}) {
      const [promise, _setPromise] = React.useState(initial);
      setPromise = _setPromise;
      return (
        <main>
          <Data promise={promise}>{children}</Data>
          <Counter />
        </main>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    const initial = Promise.resolve('A');
    await act(() => root.render(<App initial={initial} />));
    await act(() => setCount(1));
    const p = container.querySelector('p');
    await act(() => {
      React.startTransition(() => setPromise(Promise.resolve('B')));
    });
    expect(container.innerHTML).toBe(
      '<main><div><p>B</p><b>same</b></div><i>1</i></main>',
    );
    expect(container.querySelector('p')).toBe(p);
    await act(() => setCount(2));
    expect(container.innerHTML).toBe(
      '<main><div><p>B</p><b>same</b></div><i>2</i></main>',
    );
  });

  it('finds a node that an interrupted render worked on', async () => {
    const {findDOMNode} =
      ReactDOM.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    let setSearch;
    let list;
    class List extends React.Component {
      state = {page: 0};
      render() {
        list = this;
        return (
          <ul>
            <Slow page={this.state.page} />
            <Slow page={this.state.page} />
          </ul>
        );
      }
    }
    function Slow({page}) {
      Scheduler.log('Slow');
      return <li>{page}</li>;
    }
    function Search() {
      const [search, _setSearch] = React.useState('');
      setSearch = _setSearch;
      return <i>{search}</i>;
    }
    function App() {
      return (
        <div>
          <Search />
          <List />
        </div>
      );
    }
    const {waitFor} = require('internal-test-utils');
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();
    React.startTransition(() => list.setState({page: 1}));
    await waitFor(['Slow']);
    ReactDOM.flushSync(() => setSearch('x'));
    expect(findDOMNode(list)).toBe(container.querySelector('ul'));
    Scheduler.unstable_clearLog();
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(container.innerHTML).toBe(
      '<div><i>x</i><ul><li>1</li><li>1</li></ul></div>',
    );
  });

  // @gate enableSuspenseList
  it('does not leave an element if the mouse moves between two SuspenseLists', async () => {
    const SuspenseList = React.unstable_SuspenseList;
    const log = [];
    const setPending = [];
    const never = new Promise(() => {});
    function Async({index}) {
      const [isPending, _setPending] = React.useState(false);
      setPending[index] = _setPending;
      return isPending ? React.use(never) : <p />;
    }
    const First = React.memo(() => <b>first</b>);
    const Second = React.memo(() => <i>second</i>);
    function List({index, children}) {
      return (
        <SuspenseList revealOrder="forwards" tail="visible">
          {children}
          <React.Suspense fallback="Loading">
            <Async index={index} />
          </React.Suspense>
        </SuspenseList>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div
          onMouseEnter={() => log.push('enter')}
          onMouseLeave={() => log.push('leave')}>
          <List index={0}>
            <First />
          </List>
          <List index={1}>
            <Second />
          </List>
        </div>,
      ),
    );
    await act(() => setPending[0](true));
    await act(() => setPending[1](true));
    const b = container.querySelector('b');
    const i = container.querySelector('i');
    moveMouse(b, i);
    moveMouse(i, b);
    expect(log).toEqual([]);
  });
});
