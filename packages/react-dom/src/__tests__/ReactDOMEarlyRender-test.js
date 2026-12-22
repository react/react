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
let assertConsoleErrorDev;
let waitFor;
let waitForAll;

// A component renders while its parent compares its children. Its fiber only becomes
// a part of the tree if there's more to do than to update elements and its state. See
// ReactFiberEarlyRender.
describe('ReactDOMEarlyRender', () => {
  jest.setTimeout(600000);

  let container;
  let root;
  let setApp;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    ({
      act,
      assertLog,
      assertConsoleErrorDev,
      waitFor,
      waitForAll,
    } = require('internal-test-utils'));
    container = document.createElement('div');
    root = ReactDOMClient.createRoot(container);
  });

  // Renders what the function returns for a value that `setApp` changes.
  async function mount(render, initial) {
    function App() {
      const [value, setValue] = React.useState(initial);
      setApp = setValue;
      return render(value);
    }
    await act(() => root.render(<App />));
  }

  it('updates elements inside of nested components', async () => {
    const Inner = ({value}) => (
      <b title={value}>
        {value}
        <i>same</i>
      </b>
    );
    const Outer = ({value}) => (
      <p>
        <Inner value={value} />
      </p>
    );
    await mount(value => <Outer value={value} />, 'a');
    const inner = container.querySelector('b');
    await act(() => setApp('b'));
    await act(() => setApp('c'));
    expect(container.innerHTML).toBe('<p><b title="c">c<i>same</i></b></p>');
    expect(container.querySelector('b')).toBe(inner);
  });

  it('updates a component that returns something else', async () => {
    const outputs = {
      nothing: null,
      text: 'text',
      number: 1,
      element: <b>element</b>,
      other: <i>other</i>,
      list: [<b key="1">1</b>, <i key="2">2</i>],
      reversed: [<i key="2">2</i>, <b key="1">1</b>],
      fragment: (
        <>
          <b>1</b>
          <i>2</i>
        </>
      ),
      keyed: <React.Fragment key="a">keyed</React.Fragment>,
    };
    const Output = ({name}) => {
      Scheduler.log(name);
      return outputs[name];
    };
    await mount(name => {
      return (
        <div>
          <Output name={name} />
          <u />
        </div>
      );
    }, 'nothing');
    assertLog(['nothing']);
    const names = Object.keys(outputs);
    let current = 'nothing';
    const update = async name => {
      const isSame = name === current;
      current = name;
      await act(() => setApp(name));
      // It's not called again if it turns out to need a fiber.
      assertLog(isSame ? [] : [name]);
      const expected = document.createElement('div');
      const other = ReactDOMClient.createRoot(expected);
      await act(() => other.render(outputs[name]));
      expect(container.innerHTML).toBe(
        '<div>' + expected.innerHTML + '<u></u></div>',
      );
    };
    for (let i = 0; i < names.length; i++) {
      for (let j = 0; j < names.length; j++) {
        await update(names[i]);
        await update(names[j]);
      }
    }
  });

  it('renders a component that starts to use a hook', async () => {
    const Context = React.createContext('default');
    const promise = Promise.resolve('data');
    let setState;
    const hooks = {
      none: () => 'none',
      state: () => {
        const [state, setValue] = React.useState('state');
        setState = setValue;
        return state;
      },
      context: () => React.useContext(Context),
      use: () => React.use(Context),
      promise: () => React.use(promise),
      caught: () => {
        try {
          return React.useContext(Context);
        } catch {
          return 'wrong';
        }
      },
    };
    const expected = {
      none: 'none',
      state: 'state',
      context: 'value',
      use: 'value',
      promise: 'data',
      caught: 'value',
    };
    for (const name in hooks) {
      // One for each, because using different hooks isn't allowed.
      const Component = ({isUsing}) => (
        <b>{isUsing ? hooks[name]() : 'before'}</b>
      );
      await mount(isUsing => {
        return (
          <Context value="value">
            <p>
              <Component isUsing={isUsing} />
            </p>
          </Context>
        );
      }, false);
      expect(container.textContent).toBe('before');
      if (__DEV__ && name !== 'none') {
        // It warns that the hooks changed. That's not what this is about.
        jest.spyOn(console, 'error').mockImplementation(() => {});
      }
      await act(() => setApp(true));
      expect(container.textContent).toBe(expected[name]);
      if (name === 'state') {
        await act(() => setState('changed'));
        expect(container.textContent).toBe('changed');
      }
      if (__DEV__ && name !== 'none') {
        console.error.mockRestore();
      }
      await act(() => root.render(null));
    }
  });

  it('suspends with several promises', async () => {
    const resolvers = {};
    const cache = {};
    const read = name => {
      if (cache[name] === undefined) {
        cache[name] = new Promise(resolve => (resolvers[name] = resolve));
      }
      return React.use(cache[name]);
    };
    const Component = ({names}) => {
      Scheduler.log(names.join(' '));
      return <b>{names.map(read).join(' ')}</b>;
    };
    const change = async callback => {
      await act(callback);
      return Scheduler.unstable_clearLog();
    };
    await mount(names => {
      return (
        <React.Suspense fallback="Loading">
          <p>
            <Component names={names} />
          </p>
        </React.Suspense>
      );
    }, []);
    assertLog(['']);
    // The second time is after the fallback is shown.
    expect(await change(() => setApp(['a']))).toEqual(['a', 'a']);
    expect(container.textContent).toBe('Loading');
    await change(() => resolvers.a('A'));
    expect(container.textContent).toBe('A');
    // The first one is there already, and the others aren't.
    await change(() => setApp(['a', 'b', 'c']));
    expect(container.textContent).toBe('ALoading');
    await change(() => resolvers.b('B'));
    expect(container.textContent).toBe('ALoading');
    await change(() => resolvers.c('C'));
    expect(container.textContent).toBe('A B C');
    expect(await change(() => setApp(['c', 'a']))).toEqual(['c a']);
    expect(container.textContent).toBe('C A');
    // This one doesn't show the fallback. It continues where it stopped, and then
    // each promise has to be the one that was used in that place before.
    cache.d = Promise.resolve('D');
    await change(() => React.startTransition(() => setApp(['a', 'd'])));
    expect(container.textContent).toBe('A D');
  });

  it('shows the error of a component in the nearest boundary', async () => {
    class Boundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error !== null
          ? this.state.error.message
          : this.props.children;
      }
    }
    const Component = ({value}) => {
      if (value === 'throw') {
        throw new Error('Oops');
      }
      return <b>{value}</b>;
    };
    await mount(value => {
      return (
        <div>
          <Boundary>
            <p>
              <Component value={value} />
            </p>
          </Boundary>
          <p>
            <Component value={value === 'throw' ? 'outside' : value} />
          </p>
        </div>
      );
    }, 'a');
    await act(() => setApp('b'));
    expect(container.textContent).toBe('bb');
    await act(() => setApp('throw'));
    expect(container.textContent).toBe('Oopsoutside');
  });

  it('does not call a memoized component if its props are the same', async () => {
    const Memo = React.memo(({value}) => {
      Scheduler.log('Memo ' + value);
      return <b>{value}</b>;
    });
    const Outer = ({value}) => (
      <p title={value}>
        <Memo value={value > 1 ? 'big' : 'small'} />
      </p>
    );
    await mount(value => <Outer value={value} />, 0);
    assertLog(['Memo small']);
    await act(() => setApp(1));
    assertLog([]);
    await act(() => setApp(2));
    assertLog(['Memo big']);
    await act(() => setApp(3));
    assertLog([]);
    expect(container.innerHTML).toBe('<p title="3"><b>big</b></p>');
  });

  it('keeps the state of a component inside of one without hooks', async () => {
    let setCount;
    const Counter = ({value}) => {
      const [count, setValue] = React.useState(0);
      setCount = setValue;
      return <b>{value + count}</b>;
    };
    const Outer = ({value}) => (
      <p title={value}>
        <Counter value={value} />
      </p>
    );
    await mount(value => <Outer value={value} />, 'a');
    await act(() => setCount(1));
    await act(() => setApp('b'));
    expect(container.innerHTML).toBe('<p title="b"><b>b1</b></p>');
    await act(() => {
      setApp('c');
      setCount(2);
    });
    expect(container.innerHTML).toBe('<p title="c"><b>c2</b></p>');
  });

  it('keeps the state of a component that only updates elements', async () => {
    const set = {};
    const renders = [];
    const Counter = ({name, value}) => {
      const [count, setCount] = React.useState(0);
      const [log, dispatch] = React.useReducer((all, x) => all + x, '');
      const ref = React.useRef(0);
      const memo = React.useMemo(() => ({value}), [value]);
      const callback = React.useCallback(() => value, [value]);
      ref.current++;
      set[name] = {setCount, dispatch};
      renders.push(name);
      return (
        <b title={memo.value}>
          {name}:{count}
          {log}:{callback()}
        </b>
      );
    };
    await mount(value => {
      return (
        <div>
          <Counter name="a" value={value} />
          <p>
            <Counter name="b" value={value} />
          </p>
        </div>
      );
    }, 0);
    const setValue = setApp;
    await act(() => setValue(1));
    // Its queues still work after its state moved.
    await act(() => {
      set.b.setCount(c => c + 1);
      set.b.dispatch('x');
    });
    expect(container.textContent).toBe('a:0:1b:1x:1');
    await act(() => setValue(2));
    await act(() => {
      setValue(3);
      set.a.setCount(c => c + 5);
      set.b.dispatch('y');
    });
    expect(container.textContent).toBe('a:5:3b:1xy:3');
    expect(container.querySelectorAll('b')[1].title).toBe('3');
    // Setting the same state renders it at most once more, before it bails out.
    renders.length = 0;
    await act(() => set.a.setCount(5));
    expect(renders).not.toContain('b');
    expect(renders.length).toBeLessThan(2);
    // An update that isn't in the lanes of a render stays in the queue.
    React.startTransition(() => set.b.setCount(c => c + 10));
    ReactDOM.flushSync(() => setValue(4));
    expect(container.textContent).toBe('a:5:4b:1xy:4');
    await waitForAll([]);
    expect(container.textContent).toBe('a:5:4b:11xy:4');
  });

  it('names the component that updates another one while it renders', async () => {
    let setOther;
    const Other = () => {
      const [count, setCount] = React.useState(0);
      setOther = setCount;
      return count;
    };
    let didUpdate = false;
    const Culprit = ({value}) => {
      if (value === 1 && !didUpdate) {
        didUpdate = true;
        setOther(1);
      }
      return <b>{value}</b>;
    };
    await mount(value => {
      return (
        <div>
          <Other />
          <p>
            <Culprit value={value} />
          </p>
        </div>
      );
    }, 0);
    await act(() => setApp(1));
    assertConsoleErrorDev([
      'Cannot update a component (`Other`) while rendering a different component ' +
        '(`Culprit`). To locate the bad setState() call inside `Culprit`, ' +
        'follow the stack trace as described in ' +
        'https://react.dev/link/setstate-in-render\n' +
        '    in **/ReactDOMEarlyRender-test.js:**:** (at **)\n' +
        '    in App (at **)',
    ]);
    expect(container.textContent).toBe('11');
  });

  it('attaches and detaches inline refs in the same order as with fibers', async () => {
    const log = [];
    const ref = name => node => {
      log.push((node === null ? '-' : '+') + name);
    };
    const refWithCleanup = name => () => {
      log.push('+' + name);
      return () => log.push('-' + name);
    };
    class Class extends React.Component {
      render() {
        return <i ref={ref('in class')}>{this.props.value}</i>;
      }
    }
    const Effect = ({value}) => {
      React.useLayoutEffect(() => {
        log.push('layout');
        return () => log.push('cleanup layout');
      }, [value]);
      return value;
    };
    const Forwarded = React.forwardRef(({value}, forwarded) => (
      <u ref={forwarded}>{value}</u>
    ));
    const object = React.createRef();
    await mount(value => {
      return (
        <div ref={ref('div')}>
          <p ref={refWithCleanup('p')}>
            <b ref={ref('b')}>{value}</b>
          </p>
          <Class ref={ref('class')} value={value} />
          <Effect value={value} />
          <Forwarded ref={ref('forwarded')} value={value} />
          <em ref={value % 2 === 0 ? object : ref('em')} />
        </div>
      );
    }, 0);
    const attached = '+b +p +in class +class layout +forwarded' + ' EM +div';
    expect(log.splice(0).join(' ')).toBe(attached.replace(' EM', ''));
    expect(object.current).toBe(container.querySelector('em'));
    for (let i = 1; i < 4; i++) {
      await act(() => setApp(i));
      const isObject = i % 2 === 0;
      expect(log.splice(0).join(' ')).toBe(
        [
          '-b -p -in class -class cleanup layout -forwarded',
          isObject ? '-em' : '',
          '-div',
          attached.replace(' EM', isObject ? '' : ' +em'),
        ]
          .filter(Boolean)
          .join(' '),
      );
      expect(object.current).toBe(
        isObject ? container.querySelector('em') : null,
      );
    }
    await act(() => root.unmount());
    expect(log.sort()).toEqual(
      ['-b', '-class', '-div', '-em', '-forwarded', '-in class', '-p']
        .concat('cleanup layout')
        .sort(),
    );
  });

  it('keeps the state and lifecycle of classes', async () => {
    const log = [];
    const instances = {};
    class Counter extends React.Component {
      state = {count: 0, derived: null};
      static getDerivedStateFromProps(props) {
        return {derived: 'd' + props.value};
      }
      render() {
        instances[this.props.name] = this;
        log.push('render ' + this.props.name);
        return (
          <b title={this.state.derived}>
            {this.props.name}
            {this.props.value}
            {this.state.count}
          </b>
        );
      }
    }
    class Pure extends React.PureComponent {
      render() {
        log.push('render pure');
        return <i>{this.props.value}</i>;
      }
    }
    class Updated extends React.Component {
      componentDidUpdate(prevProps) {
        log.push(`updated ${prevProps.value} ${this.props.value}`);
      }
      render() {
        return this.props.value;
      }
    }
    await mount(value => {
      return (
        <div>
          <Counter name="a" value={value} />
          <p>
            <Counter name="b" value={value} />
            <Pure value="same" />
          </p>
          <Updated value={value} />
        </div>
      );
    }, 0);
    log.length = 0;
    await act(() => setApp(1));
    expect(log.splice(0)).toEqual(['render a', 'render b', 'updated 0 1']);
    await act(() => instances.b.setState(s => ({count: s.count + 1})));
    expect(log.splice(0)).toEqual(['render b']);
    await act(() => {
      setApp(2);
      instances.a.setState(s => ({count: s.count + 5}));
    });
    expect(log.splice(0)).toEqual(['render a', 'render b', 'updated 1 2']);
    expect(container.innerHTML).toBe(
      '<div><b title="d2">a25</b><p><b title="d2">b21</b><i>same</i></p>2</div>',
    );
    expect(instances.b.props.value).toBe(2);
  });

  it('runs effects if they have new dependencies', async () => {
    const log = [];
    const Effects = ({value, dependency}) => {
      React.useInsertionEffect(() => {
        log.push('insertion ' + dependency);
        return () => log.push('cleanup insertion ' + dependency);
      }, [dependency]);
      React.useLayoutEffect(() => {
        log.push('layout ' + dependency);
        return () => log.push('cleanup layout ' + dependency);
      }, [dependency]);
      React.useEffect(() => {
        log.push('passive ' + dependency);
        return () => log.push('cleanup passive ' + dependency);
      }, [dependency]);
      return <b>{value}</b>;
    };
    await mount(value => {
      return value === null ? null : (
        <p>
          <Effects value={value} dependency={Math.floor(value / 2)} />
        </p>
      );
    }, 0);
    expect(log.splice(0)).toEqual(['insertion 0', 'layout 0', 'passive 0']);
    await act(() => setApp(1));
    expect(container.textContent).toBe('1');
    expect(log.splice(0)).toEqual([]);
    await act(() => setApp(2));
    expect(container.textContent).toBe('2');
    expect(log.splice(0)).toEqual([
      'cleanup insertion 0',
      'insertion 1',
      'cleanup layout 0',
      'layout 1',
      'cleanup passive 0',
      'passive 1',
    ]);
    await act(() => setApp(3));
    expect(container.textContent).toBe('3');
    expect(log.splice(0)).toEqual([]);
    // The ones from the last render that had some are still there to clean up.
    await act(() => setApp(null));
    expect(log.splice(0)).toEqual([
      'cleanup insertion 1',
      'cleanup layout 1',
      'cleanup passive 1',
    ]);
  });

  // Some of these need a fiber for another reason, so both kinds are next to each other
  // and inside of each other.
  it('runs effects in the order of the tree', async () => {
    let seed = 1;
    const random = n => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    let log = [];
    const useEffects = (id, version) => {
      React.useInsertionEffect(() => {
        log.push('insertion ' + id);
        return () => log.push('cleanup insertion ' + id);
      }, [id, version]);
      React.useLayoutEffect(() => {
        log.push('layout ' + id);
        return () => log.push('cleanup layout ' + id);
      }, [id, version]);
      React.useEffect(() => {
        log.push('passive ' + id);
        return () => log.push('cleanup passive ' + id);
      }, [id, version]);
    };
    const Plain = ({id, version, children}) => {
      useEffects(id, version);
      return <b title={version}>{children}</b>;
    };
    const Memoized = React.memo(Plain, () => false);
    const Forwarded = React.forwardRef(({id, version, children}, ref) => {
      useEffects(id, version);
      React.useImperativeHandle(ref, () => id, [id]);
      return children;
    });
    const Reducer = ({id, version, children}) => {
      const [previous, setPrevious] = React.useState(version);
      if (previous !== version) {
        setPrevious(version);
      }
      useEffects(id, version);
      return <i>{children}</i>;
    };
    class NeedsFiber extends React.Component {
      getSnapshotBeforeUpdate() {
        return null;
      }
      componentDidUpdate() {}
      render() {
        return <u title={this.props.version}>{this.props.children}</u>;
      }
    }
    class Class extends React.Component {
      componentDidUpdate(previousProps) {
        if (previousProps.version !== this.props.version) {
          log.push('update ' + this.props.id);
        }
      }
      render() {
        return <em title={this.props.version}>{this.props.children}</em>;
      }
    }
    const types = [
      Plain,
      Memoized,
      Forwarded,
      Reducer,
      Class,
      NeedsFiber,
      'span',
    ];
    let nextId = 0;
    const createNode = depth => ({
      id: nextId++,
      type: types[random(types.length)],
      version: 0,
      children: Array.from({length: depth === 0 ? 0 : random(4)}, () =>
        createNode(depth - 1),
      ),
    });
    const toElement = node =>
      React.createElement(
        node.type,
        typeof node.type === 'string'
          ? {title: node.version}
          : {id: node.id, version: node.version},
        node.children.length === 0
          ? node.version
          : React.createElement(
              React.Fragment,
              null,
              ...node.children.map(toElement),
            ),
      );
    // The ones with effects that changed, with children before their parents.
    const update = (node, changed) => {
      node.children.forEach(child => update(child, changed));
      if (random(2) === 0) {
        node.version++;
        if (typeof node.type !== 'string' && node.type !== NeedsFiber) {
          changed.push({id: node.id, isClass: node.type === Class});
        }
      }
      return changed;
    };
    for (let i = 0; i < 40; i++) {
      container = document.createElement('div');
      root = ReactDOMClient.createRoot(container);
      const tree = {type: 'span', id: nextId++, version: 0, children: []};
      while (tree.children.length < 3) {
        tree.children.push(createNode(3));
      }
      await mount(() => toElement(tree), 0);
      for (let j = 1; j < 5; j++) {
        const changed = update(tree, []);
        log = [];
        await act(() => setApp(j));
        const expected = [];
        const hooks = changed.filter(node => !node.isClass);
        hooks.forEach(({id}) =>
          expected.push(
            'cleanup insertion ' + id,
            'insertion ' + id,
            'cleanup layout ' + id,
          ),
        );
        changed.forEach(({id, isClass}) =>
          expected.push((isClass ? 'update ' : 'layout ') + id),
        );
        hooks.forEach(({id}) => expected.push('cleanup passive ' + id));
        hooks.forEach(({id}) => expected.push('passive ' + id));
        expect(log).toEqual(expected);
      }
      await act(() => root.unmount());
    }
  });

  it('shows the error of an effect in the nearest boundary', async () => {
    class Boundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error !== null
          ? 'Error: ' + this.state.error.message
          : this.props.children;
      }
    }
    const log = [];
    const phases = ['layout', 'passive', 'cleanup'];
    for (let i = 0; i < phases.length; i++) {
      const phase = phases[i];
      const Effect = ({value}) => {
        const useSomeEffect =
          phase === 'passive' ? React.useEffect : React.useLayoutEffect;
        useSomeEffect(() => {
          if (value === 1 && phase !== 'cleanup') {
            throw new Error(phase);
          }
          return () => {
            log.push('cleanup ' + phase + ' ' + value);
            if (value === 0 && phase === 'cleanup') {
              throw new Error(phase);
            }
          };
        }, [value]);
        return <b>{value}</b>;
      };
      container = document.createElement('div');
      root = ReactDOMClient.createRoot(container);
      await mount(
        value => (
          <div>
            <Boundary>
              <p>
                <Effect value={value} />
              </p>
            </Boundary>
            <i>{value}</i>
          </div>
        ),
        0,
      );
      await act(() => setApp(1));
      expect(container.innerHTML).toBe(
        '<div>Error: ' + phase + '<i>1</i></div>',
      );
      expect(log.splice(0)[0]).toBe('cleanup ' + phase + ' 0');
    }
  });

  it('runs effects that updated while they were hidden once they are shown', async () => {
    const log = [];
    const Effect = ({value}) => {
      React.useLayoutEffect(() => {
        log.push('layout ' + value);
        return () => log.push('cleanup layout ' + value);
      }, [value]);
      React.useEffect(() => {
        log.push('passive ' + value);
        return () => log.push('cleanup passive ' + value);
      }, [value]);
      return <b>{value}</b>;
    };
    await mount(
      ({value, mode}) => (
        <React.Activity mode={mode}>
          <p>
            <Effect value={value} />
          </p>
        </React.Activity>
      ),
      {value: 0, mode: 'visible'},
    );
    expect(log.splice(0)).toEqual(['layout 0', 'passive 0']);
    await act(() => setApp({value: 0, mode: 'hidden'}));
    expect(log.splice(0)).toEqual(['cleanup layout 0', 'cleanup passive 0']);
    await act(() => setApp({value: 1, mode: 'hidden'}));
    await act(() => setApp({value: 2, mode: 'hidden'}));
    expect(log.splice(0)).toEqual([]);
    expect(container.textContent).toBe('2');
    await act(() => setApp({value: 2, mode: 'visible'}));
    expect(log.splice(0)).toEqual(['layout 2', 'passive 2']);
    await act(() => setApp({value: 3, mode: 'visible'}));
    expect(log.splice(0)).toEqual([
      'cleanup layout 2',
      'layout 3',
      'cleanup passive 2',
      'passive 3',
    ]);
  });

  it('calls componentDidUpdate with the previous props and state', async () => {
    const log = [];
    class Class extends React.Component {
      state = {derived: null};
      static getDerivedStateFromProps(props) {
        return {derived: 'derived ' + props.value};
      }
      componentDidUpdate(previousProps, previousState) {
        log.push([
          previousProps.value,
          previousState.derived,
          this.props.value,
          this.state.derived,
          container.textContent,
        ]);
      }
      render() {
        return <b>{this.props.value}</b>;
      }
    }
    const refs = [];
    await mount(
      value => (
        <p>
          <Class
            value={value}
            ref={instance => {
              if (instance !== null) {
                refs.push(log.length);
              }
            }}
          />
        </p>
      ),
      0,
    );
    await act(() => setApp(1));
    await act(() => setApp(2));
    expect(log).toEqual([
      [0, 'derived 0', 1, 'derived 1', '1'],
      [1, 'derived 1', 2, 'derived 2', '2'],
    ]);
    // It's attached after the lifecycle.
    expect(refs).toEqual([0, 1, 2]);
  });

  it('updates effect events before the effects of what is next to it', async () => {
    const log = [];
    const Component = ({value, id}) => {
      const onEvent = React.useEffectEvent(phase =>
        log.push(phase + ' ' + id + value),
      );
      React.useLayoutEffect(() => {
        onEvent('layout');
        return () => onEvent('cleanup');
      }, [value]);
      return <b>{value}</b>;
    };
    await mount(
      value => (
        <p>
          <Component id="a" value={value} />
          <i>
            <Component id="b" value={value} />
          </i>
        </p>
      ),
      0,
    );
    log.length = 0;
    await act(() => setApp(1));
    expect(log).toEqual(['cleanup a1', 'cleanup b1', 'layout a1', 'layout b1']);
  });

  it('adds elements with components inside of them', async () => {
    let calls = 0;
    const Text = ({text}) => {
      calls++;
      return text;
    };
    const Nested = ({value}) => (
      <>
        <i>{value}</i>
        <Text text={'nested' + value} />
      </>
    );
    await mount(
      value => (
        <div>
          {value % 2 === 1 ? (
            <p>
              <Text text={'text' + value} />
              <Nested value={value} />
            </p>
          ) : null}
        </div>
      ),
      0,
    );
    await act(() => setApp(1));
    expect(container.innerHTML).toBe('<div><p>text1<i>1</i>nested1</p></div>');
    // It didn't start over.
    expect(calls).toBe(2);
    await act(() => setApp(2));
    expect(container.innerHTML).toBe('<div></div>');
  });

  it('adds and removes components', async () => {
    const Context = React.createContext('default');
    let update;
    const Child = ({value}) => {
      const [count, setCount] = React.useState(() => {
        Scheduler.log('init');
        return 0;
      });
      update = setCount;
      const context = React.useContext(Context);
      return (
        <b title={React.useMemo(() => value + 1, [value])}>
          {context}
          {count}
        </b>
      );
    };
    const Wrapper = ({value}) => (
      <>
        <i>{value}</i>
        <Child value={value} />
      </>
    );
    await mount(
      ({value, isOpen}) => (
        <Context value={'c' + value}>
          <p>
            {isOpen ? <Wrapper value={value} /> : null}
            <u>{value}</u>
          </p>
        </Context>
      ),
      {value: 0, isOpen: false},
    );
    for (let value = 1; value < 4; value++) {
      await act(() => setApp({value, isOpen: true}));
      assertLog(['init']);
      const html = count =>
        `<p><i>${value}</i><b title="${value + 1}">c${value}${count}</b><u>${value}</u></p>`;
      expect(container.innerHTML).toBe(html(0));
      await act(() => update(5));
      expect(container.innerHTML).toBe(html(5));
      await act(() => setApp({value, isOpen: false}));
      expect(container.innerHTML).toBe(`<p><u>${value}</u></p>`);
    }
  });

  it('does not call an added component again if something in it needs a fiber', async () => {
    const Plain = ({name, children}) => {
      Scheduler.log(name);
      return <b>{children}</b>;
    };
    const Effect = () => {
      Scheduler.log('Effect');
      React.useEffect(() => {
        Scheduler.log('run');
        return () => Scheduler.log('cleanup');
      }, []);
      const [state] = React.useState('state');
      return state;
    };
    const same = <Plain name="same" />;
    await mount(
      isOpen => (
        <p>
          {isOpen ? (
            <Plain name="outer">
              {same}
              {same}
              <Plain name="inner">
                <Effect />
              </Plain>
              <Plain name="last" />
            </Plain>
          ) : null}
        </p>
      ),
      false,
    );
    await act(() => setApp(true));
    expect(container.innerHTML).toBe(
      '<p><b><b></b><b></b><b>state</b><b></b></b></p>',
    );
    assertLog(['outer', 'same', 'same', 'inner', 'Effect', 'last', 'run']);
    await act(() => setApp(false));
    expect(container.innerHTML).toBe('<p></p>');
    assertLog(['cleanup']);
  });

  it('changes what a component returns next to other nodes', async () => {
    const Toggle = ({show, name}) => (show ? <b title={name}>{name}</b> : null);
    const Switch = ({value}) =>
      value % 3 === 0 ? <i>i</i> : value % 3 === 1 ? 'text' : <u>u</u>;
    const Many = ({value}) => (
      <>
        {value % 2 === 1 ? <Toggle show={true} name="odd" /> : null}
        <Toggle show={value % 4 > 1} name="half" />
        {value > 4 ? 'big' : null}
      </>
    );
    const html = value =>
      '<div>' +
      (value % 2 === 1 ? '<b title="first">first</b>' : '') +
      ['<i>i</i>', 'text', '<u>u</u>'][value % 3] +
      '<p>same</p>' +
      (value % 2 === 1 ? '<b title="odd">odd</b>' : '') +
      (value % 4 > 1 ? '<b title="half">half</b>' : '') +
      (value > 4 ? 'big' : '') +
      (value % 2 === 1 ? '<b title="last">last</b>' : '') +
      '</div>';
    await mount(
      value => (
        <div>
          <Toggle show={value % 2 === 1} name="first" />
          <Switch value={value} />
          <p>same</p>
          <Many value={value} />
          <Toggle show={value % 2 === 1} name="last" />
        </div>
      ),
      0,
    );
    const same = container.querySelector('p');
    const values = [1, 2, 3, 4, 5, 6, 7, 5, 2, 0, 3, 1];
    for (let i = 0; i < values.length; i++) {
      await act(() => setApp(values[i]));
      expect(container.innerHTML).toBe(html(values[i]));
      expect(container.querySelector('p')).toBe(same);
    }
  });

  it('attaches and detaches refs that are added and removed', async () => {
    const log = [];
    const ref = name => node =>
      log.push(name + (node === null ? ' detached' : ' ' + node.nodeName));
    const element = ref('element');
    let mode = 'visible';
    let setMode;
    const Hidden = ({children}) => {
      [mode, setMode] = React.useState('visible');
      return <React.Activity mode={mode}>{children}</React.Activity>;
    };
    await mount(
      value => (
        <Hidden>
          <p>
            <b ref={value % 2 === 1 ? element : null}>{value}</b>
          </p>
        </Hidden>
      ),
      0,
    );
    expect(log.splice(0)).toEqual([]);
    await act(() => setApp(1));
    expect(log.splice(0)).toEqual(['element B']);
    // Everything around it knows that there's one now.
    await act(() => setMode('hidden'));
    expect(log.splice(0)).toEqual(['element detached']);
    await act(() => setMode('visible'));
    expect(log.splice(0)).toEqual(['element B']);
    await act(() => setApp(2));
    expect(log.splice(0)).toEqual(['element detached']);
    await act(() => setApp(3));
    expect(log.splice(0)).toEqual(['element B']);
    await act(() => root.unmount());
    expect(log.splice(0)).toEqual(['element detached']);
  });

  it('keeps updates to a component that updates itself while it renders', async () => {
    let update;
    const Derived = ({value}) => {
      const [previous, setPrevious] = React.useState(value);
      const [count, setCount] = React.useState(0);
      update = setCount;
      if (previous !== value) {
        setPrevious(value);
      }
      return (
        <b title={previous}>
          {value} {count}
        </b>
      );
    };
    await mount(
      value => (
        <p>
          <Derived value={value} />
        </p>
      ),
      0,
    );
    for (let value = 1; value < 5; value++) {
      await act(() => {
        setApp(value);
        update(count => count + 1);
      });
      expect(container.innerHTML).toBe(
        `<p><b title="${value}">${value} ${value * 2 - 1}</b></p>`,
      );
      await act(() => update(count => count + 1));
      expect(container.innerHTML).toBe(
        `<p><b title="${value}">${value} ${value * 2}</b></p>`,
      );
    }
  });

  it('updates through context providers inside of elements', async () => {
    const Context = React.createContext('default');
    let update;
    const Reader = () => {
      const [count, setCount] = React.useState(0);
      update = setCount;
      return (
        <b>
          {React.useContext(Context)} {count}
        </b>
      );
    };
    const Memoized = React.memo(() => <Reader />);
    const same = <Reader />;
    await mount(
      ({outer, inner}) => (
        <Context value={outer}>
          <p>
            <Reader />
            <Context value={inner}>
              <Reader />
              <i>
                <Memoized />
              </i>
              {same}
            </Context>
            <Reader />
          </p>
        </Context>
      ),
      {outer: 0, inner: 0},
    );
    const values = [
      [0, 1],
      [1, 1],
      [2, 2],
      [2, 2],
      [2, 3],
    ];
    for (let i = 0; i < values.length; i++) {
      const [outer, inner] = values[i];
      await act(() => setApp({outer, inner}));
      const read = value => '<b>' + value + ' 0</b>';
      expect(container.innerHTML).toBe(
        '<p>' +
          read(outer) +
          read(inner) +
          '<i>' +
          read(inner) +
          '</i>' +
          read(inner) +
          read(outer) +
          '</p>',
      );
    }
    await act(() => update(1));
    expect(container.querySelector('p').lastChild.textContent).toBe('2 1');
  });

  it('shows the fallback of a boundary inside of elements', async () => {
    const promises = new Map();
    const Content = ({value}) => {
      const [first] = React.useState(value);
      if (value === 2) {
        if (!promises.has(value)) {
          let resolve;
          const promise = new Promise(r => (resolve = r));
          promises.set(value, {promise, resolve});
        }
        React.use(promises.get(value).promise);
      }
      return (
        <b title={first}>
          {value}
          {value % 2 === 1 ? <u>odd</u> : null}
        </b>
      );
    };
    await mount(
      value => (
        <p>
          <i>{value}</i>
          <React.Suspense fallback={<s>{'loading ' + value}</s>}>
            <Content value={value} />
          </React.Suspense>
        </p>
      ),
      0,
    );
    expect(container.innerHTML).toBe('<p><i>0</i><b title="0">0</b></p>');
    await act(() => setApp(1));
    expect(container.innerHTML).toBe(
      '<p><i>1</i><b title="0">1<u>odd</u></b></p>',
    );
    await act(() => setApp(2));
    expect(container.querySelector('i').textContent).toBe('2');
    expect(container.querySelector('s').textContent).toBe('loading 2');
    expect(container.querySelector('b').style.display).toBe('none');
    await act(() => promises.get(2).resolve());
    expect(container.innerHTML).toBe(
      '<p><i>2</i><b title="0" style="">2</b></p>',
    );
    await act(() => setApp(3));
    expect(container.innerHTML).toBe(
      '<p><i>3</i><b title="0" style="">3<u>odd</u></b></p>',
    );
  });

  // An element with a key can have moved, so adding or removing it always takes the normal
  // way. The effects and the page have to be the same as without keys.
  it('adds and removes components with effects in the same order as with keys', async () => {
    let log = [];
    const useEffects = (id, version) => {
      React.useInsertionEffect(() => {
        log.push('insertion ' + id);
        return () => log.push('cleanup insertion ' + id);
      }, [version]);
      React.useLayoutEffect(() => {
        log.push('layout ' + id);
        return () => log.push('cleanup layout ' + id);
      }, [version]);
      React.useEffect(() => {
        log.push('passive ' + id);
        return () => log.push('cleanup passive ' + id);
      }, [version]);
    };
    const Effects = ({id, version, children}) => {
      log.push('render ' + id);
      useEffects(id, version);
      return <b title={version}>{children}</b>;
    };
    const Memoized = React.memo(Effects);
    const Forwarded = React.forwardRef(({id, version, children}, ref) => {
      log.push('render ' + id);
      useEffects(id, version);
      return children;
    });
    const Plain = ({id, version, children}) => {
      log.push('render ' + id);
      return children;
    };
    class Class extends React.Component {
      componentDidMount() {
        log.push('mount ' + this.props.id);
      }
      componentDidUpdate() {
        log.push('update ' + this.props.id);
      }
      componentWillUnmount() {
        log.push('unmount ' + this.props.id);
      }
      render() {
        log.push('render ' + this.props.id);
        return <u>{this.props.children}</u>;
      }
    }
    const types = [Effects, Memoized, Forwarded, Plain, Class, 'i', 'i'];
    const refs = new Map();
    const getRef = id => {
      if (!refs.has(id)) {
        refs.set(id, node =>
          log.push((node === null ? 'detach ' : 'attach ') + id),
        );
      }
      return refs.get(id);
    };
    const run = async (seed, withKeys) => {
      const random = n => {
        seed = (seed * 48271) % 2147483647;
        return seed % n;
      };
      let nextId = 0;
      const createNode = depth => ({
        id: nextId++,
        type: types[random(types.length)],
        hasRef: random(3) === 0,
        isVisible: random(3) !== 0,
        version: 0,
        children: Array.from({length: depth === 0 ? 0 : random(4)}, () =>
          createNode(depth - 1),
        ),
      });
      const toElement = (node, index) => {
        if (!node.isVisible) {
          return null;
        }
        const {type, id, version} = node;
        const props =
          type === 'i'
            ? {title: version, ref: node.hasRef ? getRef(id) : undefined}
            : type === Class && node.hasRef
              ? {id, version, ref: getRef(id)}
              : {id, version};
        if (withKeys) {
          props.key = index;
        }
        const children = node.children.map(toElement);
        // Without an array around them, they don't need keys.
        return React.createElement(
          type,
          props,
          React.createElement('s', {title: id}, ...children, 'x'),
        );
      };
      const update = node => {
        if (random(4) === 0) {
          node.isVisible = !node.isVisible;
        }
        if (random(3) === 0) {
          node.version++;
        }
        node.children.forEach(update);
      };
      container = document.createElement('div');
      root = ReactDOMClient.createRoot(container);
      const nodes = [createNode(3), createNode(3), createNode(3)];
      const results = [];
      log = [];
      const app = () =>
        React.createElement('div', null, ...nodes.map(toElement));
      await mount(app, 0);
      for (let i = 1; i < 8; i++) {
        nodes.forEach(update);
        await act(() => setApp(i));
        results.push(container.innerHTML, log);
        log = [];
      }
      await act(() => root.unmount());
      results.push(log);
      return results;
    };
    for (let seed = 1; seed <= 40; seed++) {
      const expected = await run(seed, true);
      expect(await run(seed, false)).toEqual(expected);
    }
  });

  it('can pause while it adds components', async () => {
    const Item = ({index}) => {
      Scheduler.log(index);
      return <b>{index}</b>;
    };
    const Page = () => (
      <div>
        {[0, 1, 2, 3].map(index => (
          <Item key={index} index={index} />
        ))}
      </div>
    );
    await mount(isOpen => <main>{isOpen ? <Page /> : null}</main>, false);
    React.startTransition(() => setApp(true));
    await waitFor([0, 1]);
    expect(container.innerHTML).toBe('<main></main>');
    await waitForAll([2, 3]);
    expect(container.textContent).toBe('0123');
  });

  it('reads contexts and stores', async () => {
    const Context = React.createContext('default');
    let data = 'store 0';
    const listeners = new Set();
    const subscribe = listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const Reader = ({value}) => {
      const context = React.useContext(Context);
      const stored = React.useSyncExternalStore(subscribe, () => data);
      return <b>{[value, context, stored].join()}</b>;
    };
    let setContext;
    const Provider = ({children}) => {
      const [context, _setContext] = React.useState('context 0');
      setContext = _setContext;
      return <Context value={context}>{children}</Context>;
    };
    await mount(value => {
      return (
        <Provider>
          <p>
            <Reader value={value} />
          </p>
        </Provider>
      );
    }, 0);
    for (let i = 0; i < 2; i++) {
      const isTransition = i === 1;
      const update = callback =>
        act(() =>
          isTransition ? React.startTransition(callback) : callback(),
        );
      await update(() => setApp(isTransition ? 2 : 1));
      const value = isTransition ? 2 : 1;
      expect(container.textContent).toContain(value + ',');
      await update(() => setContext('context ' + value));
      expect(container.textContent).toContain(',context ' + value);
      await act(() => {
        data = 'store ' + value;
        listeners.forEach(listener => listener());
      });
      expect(container.textContent).toBe(
        `${value},context ${value},store ${value}`,
      );
    }
    await act(() => root.unmount());
    expect(listeners.size).toBe(0);
  });

  it('keeps what the React Compiler memoized', async () => {
    const {c: useMemoCache} = require('react/compiler-runtime');
    let created = 0;
    const Compiled = ({value, same}) => {
      const cache = useMemoCache(2);
      let child;
      if (cache[0] !== same) {
        created++;
        child = <i>{same}</i>;
        cache[0] = same;
        cache[1] = child;
      } else {
        child = cache[1];
      }
      return (
        <b>
          {value}
          {child}
        </b>
      );
    };
    await mount(value => {
      return (
        <p>
          <Compiled value={value} same="same" />
        </p>
      );
    }, 0);
    for (let i = 1; i < 4; i++) {
      await act(() => setApp(i));
      expect(container.textContent).toBe(i + 'same');
    }
    expect(created).toBe(1);
  });

  it('can pause between components', async () => {
    const Row = ({value, index}) => {
      Scheduler.log(value + index);
      return <b>{value + index}</b>;
    };
    await mount(value => {
      return (
        <p>
          {[0, 1, 2, 3, 4].map(index => (
            <Row key={index} index={index} value={value} />
          ))}
        </p>
      );
    }, 'a');
    assertLog(['a0', 'a1', 'a2', 'a3', 'a4']);
    React.startTransition(() => setApp('b'));
    await waitFor(['b0', 'b1']);
    expect(container.textContent).toBe('a0a1a2a3a4');
    // The ones before the pause aren't called again.
    await waitForAll(['b2', 'b3', 'b4']);
    expect(container.textContent).toBe('b0b1b2b3b4');
  });

  it('continues a paused render after a component in it was removed', async () => {
    let setRows;
    const Row = ({value}) => {
      const [state, setState] = React.useState('');
      return (
        <li>
          <b>{value + state}</b>
          <i onClick={setState} />
        </li>
      );
    };
    const Rows = React.memo(({value}) => {
      const [rows, _setRows] = React.useState(['a', 'b']);
      setRows = _setRows;
      return rows.map(row => <Row key={row} value={row + value} />);
    });
    const Later = () => {
      Scheduler.log('Later');
      return null;
    };
    await mount(
      value => (
        <>
          <div>
            <ul>
              <Rows value={value} />
            </ul>
          </div>
          <p>{value === 0 ? <i>removed</i> : null}</p>
          <p>{value === 0 ? null : <i>added</i>}</p>
          <Later />
          <Later />
        </>
      ),
      0,
    );
    assertLog(['Later', 'Later']);
    React.startTransition(() => setApp(1));
    await waitFor(['Later']);
    ReactDOM.flushSync(() => setRows(['b']));
    assertLog([]);
    expect(container.textContent).toBe('b0removed');
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['Later']
        : ['Later', 'Later'],
    );
    expect(container.textContent).toBe('b1added');
  });

  it('attaches the next ref of an element after something in it was updated', async () => {
    let setChild;
    const Child = () => {
      const [state, setState] = React.useState(0);
      setChild = setState;
      return <b>{state}</b>;
    };
    const Later = () => {
      Scheduler.log('Later');
      return null;
    };
    await mount(
      value => (
        <>
          <div
            title={value}
            ref={node => {
              Scheduler.log((node ? 'attach ' : 'detach ') + value);
            }}>
            <Child />
          </div>
          <Later />
          <Later />
        </>
      ),
      0,
    );
    assertLog(['Later', 'Later', 'attach 0']);
    React.startTransition(() => setApp(1));
    await waitFor(['Later']);
    ReactDOM.flushSync(() => setChild(1));
    assertLog([]);
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['Later', 'detach 0', 'attach 1']
        : ['Later', 'Later', 'detach 0', 'attach 1'],
    );
    expect(container.innerHTML).toBe('<div title="1"><b>1</b></div>');
  });

  it('continues with the next props if another transition updated something inside', async () => {
    let setInner;
    let setShared;
    let setUrgent;
    const Inner = () => {
      const [state, setState] = React.useState(0);
      setInner = setState;
      return <i>{state}</i>;
    };
    // The transition that waits removes what the other one updates.
    const Outer = ({value}) => (
      <b title={value}>
        {value === 0 ? (
          <p>
            <Inner />
          </p>
        ) : null}
        <s>{value}</s>
      </b>
    );
    // Both transitions update this, so they have to commit together.
    const Shared = () => {
      const [state, setState] = React.useState(0);
      setShared = setState;
      return <u>{state}</u>;
    };
    const Urgent = () => {
      const [state, setState] = React.useState(0);
      setUrgent = setState;
      return <em>{state}</em>;
    };
    let resolve;
    const promise = new Promise(r => (resolve = r));
    const Data = ({value}) => {
      if (value === 1) {
        React.use(promise);
      }
      return null;
    };
    const Page = ({value}) => (
      <>
        <Outer value={value} />
        <Shared />
      </>
    );
    await mount(
      value => (
        <>
          <Page value={value} />
          <Urgent />
          <Data value={value} />
        </>
      ),
      0,
    );
    await act(() => {
      React.startTransition(() => {
        setApp(1);
        setShared(1);
      });
    });
    await act(() => {
      React.startTransition(() => {
        setInner(1);
        setShared(2);
      });
    });
    await act(() => setUrgent(1));
    expect(container.innerHTML).toBe(
      '<b title="0"><p><i>0</i></p><s>0</s></b><u>0</u><em>1</em>',
    );
    await act(() => resolve());
    expect(container.innerHTML).toBe(
      '<b title="1"><s>1</s></b><u>2</u><em>1</em>',
    );
  });

  // Two transitions that have to commit together, because both update `Shared`. The first
  // one waits for data, and the second one updates `Inner`, which the first one rendered
  // around already.
  async function updateInsideOfWaitingTransition(renderPage, expected) {
    let setInner;
    let setShared;
    const Inner = () => {
      const [state, setState] = React.useState(0);
      setInner = setState;
      return <i>{state}</i>;
    };
    const Shared = ({renderMore}) => {
      const [state, setState] = React.useState(0);
      setShared = setState;
      React.useLayoutEffect(() => {
        Scheduler.log('commit ' + container.textContent);
      }, [state]);
      return (
        <>
          <u>{state}</u>
          {renderMore && renderMore(state)}
        </>
      );
    };
    let resolve;
    const promise = new Promise(r => (resolve = r));
    const Data = ({value}) => {
      if (value === 1) {
        React.use(promise);
      }
      return null;
    };
    const Page = ({value}) => renderPage({value, Inner, Shared, Data});
    await mount(value => <Page value={value} />, 0);
    assertLog(['commit 000']);
    await act(() => {
      React.startTransition(() => {
        setApp(1);
        setShared(1);
      });
    });
    await act(() => {
      React.startTransition(() => {
        setInner(1);
        setShared(2);
      });
    });
    assertLog([]);
    await act(() => resolve());
    assertLog(['commit ' + expected]);
  }

  it('commits an update inside of a component that renders the same together with its transition', async () => {
    let Outer = null;
    await updateInsideOfWaitingTransition(({value, Inner, Shared, Data}) => {
      Outer =
        Outer ||
        class extends React.PureComponent {
          render() {
            return (
              <p>
                <Inner />
              </p>
            );
          }
        };
      return (
        <>
          <b title={value}>
            <s>{value}</s>
            <Outer />
          </b>
          <Shared />
          <Data value={value} />
        </>
      );
    }, '112');
  });

  it('commits an update inside of a boundary that suspended together with its transition', async () => {
    let Outer = null;
    await updateInsideOfWaitingTransition(({value, Inner, Shared, Data}) => {
      Outer =
        Outer ||
        (props => (
          <p>
            <s>{props.value}</s>
            <Inner />
          </p>
        ));
      return (
        <>
          <Shared
            renderMore={state =>
              // If a new boundary suspends first, what's next to `Data` below is left
              // for later.
              state === 2 && (
                <React.Suspense fallback="loading">
                  <Data value={1} />
                </React.Suspense>
              )
            }
          />
          <React.Suspense fallback="loading">
            <Data value={value} />
            <Outer value={value} />
          </React.Suspense>
        </>
      );
    }, '211');
  });

  it('continues to add portals and other nodes with their own instance', async () => {
    const recovered = [];
    container = document.createElement('div');
    root = ReactDOMClient.createRoot(container, {
      onRecoverableError: error => recovered.push(error.cause || error),
    });
    const portalContainer = document.createElement('div');
    const Transition = React.ViewTransition || React.Fragment;
    let setUrgent;
    const Urgent = () => {
      const [state, setState] = React.useState(0);
      setUrgent = setState;
      return <b>{state}</b>;
    };
    const Later = ({name}) => {
      Scheduler.log(name);
      return null;
    };
    const onRender = jest.fn();
    await mount(
      isShown => (
        <>
          <Urgent />
          {isShown && <Later key="1" name="first" />}
          {isShown && <Later key="2" name="second" />}
          {isShown &&
            ReactDOM.createPortal(<i>portal</i>, portalContainer, 'portal')}
          {isShown && (
            <React.Profiler key="3" id="profiler" onRender={onRender}>
              <i>profiler</i>
            </React.Profiler>
          )}
          {isShown && (
            <Transition key="4">
              <i>transition</i>
            </Transition>
          )}
        </>
      ),
      false,
    );
    React.startTransition(() => setApp(true));
    await waitFor(['first']);
    ReactDOM.flushSync(() => setUrgent(1));
    expect(container.innerHTML).toBe('<b>1</b>');
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['second']
        : ['first', 'second'],
    );
    expect(recovered).toEqual([]);
    expect(portalContainer.innerHTML).toBe('<i>portal</i>');
    expect(container.textContent).toBe('1profilertransition');
  });

  it('does not call a component again if one next to it needs a fiber', async () => {
    const Named = ({name}) => {
      Scheduler.log(name);
      return <b>{name}</b>;
    };
    const Changing = ({value}) => {
      Scheduler.log('Changing');
      return value % 2 === 0 ? <i>{value}</i> : <u>{value}</u>;
    };
    await mount(value => {
      return (
        <div>
          <p>
            <Named name={'first' + value} />
            <Named name={'second' + value} />
            <Changing value={value} />
          </p>
          <Named name={'last' + value} />
        </div>
      );
    }, 0);
    assertLog(['first0', 'second0', 'Changing', 'last0']);
    for (let i = 1; i < 4; i++) {
      await act(() => setApp(i));
      // The order may be different, but it's once for each.
      expect(Scheduler.unstable_clearLog().sort()).toEqual(
        ['Changing', 'first' + i, 'last' + i, 'second' + i].sort(),
      );
      expect(container.textContent).toBe(`first${i}second${i}${i}last${i}`);
    }
  });

  it('does not call a component again if the children around it moved', async () => {
    const Named = ({name}) => {
      Scheduler.log(name);
      return <b>{name}</b>;
    };
    await mount(value => {
      return (
        <p>
          <Named name={'first' + value} />
          {value % 2 === 0 ? <i /> : null}
          <Named name={'last' + value} />
        </p>
      );
    }, 0);
    assertLog(['first0', 'last0']);
    await act(() => setApp(1));
    assertLog(['first1', 'last1']);
    await act(() => setApp(2));
    assertLog(['first2', 'last2']);
    expect(container.innerHTML).toBe('<p><b>first2</b><i></i><b>last2</b></p>');
  });

  // Applies random updates to random apps. After each, the page has to be the same
  // as if it was rendered from scratch.
  // @gate enablePermanentTree
  it('tells DevTools about what updated without a fiber', async () => {
    const previousHook = global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    const updates = [];
    let renderer;
    global.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      inject(internals) {
        renderer = internals;
        return 1;
      },
      onCommitFiberRoot(id, fiberRoot) {
        const app = fiberRoot.current.child;
        renderer.forEachDirectUpdate(app, (fiber, previousProps, previous) => {
          updates.push([
            typeof fiber.type === 'string' ? fiber.type : fiber.type.name,
            previousProps.title,
            fiber.memoizedProps.title,
            previous === null ? null : previous.memoizedState.memoizedState,
            previous === null ? null : fiber.memoizedState.memoizedState,
          ]);
        });
      },
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
    };
    try {
      jest.resetModules();
      React = require('react');
      ReactDOMClient = require('react-dom/client');
      act = require('internal-test-utils').act;
      root = ReactDOMClient.createRoot(container);
      const Component = ({title}) => {
        const [first] = React.useState(title);
        const latest = React.useRef(first);
        return <b title={title}>{latest.current}</b>;
      };
      const Memoized = ({title}) => {
        const upper = React.useMemo(() => title.toUpperCase(), [title]);
        React.useLayoutEffect(() => {});
        React.useEffect(() => {}, [title]);
        return <i title={upper} />;
      };
      await mount(
        title => (
          <p>
            <Component title={title} />
            <Memoized title={title} />
          </p>
        ),
        'a',
      );
      expect(updates).toEqual([]);
      await act(() => setApp('b'));
      expect(updates).toEqual([
        ['b', 'a', 'b', null, null],
        ['Component', 'a', 'b', 'a', 'a'],
        ['i', 'A', 'B', null, null],
        ['Memoized', 'a', 'b', ['A', ['a']], ['B', ['b']]],
        ['p', undefined, undefined, null, null],
      ]);
      expect(container.innerHTML).toBe(
        '<p><b title="b">a</b><i title="B"></i></p>',
      );
    } finally {
      if (previousHook === undefined) {
        delete global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
      } else {
        global.__REACT_DEVTOOLS_GLOBAL_HOOK__ = previousHook;
      }
    }
  });

  it('updates random apps to what a new root renders', async () => {
    const Context = React.createContext(0);
    const Plain = ({node}) => create(node);
    const Memo = React.memo(({node}) => create(node));
    const WithHook = ({node}) => {
      const first = React.useMemo(() => node.text, [node.text]);
      return [first, <section key="a">{create(node)}</section>];
    };
    const WithContext = ({node}) => [
      React.useContext(Context),
      <section key="a">{create(node)}</section>,
    ];
    const WithEffects = ({node}) => {
      const [previous, setPrevious] = React.useState(node.text);
      React.useEffect(() => setPrevious(node.text), [node.text]);
      React.useLayoutEffect(() => {}, [node.isOdd]);
      return (
        <section title={previous}>
          {create(node)}
          {previous}
        </section>
      );
    };
    const WithDerivedState = ({node}) => {
      const [text, setText] = React.useState(node.text);
      if (text !== node.text) {
        setText(node.text);
      }
      const id = React.useId();
      return (
        <div data-has-id={id !== ''}>
          {text}
          {create(node)}
        </div>
      );
    };
    class Class extends React.Component {
      state = {previous: null};
      static getDerivedStateFromProps(props) {
        return {previous: props.node.text};
      }
      render() {
        return (
          <div title={this.state.previous} ref={() => {}}>
            {create(this.props.node)}
          </div>
        );
      }
    }
    const Forwarded = React.forwardRef(({node}, ref) => (
      <section ref={ref}>{create(node)}</section>
    ));
    const Compared = React.memo(
      ({node}) => create(node),
      (a, b) => a.node === b.node,
    );
    const types = [
      'div',
      'section',
      'article',
      Plain,
      Plain,
      Memo,
      WithHook,
      WithContext,
      WithEffects,
      WithDerivedState,
      Class,
      Forwarded,
      Compared,
    ];

    function create(node) {
      const children = node.children.map(toElement);
      switch (node.shape) {
        case 0:
          return <>{children}</>;
        case 1:
          return children.length > 0 ? children : node.text;
        case 2:
          return children.length > 0 ? children[0] : null;
        default:
          return React.createElement(
            'div',
            {title: node.text},
            node.text,
            ...children,
            node.isOdd ? <u>{node.text}</u> : null,
          );
      }
    }

    function toElement(node) {
      const Type = types[node.type];
      return typeof Type === 'string' ? (
        <Type key={node.key} title={node.text}>
          {node.children.length > 0 ? node.children.map(toElement) : node.text}
        </Type>
      ) : (
        <Type
          key={node.key}
          node={node}
          ref={Type === Class || Type === Forwarded ? () => {} : undefined}
        />
      );
    }

    const seeds = +(process.env.EARLY_RENDER_SEEDS || 30);
    for (let seed = 1; seed <= seeds; seed++) {
      let state = seed;
      const random = max => {
        state = (state * 48271) % 2147483647;
        return state % max;
      };
      let nextKey = 0;
      const createNode = depth => ({
        key: nextKey++,
        type: random(types.length),
        shape: random(6),
        isOdd: random(2) === 0,
        text: 't' + random(4),
        children:
          depth > 4
            ? []
            : Array.from({length: random(4)}, () => createNode(depth + 1)),
      });
      // Returns a new tree. Some nodes stay the same object.
      const change = (node, depth) => {
        if (random(4) === 0) {
          return node;
        }
        const children = node.children.map(child => change(child, depth + 1));
        switch (random(12)) {
          case 0:
            children.reverse();
            break;
          case 1:
            children.pop();
            break;
          case 2:
            children.push(createNode(depth + 1));
            break;
          default:
            break;
        }
        return {
          ...node,
          shape: random(10) === 0 ? random(6) : node.shape,
          isOdd: random(6) === 0 ? !node.isOdd : node.isOdd,
          text: random(2) === 0 ? 't' + random(4) : node.text,
          children,
        };
      };
      const toApp = ({tree, context}) => (
        <Context value={context}>
          <main>{toElement(tree)}</main>
        </Context>
      );
      let app = {tree: {...createNode(0), type: 3}, context: 0};
      await mount(toApp, app);
      for (let step = 0; step < 6; step++) {
        app = {
          tree: change(app.tree, 0),
          context: random(5) === 0 ? app.context + 1 : app.context,
        };
        const next = app;
        await act(() => {
          if (random(2) === 0) {
            React.startTransition(() => setApp(next));
          } else {
            setApp(next);
          }
        });
        const expected = document.createElement('div');
        const other = ReactDOMClient.createRoot(expected);
        await act(() => other.render(toApp(next)));
        if (container.innerHTML !== expected.innerHTML) {
          throw new Error(
            `Seed ${seed}, step ${step}:\n${container.innerHTML}\n${expected.innerHTML}`,
          );
        }
        await act(() => other.unmount());
      }
      await act(() => root.render(null));
    }
  });
});
