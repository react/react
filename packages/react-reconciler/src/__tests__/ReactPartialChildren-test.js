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
let useState;

// If only some of the children of a node have work, the others may not be
// visited. These are things that still have to know about them.
describe('ReactPartialChildren', () => {
  let set;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({useState} = React);
    ({act, assertLog} = require('internal-test-utils'));
    set = {};
  });

  function State({name}) {
    const [value, setValue] = useState(0);
    set[name] = setValue;
    return <span prop={name + value} />;
  }

  async function render(element) {
    const root = ReactNoop.createRoot();
    await act(() => root.render(element));
    return root;
  }

  it('creates a text node if the renderer stops setting the text itself', async () => {
    function App() {
      const [hasTextNode, setHasTextNode] = useState(false);
      set.hasTextNode = setHasTextNode;
      return (
        <section>
          <p hasTextNode={hasTextNode}>same</p>
        </section>
      );
    }
    const root = await render(<App />);
    const getParagraph = () => root.getChildren()[0].children[0];
    expect(getParagraph().text).toBe('same');
    expect(getParagraph().children).toEqual([]);
    await act(() => set.hasTextNode(true));
    expect(getParagraph().text).toBe(null);
    expect(getParagraph().children.map(child => child.text)).toEqual(['same']);
    await act(() => set.hasTextNode(false));
    expect(getParagraph().text).toBe('same');
    expect(getParagraph().children).toEqual([]);
  });

  // @gate enablePermanentTree
  it('does not update elements if only something inside of them changed', async () => {
    const Count = ({count}) => <b prop={count} />;
    function App() {
      const [count, setCount] = useState(0);
      set.count = setCount;
      return (
        <section hidden={false}>
          <p>
            <Count count={count} />
          </p>
          <p>
            <i prop={count} />
          </p>
        </section>
      );
    }
    const root = await render(<App />);
    ReactNoop.startTrackingHostCounters();
    await act(() => set.count(1));
    // Only the ones with the count.
    expect(ReactNoop.stopTrackingHostCounters().hostUpdateCounter).toBe(2);
    expect(root).toMatchRenderedOutput(
      <section>
        <p>
          <b prop={1} />
        </p>
        <p>
          <i prop={1} />
        </p>
      </section>,
    );
  });

  // @gate enablePermanentTree
  it('only skips elements with equal props if the renderer allows it', async () => {
    async function countUpdates(Type) {
      function App() {
        set.count = useState(0)[1];
        return (
          <section>
            <Type hidden={false} />
            <p>
              <Type hidden={false} />
            </p>
          </section>
        );
      }
      await render(<App />);
      ReactNoop.startTrackingHostCounters();
      await act(() => set.count(1));
      return ReactNoop.stopTrackingHostCounters().hostUpdateCounter;
    }
    expect(await countUpdates('i')).toBe(0);
    // This is one that the renderer doesn't want to skip.
    expect(await countUpdates('always-update')).toBeGreaterThanOrEqual(2);
  });

  it('moves all host nodes of a component of which only a part changed', async () => {
    const Part = React.memo(({name}) => <span prop={name} />);
    function Item({name}) {
      return (
        <>
          <Part name={name + ':first'} />
          <State name={name} />
          <Part name={name + ':last'} />
        </>
      );
    }
    function List() {
      const [items, setItems] = useState(['a', 'b', 'c']);
      set.items = setItems;
      return items.map(name => <Item key={name} name={name} />);
    }
    const root = await render(<List />);
    await act(() => {
      set.a(1);
      set.items(['b', 'c', 'a']);
    });
    expect(root).toMatchRenderedOutput(
      <>
        <span prop="b:first" />
        <span prop="b0" />
        <span prop="b:last" />
        <span prop="c:first" />
        <span prop="c0" />
        <span prop="c:last" />
        <span prop="a:first" />
        <span prop="a1" />
        <span prop="a:last" />
      </>,
    );
  });

  it('inserts before a sibling that did not change', async () => {
    function Maybe({name}) {
      const [isShown, setIsShown] = useState(false);
      set[name] = setIsShown;
      return isShown ? <span prop={name} /> : null;
    }
    const root = await render(
      <div>
        <Maybe name="1" />
        <>
          <Maybe name="2" />
        </>
        <>
          <span prop="static" />
        </>
        <Maybe name="3" />
      </div>,
    );
    await act(() => set[2](true));
    await act(() => set[3](true));
    await act(() => set[1](true));
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="1" />
        <span prop="2" />
        <span prop="static" />
        <span prop="3" />
      </div>,
    );
  });

  it('updates a consumer next to a component that has an update', async () => {
    const Theme = React.createContext('light');
    const Consumer = React.memo(() => <span prop={React.useContext(Theme)} />);
    const Wrapper = React.memo(() => <Consumer />);
    const children = (
      <div>
        <State name="a" />
        <Wrapper />
        <Consumer />
      </div>
    );
    function App() {
      const [theme, setTheme] = useState('light');
      set.theme = setTheme;
      return <Theme value={theme}>{children}</Theme>;
    }
    const root = await render(<App />);
    await act(() => {
      set.a(1);
      set.theme('dark');
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="a1" />
        <span prop="dark" />
        <span prop="dark" />
      </div>,
    );
  });

  it('mounts all effects of a tree that is shown together with an update', async () => {
    function Effect({name}) {
      const [value, setValue] = useState(0);
      set[name] = setValue;
      React.useLayoutEffect(() => {
        Scheduler.log('mount ' + name + value);
        return () => Scheduler.log('unmount ' + name + value);
      }, [name, value]);
      return null;
    }
    const children = (
      <div>
        <Effect name="a" />
        <Effect name="b" />
        <Effect name="c" />
      </div>
    );
    function App() {
      const [mode, setMode] = useState('visible');
      set.mode = setMode;
      return <React.Activity mode={mode}>{children}</React.Activity>;
    }
    await render(<App />);
    assertLog(['mount a0', 'mount b0', 'mount c0']);
    await act(() => set.mode('hidden'));
    assertLog(['unmount a0', 'unmount b0', 'unmount c0']);
    await act(() => {
      set.b(1);
      set.mode('visible');
    });
    assertLog(['mount a0', 'mount b1', 'mount c0']);
  });

  it('settles if data arrives for a boundary that was deleted', async () => {
    let resolve;
    const data = new Promise(r => (resolve = r));
    function Data() {
      const [isLoading, setIsLoading] = useState(false);
      set.load = setIsLoading;
      return isLoading ? React.use(data) : 'ready';
    }
    function App() {
      const [isShown, setIsShown] = useState(true);
      set.shown = setIsShown;
      return (
        <div>
          {isShown ? (
            <React.Suspense fallback="loading">
              <Data />
            </React.Suspense>
          ) : null}
        </div>
      );
    }
    const root = await render(<App />);
    await act(() => ReactNoop.flushSync(() => set.load(true)));
    expect(root).toMatchRenderedOutput(<div>loading</div>);
    await act(() => ReactNoop.flushSync(() => set.shown(false)));
    await act(() => resolve('data'));
    expect(root).toMatchRenderedOutput(<div />);
    expect(Scheduler.unstable_hasPendingWork()).toBe(false);
  });

  it('continues to work after an error in a list with an update', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error !== null
          ? 'caught ' + this.state.error.message
          : this.props.children;
      }
    }
    function Throws() {
      const [shouldThrow, setShouldThrow] = useState(false);
      set.error = setShouldThrow;
      if (shouldThrow) {
        throw new Error('oops');
      }
      return 'fine';
    }
    const root = await render(
      <div>
        <State name="a" />
        <ErrorBoundary>
          <State name="b" />
          <Throws />
        </ErrorBoundary>
        <State name="c" />
      </div>,
    );
    await act(() => set.error(true));
    await act(() => set.c(1));
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="a0" />
        caught oops
        <span prop="c1" />
      </div>,
    );
  });

  it('updates a context that became the child of an element', async () => {
    const Theme = React.createContext('light');
    function Provider({children}) {
      const [theme, setTheme] = useState('light');
      set.theme = setTheme;
      return <Theme value={theme}>{children}</Theme>;
    }
    function Child() {
      const [isOn, setIsOn] = useState(false);
      set.isOn = setIsOn;
      return <div>{isOn ? Theme : 'off'}</div>;
    }
    const root = await render(
      <Provider>
        <Child />
      </Provider>,
    );
    expect(root).toMatchRenderedOutput(<div>off</div>);
    await act(() => set.isOn(true));
    expect(root).toMatchRenderedOutput(<div>light</div>);
    await act(() => set.theme('dark'));
    expect(root).toMatchRenderedOutput(<div>dark</div>);
  });

  // @gate enableOptimisticKey
  it('remounts a child that had an optimistic key if its key changes later', async () => {
    let mounts = 0;
    function Item() {
      const [mount] = useState(() => ++mounts);
      return 'mount ' + mount;
    }
    function App() {
      const [id, setId] = useState(React.optimisticKey);
      set.id = setId;
      return (
        <div>
          <Item key={id} />
        </div>
      );
    }
    const root = await render(<App />);
    await act(() => set.id('a'));
    expect(root).toMatchRenderedOutput(<div>mount 1</div>);
    await act(() => set.id('b'));
    expect(root).toMatchRenderedOutput(<div>mount 2</div>);
  });

  it('keeps text that a persistent renderer created again', async () => {
    jest.resetModules();
    React = require('react');
    const PersistentNoop = require('react-noop-renderer/persistent');
    ({act} = require('internal-test-utils'));
    const App = ({first, second}) => (
      <div>
        {first}
        <b>{second}</b>
      </div>
    );
    const root = PersistentNoop.createRoot();
    await act(() => root.render(<App first="a" second="a" />));
    await act(() => root.render(<App first="b" second="a" />));
    await act(() => root.render(<App first="b" second="b" />));
    expect(root).toMatchRenderedOutput(
      <div>
        b<b>b</b>
      </div>,
    );
  });

  // @gate enableProfilerTimer
  it('does not count the time of a render that was abandoned', async () => {
    const times = [];
    function Slow({name, time}) {
      const [value, setValue] = useState(0);
      set[name] = setValue;
      Scheduler.unstable_advanceTime(value === 0 ? 1 : time);
      Scheduler.log(name + value);
      return value;
    }
    const root = await render(
      <React.Profiler
        id="test"
        onRender={(id, phase, actualDuration) => times.push(actualDuration)}>
        <div>
          <Slow name="a" time={100} />
          <Slow name="b" time={5} />
          <Slow name="c" time={1} />
        </div>
      </React.Profiler>,
    );
    assertLog(['a0', 'b0', 'c0']);
    times.length = 0;
    const {waitFor} = require('internal-test-utils');
    React.startTransition(() => {
      set.a(1);
      set.c(1);
    });
    await waitFor(['a1']);
    ReactNoop.flushSync(() => set.b(1));
    expect(times).toEqual([5]);
    Scheduler.unstable_clearLog();
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput(<div>111</div>);
  });

  describe('in a long list', () => {
    let setTheme;
    async function renderList() {
      const Context = React.createContext(0);
      const Themed = React.memo(function Themed({name}) {
        return <span prop={name + ':' + React.useContext(Context)} />;
      });
      const children = Array.from({length: 60}, (_, index) =>
        index % 20 === 5 ? (
          <Themed key={index} name={'themed' + index} />
        ) : (
          <State key={index} name={'row' + index + ':'} />
        ),
      );
      function App() {
        const [theme, _setTheme] = useState(0);
        setTheme = _setTheme;
        return (
          <Context value={theme}>
            <div>{children}</div>
          </Context>
        );
      }
      return render(<App />);
    }
    // What isn't 0.
    function getChanged(root) {
      return root
        .getChildrenAsJSX()
        .props.children.map(child => child.props.prop)
        .filter(prop => !prop.endsWith(':0'));
    }

    it('updates several rows', async () => {
      const root = await renderList();
      await act(() => set['row40:'](1));
      expect(getChanged(root)).toEqual(['row40:1']);
      await act(() => {
        set['row50:'](1);
        set['row41:'](1);
        set['row2:'](1);
      });
      expect(getChanged(root)).toEqual([
        'row2:1',
        'row40:1',
        'row41:1',
        'row50:1',
      ]);
    });

    it('updates a row while another one has an update that waits', async () => {
      const root = await renderList();
      await act(async () => {
        React.startTransition(() => set['row40:'](1));
        ReactNoop.flushSync(() => set['row50:'](1));
        expect(getChanged(root)).toEqual(['row50:1']);
        ReactNoop.flushSync(() => set['row51:'](1));
        expect(getChanged(root)).toEqual(['row50:1', 'row51:1']);
      });
      expect(getChanged(root)).toEqual(['row40:1', 'row50:1', 'row51:1']);
      await act(() => set['row40:'](2));
      expect(getChanged(root)).toEqual(['row40:2', 'row50:1', 'row51:1']);
    });

    it('updates a row together with those that read a context', async () => {
      const root = await renderList();
      await act(() => {
        set['row40:'](1);
        setTheme(1);
      });
      expect(getChanged(root)).toEqual([
        'themed5:1',
        'themed25:1',
        'row40:1',
        'themed45:1',
      ]);
    });
  });
});
