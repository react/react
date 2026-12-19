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
let waitFor;
let startTransition;
let useState;

// Ways in which a paused tree can get out of step with the current one.
describe('ReactResumingReview', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({startTransition, useState} = React);
    ({act, waitFor} = require('internal-test-utils'));
  });

  const set = {};
  function State({name, initial = 0}) {
    const [value, setValue] = useState(initial);
    set[name] = setValue;
    return `${name}${value} `;
  }
  // Something for the transition to render, so that it can be interrupted.
  function Page() {
    const [page, setPage] = useState(0);
    set.page = setPage;
    return ['p', 'q', 'r'].map(key => (
      <Row key={key} text={key + page + ' '} />
    ));
  }
  function Row({text}) {
    Scheduler.log('row');
    return text;
  }
  async function mount(element) {
    const root = ReactNoop.createRoot();
    await act(() => root.render(element));
    Scheduler.unstable_clearLog();
    return root;
  }
  async function settle() {
    await act(() => {});
    Scheduler.unstable_clearLog();
  }

  it('keeps siblings of a child that was deleted during a pause', async () => {
    function List() {
      const [items, setItems] = useState(['D', 'b', 'c']);
      set.items = setItems;
      React.useEffect(() => () => {});
      return items.map(item => <State key={item} name={item} />);
    }
    const root = await mount(
      <>
        <List />
        <Page />
      </>,
    );
    startTransition(() => set.page(1));
    await waitFor(['row']);
    ReactNoop.flushSync(() => set.items(['b', 'c']));
    await null;
    ReactNoop.flushSync(() => set.c(1));
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('b0 c1 p0 q0 r0 ');
    await settle();
    expect(root).toMatchRenderedOutput('b0 c1 p1 q1 r1 ');
    await act(() => set.items(['b', 'c', 'd']));
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('b0 c1 d0 p1 q1 r1 ');
  });

  it('keeps an update that an urgent render applied but did not commit', async () => {
    let resolve;
    const data = new Promise(r => (resolve = r));
    function Suspender() {
      const [suspend, setSuspend] = useState(false);
      set.suspend = setSuspend;
      return suspend ? React.use(data) : 'ready ';
    }
    function X() {
      const [value, setValue] = useState('');
      set.x = setValue;
      Scheduler.log('X' + value);
      return `x${value} `;
    }
    const root = await mount(
      <>
        <X />
        <Suspender />
        <Page />
      </>,
    );
    startTransition(() => {
      set.x(v => v + 'T');
      set.page(1);
    });
    await waitFor(['XT', 'row']);
    ReactNoop.flushSync(() => {
      set.x(v => v + 'U');
      set.suspend(true);
    });
    Scheduler.unstable_clearLog();
    await settle();
    await act(() => resolve('data '));
    Scheduler.unstable_clearLog();
    await settle();
    expect(root).toMatchRenderedOutput('xTU data p1 q1 r1 ');
  });

  it('does not lose a context change of the paused transition', async () => {
    const Theme = React.createContext('light');
    function Q1() {
      Scheduler.log('Q1');
      return React.useContext(Theme) + ' ';
    }
    function Z() {
      const [z, setZ] = useState(0);
      set.z = setZ;
      return `z${z}${React.useContext(Theme)} `;
    }
    function Q2() {
      return <Z />;
    }
    const children = (
      <div>
        <Q1 />
        <Q2 />
      </div>
    );
    function App() {
      const [theme, setTheme] = useState('light');
      set.theme = setTheme;
      return <Theme value={theme}>{children}</Theme>;
    }
    const root = await mount(<App />);
    startTransition(() => set.theme('dark'));
    await waitFor(['Q1']);
    ReactNoop.flushSync(() => set.z(1));
    await settle();
    expect(root).toMatchRenderedOutput(<div>dark z1dark </div>);
  });

  it('runs a transition that starts while an urgent update commits', async () => {
    function Cleanup() {
      const [value, setValue] = useState(0);
      set.cleanup = setValue;
      React.useLayoutEffect(
        () => () => startTransition(() => set.x(1)),
        [value],
      );
      return null;
    }
    const root = await mount(
      <>
        <Cleanup />
        <div>
          <State name="x" />
        </div>
        <Page />
      </>,
    );
    startTransition(() => set.page(1));
    await waitFor(['row']);
    ReactNoop.flushSync(() => set.cleanup(1));
    await settle();
    expect(root).toMatchRenderedOutput(
      <>
        <div>x1 </div>
        {'p1 '}
        {'q1 '}
        {'r1 '}
      </>,
    );
  });

  it('commits a class with the props it rendered with', async () => {
    const seen = [];
    let instance;
    class X extends React.Component {
      state = {};
      componentDidUpdate() {
        seen.push(this.props.page);
      }
      render() {
        instance = this;
        Scheduler.log('X');
        return `x${this.props.page} `;
      }
    }
    function App() {
      const [page, setPage] = useState(0);
      set.both = setPage;
      return (
        <>
          <X page={page} />
          <Row text={'r' + page} />
        </>
      );
    }
    const root = await mount(<App />);
    startTransition(() => set.both(1));
    await waitFor(['X']);
    ReactNoop.flushSync(() => instance.setState(() => null));
    await settle();
    expect(root).toMatchRenderedOutput('x1 r1');
    expect(seen[seen.length - 1]).toBe(1);
    expect(instance.props.page).toBe(1);
  });

  it('continues a deferred render', async () => {
    let rows = 0;
    const List = React.memo(function List({text}) {
      return ['1', '2', '3', '4'].map(n => <Item key={n} text={text + n} />);
    });
    function Item({text}) {
      rows++;
      Scheduler.log('item');
      return text;
    }
    function App() {
      const [text, setText] = useState('a');
      set.text = setText;
      return <List text={React.useDeferredValue(text)} />;
    }
    await mount(
      <>
        <State name="input" />
        <App />
      </>,
    );
    rows = 0;
    ReactNoop.flushSync(() => set.text('b'));
    Scheduler.unstable_clearLog();
    await waitFor(['item', 'item']);
    ReactNoop.flushSync(() => set.input(1));
    await settle();
    expect(rows).toBe(gate(f => f.enableResumingInterruptedRenders) ? 4 : 6);
  });
});
