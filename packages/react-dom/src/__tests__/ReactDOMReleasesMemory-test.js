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
let assertLog;
let container;

// With two fibers per node, the one that isn't current still had what was
// rendered before, until the node updated again (#16087).
describe('ReactDOMReleasesMemory', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    ({act, assertLog} = require('internal-test-utils'));
    container = document.createElement('div');
  });

  // Whether something can still be found through the fibers of the container.
  function isReachable(target) {
    const key = Object.keys(container).find(name =>
      name.startsWith('__reactContainer'),
    );
    const seen = new Set([container[key]]);
    const found = [container[key]];
    while (found.length > 0) {
      const object = found.pop();
      if (object === target) {
        return true;
      }
      const values = [];
      const properties = Object.getOwnPropertyDescriptors(object);
      Object.keys(properties).forEach(name => {
        // What's only there in development, and what's outside of the tree.
        if (!name.startsWith('_debug') && name !== 'ownerDocument') {
          values.push(properties[name].value);
        }
      });
      if (object instanceof Map || object instanceof Set) {
        object.forEach((value, mapKey) => values.push(value, mapKey));
      }
      values.forEach(value => {
        if (
          (typeof value === 'object' || typeof value === 'function') &&
          value !== null &&
          !(value instanceof Node) &&
          !(value instanceof Window) &&
          !seen.has(value)
        ) {
          seen.add(value);
          found.push(value);
        }
      });
    }
    return false;
  }

  // @gate enablePermanentTree
  it('releases the previous state and props (#14380, #31705)', async () => {
    let setData;
    function Child({data}) {
      return <b>{data.name}</b>;
    }
    const first = {name: 'first'};
    const second = {name: 'second'};
    function App() {
      const [data, _setData] = React.useState(first);
      setData = _setData;
      return <Child data={data} />;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    expect(isReachable(first)).toBe(true);
    await act(() => setData(second));
    expect(container.textContent).toBe('second');
    expect(isReachable(second)).toBe(true);
    expect(isReachable(first)).toBe(false);
  });

  // @gate enablePermanentTree
  it('releases rows that were removed (#13702)', async () => {
    let setRows;
    function Row({row}) {
      return <li>{row.id}</li>;
    }
    const rows = [{id: 1}, {id: 2}, {id: 3}];
    function App() {
      const [current, _setRows] = React.useState(rows);
      setRows = _setRows;
      return (
        <ul>
          {current.map(row => (
            <Row key={row.id} row={row} />
          ))}
        </ul>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    await act(() => setRows([rows[0]]));
    expect(container.textContent).toBe('1');
    expect(rows.map(isReachable)).toEqual([true, false, false]);
  });

  // @gate enablePermanentTree
  it('releases what an unmounted component had created (#30727)', async () => {
    let setShown;
    let created;
    function Child({onCreate}) {
      React.useImperativeHandle(onCreate, () => {
        created = {name: 'created'};
        return created;
      }, []);
      return null;
    }
    function App() {
      const [isShown, _setShown] = React.useState(false);
      setShown = _setShown;
      const [value, setValue] = React.useState(null);
      return (
        <div>
          {isShown ? <Child onCreate={setValue} /> : null}
          {value === null ? 'none' : value.name}
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    await act(() => setShown(true));
    expect(container.textContent).toBe('created');
    expect(isReachable(created)).toBe(true);
    await act(() => setShown(false));
    expect(container.textContent).toBe('none');
    expect(isReachable(created)).toBe(false);
  });

  // @gate enablePermanentTree
  it('releases the dependencies of an effect that ran again (#14057)', async () => {
    let setItems;
    const all = [];
    function create() {
      const items = {count: all.length};
      all.push(items);
      return items;
    }
    function Child({items}) {
      React.useEffect(() => () => {}, [items]);
      return items.count;
    }
    function App() {
      const [items, _setItems] = React.useState(create);
      setItems = _setItems;
      return <Child items={items} />;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    for (let i = 0; i < 3; i++) {
      const items = create();
      await act(() => setItems(items));
    }
    expect(container.textContent).toBe('3');
    expect(all.map(isReachable)).toEqual([false, false, false, true]);
  });

  // @gate enablePermanentTree
  it('does not render again if the state is the same (#18098)', async () => {
    let setCount;
    function App() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      Scheduler.log('render ' + count);
      return count;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    assertLog(['render 0']);
    await act(() => setCount(1));
    assertLog(['render 1']);
    await act(() => setCount(1));
    assertLog([]);
    await act(() => setCount(count => count));
    assertLog([]);
  });

  // @gate enablePermanentTree
  it('releases updates that return the same state (#21706, #28981)', async () => {
    let setCount;
    function App() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return count;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    const update = count => count;
    update.data = {};
    await act(() => setCount(update));
    expect(isReachable(update)).toBe(false);
  });

  // @gate enablePermanentTree
  it('does not render again if an effect sets the same state (#26936)', async () => {
    let setCount;
    function App() {
      const [count, _setCount] = React.useState(0);
      const [other, setOther] = React.useState(0);
      setCount = _setCount;
      React.useEffect(() => {
        setOther(other);
      }, [count, other]);
      Scheduler.log('render ' + count);
      return count;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    assertLog(['render 0']);
    await act(() => setCount(1));
    assertLog(['render 1']);
  });

  it('keeps an update that is only the same as in an unfinished render', async () => {
    const {waitFor, waitForAll} = require('internal-test-utils');
    let setFlag;
    let setValue;
    function Slow({name}) {
      Scheduler.log(name);
      return null;
    }
    function Child({flag}) {
      const [value, _setValue] = React.useState(flag);
      const [previousFlag, setPreviousFlag] = React.useState(flag);
      setValue = _setValue;
      if (flag !== previousFlag) {
        setPreviousFlag(flag);
        _setValue(flag);
      }
      return String(value);
    }
    function App() {
      const [flag, _setFlag] = React.useState(true);
      setFlag = _setFlag;
      return (
        <>
          <Child flag={flag} />
          <Slow flag={flag} name="a" />
          <Slow flag={flag} name="b" />
        </>
      );
    }
    global.IS_REACT_ACT_ENVIRONMENT = false;
    const root = ReactDOMClient.createRoot(container);
    root.render(<App />);
    await waitForAll(['a', 'b']);
    React.startTransition(() => setFlag(false));
    await waitFor(['a']);
    // The unfinished render has set it to false as well, but isn't on the
    // screen.
    ReactDOM.flushSync(() => setValue(false));
    expect(container.textContent).toBe('false');
  });

  // @gate enablePermanentTree
  it('releases a render that was abandoned once its parent renders again', async () => {
    const {waitFor} = require('internal-test-utils');
    let setApp;
    const Child = React.memo(({data}) => {
      Scheduler.log(data.name);
      return (
        <p>
          <b title={data.name}>
            <i>{data.name}</i>
          </b>
        </p>
      );
    });
    // With this, it has another fiber around it.
    const Compared = React.memo(
      ({data}) => <u title={data.name} />,
      (previous, next) => previous.data === next.data,
    );
    const Stateful = React.memo(({data}) => {
      React.useState(0);
      React.useEffect(() => {}, [data]);
      return (
        <article>
          <Child data={data} />
          <Compared data={data} />
        </article>
      );
    });
    const Slow = () => {
      Scheduler.log('Slow');
      return null;
    };
    const first = {name: 'first'};
    const abandoned = [];
    function App() {
      const [app, _setApp] = React.useState({data: first, count: 0});
      setApp = _setApp;
      return (
        <div title={app.count}>
          <Child data={app.data} />
          <section>
            <Stateful data={app.data} />
          </section>
          <Slow />
          <Slow />
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();
    for (let i = 0; i < 3; i++) {
      const data = {name: 'second' + i};
      abandoned.push(data);
      await act(async () => {
        React.startTransition(() => setApp({data, count: i}));
        await waitFor([data.name, data.name, 'Slow']);
        ReactDOM.flushSync(() => setApp({data: first, count: i}));
      });
      Scheduler.unstable_clearLog();
    }
    await act(() => setApp({data: first, count: 10}));
    Scheduler.unstable_clearLog();
    expect(container.textContent).toBe('firstfirst');
    expect(abandoned.map(isReachable)).toEqual([false, false, false]);
  });

  // What the reconciler keeps in its own variables can't be found from the container.
  it('releases elements that were created before a sibling needed a fiber', async () => {
    require('v8').setFlagsFromString('--expose_gc');
    const collectGarbage = require('vm').runInNewContext('gc');
    const {setImmediate} = require('timers');
    const created = [];
    const createElement = document.createElement;
    document.createElement = function (...args) {
      const node = createElement.apply(this, args);
      created.push(new WeakRef(node));
      return node;
    };
    let setOpen;
    try {
      const App = () => {
        const [isOpen, _setOpen] = React.useState(false);
        setOpen = _setOpen;
        return (
          <p>
            {isOpen ? <b>first</b> : null}
            {/* Another key needs a fiber. */}
            <i key={isOpen ? 'open' : 'closed'}>second</i>
          </p>
        );
      };
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      await act(() => setOpen(true));
      expect(container.innerHTML).toBe('<p><b>first</b><i>second</i></p>');
      await act(() => root.unmount());
    } finally {
      delete document.createElement;
      setOpen = null;
    }
    // Weak references are kept until the current task is done.
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setImmediate(resolve));
      collectGarbage();
    }
    const kept = created.map(ref => ref.deref()).filter(Boolean);
    expect(kept.map(node => node.outerHTML)).toEqual([]);
  });

  // @gate enablePermanentTree
  it('releases what a class rendered with before', async () => {
    const {waitFor} = require('internal-test-utils');
    let setData;
    class Row extends React.Component {
      render() {
        Scheduler.log(this.props.data.name);
        return <b title={this.props.data.name}>{this.props.data.name}</b>;
      }
    }
    const Slow = () => {
      Scheduler.log('Slow');
      return null;
    };
    const objects = [0, 1, 2, 3, 4].map(i => ({name: 'data' + i}));
    function App() {
      const [data, _setData] = React.useState(objects[0]);
      setData = _setData;
      return (
        <div>
          <p>
            <Row data={data} />
          </p>
          <Slow />
          <Slow />
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    const update = async callback => {
      await act(callback);
      Scheduler.unstable_clearLog();
    };
    await update(() => root.render(<App />));
    await update(() => setData(objects[1]));
    await update(() => setData(objects[2]));
    expect(container.textContent).toBe('data2');
    expect(objects.map(isReachable)).toEqual([
      false,
      false,
      true,
      false,
      false,
    ]);

    // And if a render is abandoned.
    await update(async () => {
      React.startTransition(() => setData(objects[3]));
      await waitFor(['data3', 'Slow']);
      ReactDOM.flushSync(() => setData(objects[2]));
    });
    await update(() => setData(objects[4]));
    expect(objects.map(isReachable)).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
  });
});
