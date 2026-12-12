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
let Scheduler;
let ContinuousEventPriority;
let act;
let use;
let useState;
let useEffect;
let useLayoutEffect;
let useMemo;
let useDeferredValue;
let startTransition;
let Suspense;
let Activity;
let StrictMode;
let assertLog;
let waitFor;
let waitForAll;
let waitForPaint;
let assertConsoleErrorDev;
let assertConsoleWarnDev;
let createStore;
let ErrorBoundary;
let textCache;

const originalReportError = global.reportError;

beforeEach(() => {
  jest.resetModules();
  // React reads reportError when it loads.
  global.reportError = error => {
    Scheduler.log('reportError: ' + error.message.split('.')[0]);
  };

  React = require('react');
  ReactNoop = require('react-noop-renderer');
  Scheduler = require('scheduler');
  ContinuousEventPriority =
    require('react-reconciler/constants').ContinuousEventPriority;
  use = React.use;
  useState = React.useState;
  useEffect = React.useEffect;
  useLayoutEffect = React.useLayoutEffect;
  useMemo = React.useMemo;
  useDeferredValue = React.useDeferredValue;
  startTransition = React.startTransition;
  Suspense = React.Suspense;
  Activity = React.Activity;
  StrictMode = React.StrictMode;
  createStore = React.unstable_createStore;

  const InternalTestUtils = require('internal-test-utils');
  act = InternalTestUtils.act;
  assertLog = InternalTestUtils.assertLog;
  waitFor = InternalTestUtils.waitFor;
  waitForAll = InternalTestUtils.waitForAll;
  waitForPaint = InternalTestUtils.waitForPaint;
  assertConsoleErrorDev = InternalTestUtils.assertConsoleErrorDev;
  assertConsoleWarnDev = InternalTestUtils.assertConsoleWarnDev;

  ErrorBoundary = createErrorBoundary();
  textCache = new Map();
});

afterEach(() => {
  global.reportError = originalReportError;
  // A reported error would otherwise go unnoticed after the last act.
  assertLog([]);
});

// A root that logs the errors that its error boundaries catch, and the ones
// that none of them catch.
function createRootLoggingErrors() {
  return ReactNoop.createRoot({
    onCaughtError(error) {
      Scheduler.log('onCaughtError: ' + error.message.split('.')[0]);
    },
    onUncaughtError(error) {
      Scheduler.log('onUncaughtError: ' + error.message.split('.')[0]);
    },
  });
}

// Shows "Caught: <message>", or `fallback`. With `rethrow`, it throws the
// error again while rendering its error state, which passes it to the next
// boundary up. The class is created after React loads.
function createErrorBoundary() {
  return class extends React.Component {
    state = {error: null};
    static getDerivedStateFromError(error) {
      return {error};
    }
    render() {
      const {error} = this.state;
      if (error === null) {
        return this.props.children;
      }
      if (this.props.rethrow) {
        throw error;
      }
      if (this.props.fallback) {
        return this.props.fallback;
      }
      return (
        <Text text={(this.props.name || 'Caught') + ': ' + error.message} />
      );
    }
  };
}

function throwingReducer(state, action) {
  if (action === 'throw') {
    throw new Error('Oops');
  }
  return action;
}

function storeUpdateInRenderWarning(name, owner = name) {
  return (
    'Cannot update a store while rendering a component (`' +
    name +
    '`). Updating a store is a side effect, so it should happen in an ' +
    'event handler or an effect. ' +
    'To locate the bad store.update() call inside `' +
    name +
    '`, follow the stack trace as described in ' +
    'https://react.dev/link/setstate-in-render\n' +
    '    in ' +
    owner +
    ' (at **)'
  );
}

// These helpers are the only code that reads the store's internals. They
// check that a store doesn't keep roots or updates alive after nothing needs
// them.
function expectStoreOwned(store, owned) {
  expect(store._owner !== null).toBe(owned);
}

function expectNoPendingUpdates(store) {
  expect(store._committed).toBe(store._transition);
}

function resolveText(text) {
  const record = textCache.get(text);
  if (record === undefined) {
    textCache.set(text, {status: 'resolved', value: text});
  } else if (record.status === 'pending') {
    const thenable = record.value;
    record.status = 'resolved';
    record.value = text;
    thenable.pings.forEach(t => t());
  }
}

function readText(text) {
  const record = textCache.get(text);
  if (record !== undefined) {
    if (record.status === 'pending') {
      Scheduler.log(`Suspend! [${text}]`);
      throw record.value;
    }
    return record.value;
  }
  Scheduler.log(`Suspend! [${text}]`);
  const thenable = {
    pings: [],
    then(resolve) {
      if (newRecord.status === 'pending') {
        thenable.pings.push(resolve);
      } else {
        Promise.resolve().then(() => resolve(newRecord.value));
      }
    },
  };
  const newRecord = {status: 'pending', value: thenable};
  textCache.set(text, newRecord);
  throw thenable;
}

function Text({text}) {
  Scheduler.log(text);
  return text;
}

function AsyncText({text}) {
  readText(text);
  Scheduler.log(text);
  return text;
}

function getGC() {
  const v8 = require('v8');
  const vm = require('vm');
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc');
  v8.setFlagsFromString('--no-expose-gc');
  return gc;
}

// Whether the object behind weakRef is garbage collected, with real GC.
async function isCollected(weakRef) {
  const gc = getGC();
  const {setImmediate: realSetImmediate} = require('timers');
  const tick = () => new Promise(resolve => realSetImmediate(resolve));
  for (let i = 0; i < 20; i++) {
    gc();
    await tick();
    if (weakRef.deref() === undefined) {
      return true;
    }
    await tick();
  }
  return false;
}

describe('reading and updating', () => {
  // @gate enableStore
  it('reads updates made before the first render', async () => {
    const store = createStore(1);
    store.update(2);
    store.update(3);

    function App() {
      const value = use(store);
      Scheduler.log(value);
      return <span>{value}</span>;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog([3]);
    expect(root).toMatchRenderedOutput(<span>3</span>);
  });

  // @gate enableStore
  it('stores functions as values before and after observation', async () => {
    const initial = jest.fn();
    const first = jest.fn();
    const second = jest.fn();
    const store = createStore(initial);
    store.update(first);
    let committed;
    function Reader() {
      const value = use(store);
      useLayoutEffect(() => {
        committed = value;
      });
      return null;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <StrictMode>
          <Reader />
        </StrictMode>,
      ),
    );
    expect(committed).toBe(first);
    await act(() => store.update(second));
    expect(committed).toBe(second);
    expect(initial).not.toHaveBeenCalled();
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
  });
  // @gate enableStore
  it('re-renders readers when the store is updated', async () => {
    const store = createStore(0);

    function Reader({name}) {
      const value = use(store);
      return <Text text={name + ': ' + value} />;
    }

    function App() {
      return (
        <>
          <Reader name="A" />
          <Reader name="B" />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A: 0', 'B: 0']);

    await act(() => store.update(1));
    assertLog(['A: 1', 'B: 1']);
    expect(root).toMatchRenderedOutput('A: 1B: 1');

    await act(() => store.update(2));
    assertLog(['A: 2', 'B: 2']);
    expect(root).toMatchRenderedOutput('A: 2B: 2');
  });

  // @gate enableStore
  it('only re-renders the components that read the store', async () => {
    const store = createStore(0);

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    function Parent() {
      Scheduler.log('Parent');
      return <Reader />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Parent />));
    assertLog(['Parent', 'Reader: 0']);

    await act(() => store.update(1));
    assertLog(['Reader: 1']);
  });

  // @gate enableStore
  it('schedules a store write on its subscribers at dispatch', async () => {
    const store = createStore(0);
    const other = createStore(0);
    function Reader({source}) {
      return use(source);
    }
    function Parent() {
      return (
        <>
          <Reader source={store} />
          <Reader source={other} />
          <Reader source={store} />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Parent />));

    await act(() => {
      startTransition(() => store.update(1));
      // Inspect before React renders. Render logs alone can't distinguish
      // scheduling the readers from scheduling the HostRoot.
      const hostRoot = store._owner.current;
      const parent = hostRoot.child;
      const first = parent.child;
      const unrelated = first.sibling;
      const last = unrelated.sibling;
      expect(first.lanes).not.toBe(0);
      expect(last.lanes).toBe(first.lanes);
      expect(unrelated.lanes).toBe(0);
      expect(parent.lanes).toBe(0);
      expect(hostRoot.lanes).toBe(0);
    });
    expect(root).toMatchRenderedOutput('101');
  });

  // @gate enableStore
  it('bails out when the value does not change', async () => {
    const store = createStore(0);

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Reader />));
    assertLog(['Reader: 0']);

    await act(() => store.update(0));
    assertLog([]);

    // An object store that's updated to the same object.
    const object = {a: 1};
    const objectStore = createStore(object);
    function ObjectReader() {
      return <Text text={'a: ' + use(objectStore).a} />;
    }
    await act(() => root.render(<ObjectReader />));
    assertLog(['a: 1']);
    await act(() => objectStore.update(object));
    assertLog([]);
  });

  // @gate enableStore
  it('can be read conditionally', async () => {
    const store = createStore('A');

    let setShouldRead;
    function App() {
      const [shouldRead, _setShouldRead] = useState(true);
      setShouldRead = _setShouldRead;
      if (shouldRead) {
        return <Text text={'Value: ' + use(store)} />;
      }
      return <Text text="Not reading" />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Value: A']);

    await act(() => setShouldRead(false));
    assertLog(['Not reading']);

    // Updates to a store the component no longer reads don't re-render it.
    await act(() => store.update('B'));
    assertLog([]);
    expectStoreOwned(store, false);

    // Reading it again shows the latest value.
    await act(() => setShouldRead(true));
    assertLog(['Value: B']);

    await act(() => store.update('C'));
    assertLog(['Value: C']);
  });

  // @gate enableStore
  it('can read a list of stores in a loop', async () => {
    const stores = [createStore(1), createStore(2), createStore(3)];

    function Sum() {
      let sum = 0;
      for (let i = 0; i < stores.length; i++) {
        sum += use(stores[i]);
      }
      return <Text text={'Sum: ' + sum} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Sum />));
    assertLog(['Sum: 6']);

    await act(() => stores[1].update(10));
    assertLog(['Sum: 14']);
  });

  // @gate enableStore
  it('supports stores of stores for granular updates', async () => {
    const todoTwo = createStore({id: 2, text: 'Two'});
    const initialTodos = [createStore({id: 1, text: 'One'}), todoTwo];
    const todos = createStore(initialTodos);

    function Todo({todo}) {
      return <Text text={use(todo).text} />;
    }

    function List() {
      const list = use(todos);
      Scheduler.log('List');
      return list.map((todo, i) => <Todo key={i} todo={todo} />);
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<List />));
    assertLog(['List', 'One', 'Two']);

    // Updating one item only re-renders the components that read it.
    await act(() => todoTwo.update({id: 2, text: 'Two!'}));
    assertLog(['Two!']);

    await act(() => {
      todos.update([...initialTodos, createStore({id: 3, text: 'Three'})]);
    });
    assertLog(['List', 'One', 'Two!', 'Three']);
    expect(root).toMatchRenderedOutput('OneTwo!Three');
  });

  // @gate enableStore
  it('keeps subscriptions when the same stores are read in a different order', async () => {
    const storeA = createStore('A');
    const storeB = createStore('B');

    let setReversed;
    function Reader() {
      const [reversed, _setReversed] = useState(false);
      setReversed = _setReversed;
      const text = reversed
        ? use(storeB) + use(storeA)
        : use(storeA) + use(storeB);
      return <Text text={text} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Reader />));
    assertLog(['AB']);

    await act(() => setReversed(true));
    assertLog(['BA']);

    await act(() => storeA.update('A2'));
    assertLog(['BA2']);
    await act(() => storeB.update('B2'));
    assertLog(['B2A2']);
  });

  // @gate enableStore
  it('a component that starts reading a store stays subscribed when its render bails out', async () => {
    const store = createStore(0);
    let readStore = false;

    let setState;
    function Reader() {
      const [state, _setState] = useState(0);
      setState = _setState;
      const value = readStore ? use(store) : 'none';
      Scheduler.log('Reader: ' + value);
      return 'Value: ' + value + ' ' + state;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Reader />));
    assertLog(['Reader: none']);

    // Render again with the same state, so the render bails out, but this
    // time read the store. The second update can't be computed eagerly, so
    // the component renders.
    readStore = true;
    await act(() => {
      setState(1);
      setState(0);
    });
    assertLog(['Reader: 0']);

    // The component read the store in its last render, so it's subscribed.
    await act(() => store.update(1));
    assertLog(['Reader: 1']);
    expect(root).toMatchRenderedOutput('Value: 1 0');
  });

  // @gate enableStore
  it('reaches readers past a parent that returns the same element', async () => {
    const store = createStore(0);

    function Below() {
      return <Text text={'Below: ' + use(store)} />;
    }

    function Middle() {
      Scheduler.log('Middle');
      return <Below />;
    }

    function Child({children}) {
      return (
        <>
          <Text text={'Child: ' + use(store)} />
          {children}
        </>
      );
    }

    let setCount;
    function Parent() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      Scheduler.log('Parent ' + count);
      // The same element every render, the way the compiler memoizes it, so
      // React skips reconciling Child when Parent re-renders.
      return useMemo(
        () => (
          <Child>
            <Middle />
          </Child>
        ),
        [],
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Parent />));
    assertLog(['Parent 0', 'Child: 0', 'Middle', 'Below: 0']);

    // A state update re-renders Parent, and Child bails out.
    await act(() => setCount(1));
    assertLog(['Parent 1']);

    // A store update in the same event still reaches Child, which reads the
    // store, and Below, past Middle, which bails out.
    await act(() => {
      setCount(2);
      store.update(1);
    });
    assertLog(['Parent 2', 'Child: 1', 'Below: 1']);
    expect(root).toMatchRenderedOutput('Child: 1Below: 1');
  });

  // @gate enableStore
  it('does not miss updates dispatched in a layout effect before the reader subscribes', async () => {
    const store = createStore(1);

    function Updater() {
      useLayoutEffect(() => {
        Scheduler.log('Layout effect');
        store.update(2);
      }, []);
      return null;
    }

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <>
          <Updater />
          <Reader />
        </>,
      );
    });
    assertLog(['Reader: 1', 'Layout effect', 'Reader: 2']);
    expect(root).toMatchRenderedOutput('Reader: 2');
  });

  // @gate enableStore
  it('updates sibling readers whether or not a render is in progress', async () => {
    const store = createStore(0);
    const other = createStore('a');

    function Reader({name}) {
      return <Text text={name + use(store)} />;
    }
    let onLayout = () => {};
    function Other() {
      useLayoutEffect(() => onLayout());
      return <Text text={'O' + use(other)} />;
    }
    function Memo({children}) {
      return children;
    }
    const MemoList = React.memo(function List() {
      return (
        <>
          <Reader name="A" />
          <Reader name="B" />
          <Memo>
            <Reader name="C" />
          </Memo>
          <Reader name="D" />
        </>
      );
    });

    function App() {
      return (
        <>
          <MemoList />
          <Other />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A0', 'B0', 'C0', 'D0', 'Oa']);

    // Nothing is rendering: the readers are marked right away.
    await act(() => store.update(1));
    assertLog(['A1', 'B1', 'C1', 'D1']);

    // In a transition.
    await act(() => startTransition(() => store.update(2)));
    assertLog(['A2', 'B2', 'C2', 'D2']);

    // During a commit, from a layout effect.
    onLayout = () => {
      onLayout = () => {};
      store.update(3);
    };
    await act(() => other.update('b'));
    assertLog(['Ob', 'A3', 'B3', 'C3', 'D3']);

    // While a concurrent render is in progress.
    await act(async () => {
      startTransition(() => other.update('c'));
      await waitFor(['Oc']);
      // The transition hasn't committed yet.
      expect(root).toMatchRenderedOutput('A3B3C3D3Ob');
      store.update(4);
    });
    assertLog(['A4', 'B4', 'C4', 'D4']);
    expect(root).toMatchRenderedOutput('A4B4C4D4Oc');
  });

  // @gate enableStore
  it('warns about a store update outside act in an act environment, naming a reader', async () => {
    const store = createStore(0);
    const never = new Promise(() => {});

    function Reader() {
      return <Text text={use(store)} />;
    }

    let setShow, setTab;
    function App() {
      const [show, _setShow] = useState(true);
      const [tab, _setTab] = useState('a');
      setShow = _setShow;
      setTab = _setTab;
      if (tab === 'b') {
        use(never);
      }
      return show ? <Reader /> : null;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog([0]);

    // The flag isn't set, so there's no warning.
    expect(global.IS_REACT_ACT_ENVIRONMENT).toBe(undefined);
    store.update(1);
    await waitForAll([1]);

    global.IS_REACT_ACT_ENVIRONMENT = true;
    try {
      // A store update isn't tied to a component, so the warning names a
      // component that reads the store.
      store.update(2);
      assertConsoleErrorDev([
        'An update to Reader inside a test was not wrapped in act(...).\n' +
          '\n' +
          'When testing, code that causes React state updates should be wrapped into act(...):\n' +
          '\n' +
          'act(() => {\n' +
          '  /* fire events that update state */\n' +
          '});\n' +
          '/* assert on the output */\n' +
          '\n' +
          "This ensures that you're testing the behavior the user would see in the browser. " +
          'Learn more at https://react.dev/link/wrap-tests-with-act\n' +
          '    in App (at **)',
      ]);
      await waitForAll([2]);

      // Once the last reader unmounts, a write no longer schedules work.
      await act(() => {
        startTransition(() => {
          store.update(3);
          setTab('b');
        });
        ReactNoop.flushSync(() => setShow(false));
      });
      expectStoreOwned(store, false);
      store.update(4);
      await waitForAll([]);

      // When no root reads the store, the update doesn't schedule a render,
      // so there's nothing to warn about.
      await act(() => root.render(null));
      expectStoreOwned(store, false);
      store.update(5);
      await waitForAll([]);
    } finally {
      global.IS_REACT_ACT_ENVIRONMENT = undefined;
    }
  });

  // @gate enableStore
  it('warns about a second callback argument to store.update', async () => {
    const store = createStore(0);

    function App() {
      return <Text text={use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog([0]);

    await act(() => store.update(1, () => {}));
    assertConsoleErrorDev(
      [
        "store.update() doesn't support a second callback argument. " +
          'To execute a side effect after rendering, declare it in the ' +
          'component body with useEffect().',
      ],
      {withoutStack: true},
    );
    assertLog([1]);
    expect(store.update.length).toBe(1);
  });

  // @gate enableStore
  it('throws an invalid hook call error when read outside a function component', async () => {
    const store = createStore(0);

    class App extends React.Component {
      render() {
        return use(store);
      }
    }

    const root = createRootLoggingErrors();
    await act(() => root.render(<App />));
    assertLog(['onUncaughtError: Invalid hook call']);

    // The same for a memo comparison.
    const Memo = React.memo(
      () => <Text text="Memo" />,
      () => use(store) === 0,
    );
    await act(() => root.render(<Memo />));
    assertLog(['Memo']);
    await act(() => root.render(<Memo />));
    assertLog(['onUncaughtError: Invalid hook call']);
  });

  // @gate !enableStore
  it('throws a clear error when the renderer does not support stores', async () => {
    // React can export createStore to a renderer built without stores.
    const store = {$$typeof: Symbol.for('react.store')};

    function App() {
      return use(store);
    }

    const root = createRootLoggingErrors();
    await act(() => root.render(<App />));
    assertLog([
      'onUncaughtError: use(store) is not supported by this renderer',
    ]);
  });
});

describe('batching and priority', () => {
  // @gate enableStore
  it('lets ordinary state render before store writes in the same event', async () => {
    const store = createStore(0);

    let setLabel;
    function App() {
      const [label, _setLabel] = useState('Count');
      setLabel = _setLabel;
      return <Text text={label + ': ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Count: 0']);

    await act(() => {
      store.update(1);
      setLabel('Total');
      store.update(2);
    });
    assertLog(['Total: 0', 'Total: 2']);
  });

  // @gate enableStore
  it('batches implicit and explicit transition writes to the same store', async () => {
    const store = createStore(0);

    function Reader({id}) {
      return <Text text={id + ': ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <>
          <Reader id="A" />
          <Reader id="B" />
          <Reader id="C" />
        </>,
      );
    });
    assertLog(['A: 0', 'B: 0', 'C: 0']);

    await act(() => {
      for (let i = 0; i < 100; i++) {
        store.update(i + 1);
      }
    });
    assertLog(['A: 100', 'B: 100', 'C: 100']);
    expect(root).toMatchRenderedOutput('A: 100B: 100C: 100');

    await act(() => {
      store.update(101);
      startTransition(() => store.update(111));
      store.update(102);
      startTransition(() => store.update(122));
    });
    assertLog(['A: 122', 'B: 122', 'C: 122']);
    expect(root).toMatchRenderedOutput('A: 122B: 122C: 122');
  });

  // @gate enableStore
  it('a discrete event and a transition write the same upcoming value', async () => {
    const store = createStore(0);

    function App() {
      return <Text text={use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog([0]);

    await act(async () => {
      ReactNoop.discreteUpdates(() => {
        store.update(1);
      });
      startTransition(() => {
        store.update(2);
      });
    });
    assertLog([2]);
    expect(root).toMatchRenderedOutput('2');
  });

  // @gate enableStore
  it('a continuous event can write a different store without interrupting a transition', async () => {
    const counter = createStore(1);
    const isHidden = createStore(false);

    function App() {
      const count = use(counter);
      if (use(isHidden)) {
        return <Text text="(hidden)" />;
      }
      return (
        <>
          <Text text={'A' + count} />
          <Text text={'B' + count} />
          <Text text={'C' + count} />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A1', 'B1', 'C1']);

    await act(async () => {
      startTransition(() => {
        counter.update(2);
      });
      await waitFor(['A2']);
      ReactNoop.unstable_runWithPriority(ContinuousEventPriority, () => {
        isHidden.update(true);
      });
    });
    assertLog(['B2', 'C2', '(hidden)']);
    expect(root).toMatchRenderedOutput('(hidden)');
  });

  // @gate enableStore
  it('an update in a passive effect of a sync render schedules a transition', async () => {
    const store = createStore(1);

    function App() {
      const value = use(store);
      useEffect(() => {
        store.update(2);
      }, []);
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      ReactNoop.flushSync(() => {
        root.render(<App />);
      });
      // The passive effect of a sync render runs synchronously, but the
      // update it dispatches isn't sync, so it hasn't rendered yet.
      assertLog([1]);
    });
    assertLog([2]);
  });

  // @gate enableStore
  it('an effect from an idle render can update a store independently', async () => {
    const idleStore = createStore(1);
    const defaultStore = createStore(1);

    function App() {
      const idle = use(idleStore);
      const value = use(defaultStore);
      useEffect(() => {
        Scheduler.log('Idle update');
        idleStore.update(2);
      }, []);
      return <Text text={`Idle: ${idle}, Default: ${value}`} />;
    }

    const root = ReactNoop.createRoot();
    await act(async () => {
      // Mount at idle priority, then write to another store before the effect runs.
      ReactNoop.idleUpdates(() => {
        root.render(<App />);
      });
      await waitForPaint(['Idle: 1, Default: 1']);

      defaultStore.update(2);
      if (gate(flags => flags.enableYieldingBeforePassive)) {
        await waitForPaint(['Idle update']);
        await waitForPaint(['Idle: 1, Default: 2']);
      } else {
        await waitForPaint(['Idle update', 'Idle: 1, Default: 2']);
      }
    });
    // The effect started a separate transition.
    assertLog(['Idle: 2, Default: 2']);
  });

  // @gate enableStore
  it('does not defer a store transition a second time', async () => {
    const store = createStore('A');

    function App() {
      const value = use(store);
      const deferred = useDeferredValue(value);
      return (
        <>
          <Text text={'Value: ' + value} />
          <Text text={'Deferred: ' + deferred} />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Value: A', 'Deferred: A']);

    await act(async () => {
      store.update('B');
      await waitForPaint(['Value: B', 'Deferred: B']);
    });
    assertLog([]);
  });

  async function suspendDeferredStoreValue() {
    const store = createStore('Home');
    const commits = [];

    function App() {
      const value = use(store);
      return value === 'Home' ? value : <Results />;
    }

    function Results() {
      const value = use(store);
      const deferred = useDeferredValue(value, 'Loading');
      useLayoutEffect(() => {
        commits.push([value, deferred]);
      });
      return (
        <>
          <AsyncText text={deferred} />{' '}
          <AsyncText text={'Sibling: ' + deferred} />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    // The store update mounts Results. Both its initial render and the
    // deferred render suspend at the root.
    await act(() => store.update('Final'));
    assertLog([
      'Suspend! [Loading]',
      'Suspend! [Sibling: Loading]',
      'Suspend! [Final]',
      'Suspend! [Sibling: Final]',
    ]);
    expect(root).toMatchRenderedOutput('Home');

    await act(() => resolveText('Final'));
    assertLog(['Final', 'Suspend! [Sibling: Final]']);
    await act(() => resolveText('Loading'));
    assertLog([
      'Loading',
      'Suspend! [Sibling: Loading]',
      'Final',
      'Suspend! [Sibling: Final]',
    ]);
    expect(root).toMatchRenderedOutput('Home');

    return {root, commits};
  }

  // @gate enableStore
  it('commits the initial deferred value of a store update when its sibling resolves first', async () => {
    const {root, commits} = await suspendDeferredStoreValue();
    await act(() => resolveText('Sibling: Loading'));
    assertLog([
      'Loading',
      'Sibling: Loading',
      'Final',
      'Suspend! [Sibling: Final]',
    ]);
    expect(root).toMatchRenderedOutput('Loading Sibling: Loading');

    await act(() => resolveText('Sibling: Final'));
    assertLog(['Final', 'Sibling: Final']);
    expect(root).toMatchRenderedOutput('Final Sibling: Final');

    expect(commits).toEqual([
      ['Final', 'Loading'],
      ['Final', 'Final'],
    ]);
  });

  // @gate enableStore
  it('skips the initial deferred value of a store update when the final sibling resolves first', async () => {
    const {root, commits} = await suspendDeferredStoreValue();
    await act(() => resolveText('Sibling: Final'));
    assertLog(['Final', 'Sibling: Final']);
    expect(root).toMatchRenderedOutput('Final Sibling: Final');

    await act(() => resolveText('Sibling: Loading'));
    assertLog([]);
    expect(commits).toEqual([['Final', 'Final']]);
  });

  // @gate enableStore
  it('other stores update independently after a suspended write is superseded', async () => {
    const storeA = createStore(0);
    const storeB = createStore(0);
    const never = new Promise(() => {});

    function A() {
      const value = use(storeA);
      if (value >= 100) {
        use(never);
      }
      return <Text text={'A: ' + value} />;
    }

    function B() {
      return <Text text={'B: ' + use(storeB)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <>
          <A />
          <B />
        </>,
      );
    });
    assertLog(['A: 0', 'B: 0']);

    await act(() => startTransition(() => storeA.update(100)));
    assertLog([]);

    await act(() => storeA.update(1));
    assertLog(['A: 1']);

    await act(() => storeB.update(1));
    assertLog(['B: 1']);
    await act(() => storeB.update(2));
    assertLog(['B: 2']);
    expect(root).toMatchRenderedOutput('A: 1B: 2');
  });

  // @gate enableStore
  it('preserves object identity when a render skips a pending replacement', async () => {
    const store = createStore({n: 0});
    let setCount;
    const effects = [];

    function Reader() {
      const value = use(store);
      const [count, set] = useState(0);
      setCount = set;
      useEffect(() => {
        effects.push(value.n);
      }, [value]);
      return <Text text={value.n + ':' + count} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Reader />));
    assertLog(['0:0']);
    expect(effects).toEqual([0]);

    startTransition(() => store.update({n: 1}));
    await act(() => store.update({n: 10}));
    assertLog(['10:0']);
    expect(effects).toEqual([0, 10]);

    // Another transition update to the store, not rendered yet.
    startTransition(() => store.update({n: 111}));
    ReactNoop.flushSync(() => setCount(1));
    assertLog(['10:1']);
    expect(effects).toEqual([0, 10]);

    await act(() => {});
    assertLog(['111:1']);
    expect(root).toMatchRenderedOutput('111:1');
  });
});

describe('fixed reducers', () => {
  // @gate enableStore
  it('passes a function action to the fixed reducer as data', async () => {
    const action = jest.fn();
    const store = createStore(null, (state, payload) => ({payload}));
    let committed;
    function Reader() {
      const value = use(store);
      useLayoutEffect(() => {
        committed = value;
      });
      return null;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Reader />));
    await act(() => store.update(action));
    expect(committed.payload).toBe(action);
    expect(action).not.toHaveBeenCalled();
  });

  // @gate enableStore
  it('passes actions to the reducer', async () => {
    const store = createStore(0, (state, action) =>
      action.type === 'add' ? state + action.amount : state,
    );
    store.update({type: 'add', amount: 5});
    store.update({type: 'unknown'});

    function App() {
      return <span>{use(store)}</span>;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    expect(root).toMatchRenderedOutput(<span>5</span>);

    await act(() => store.update({type: 'add', amount: 2}));
    expect(root).toMatchRenderedOutput(<span>7</span>);
  });

  // @gate enableStore
  it('does not run the reducer of a store whose updates are all in lanes the render skips', async () => {
    const storeA = createStore(0, (state, action) => {
      Scheduler.log('Reduce A: ' + action);
      return state + action;
    });
    const storeB = createStore(0);
    const never = new Promise(() => {});

    function A() {
      const value = use(storeA);
      if (value >= 100) {
        use(never);
      }
      return <Text text={'A: ' + value} />;
    }

    function B() {
      return <Text text={'B: ' + use(storeB)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <>
          <A />
          <B />
        </>,
      );
    });
    assertLog(['A: 0', 'B: 0']);

    // A transition that suspends, so it stays pending. The reducer runs
    // once, eagerly, when the update is dispatched.
    await act(() => startTransition(() => storeA.update(100)));
    assertLog(['Reduce A: 100']);

    // The next action reduces once against the pending value.
    await act(() => storeA.update(1));
    assertLog(['Reduce A: 1']);

    // Retries reuse the values prepared by the writes to A.
    await act(() => storeB.update(1));
    assertLog(['B: 1']);
    await act(() => storeB.update(2));
    assertLog(['B: 2']);
    expect(root).toMatchRenderedOutput('A: 0B: 2');
  });

  // @gate enableStore
  it('double invokes reducers in StrictMode even when a reader outside StrictMode reads first', async () => {
    const store = createStore(0, (state, action) => {
      Scheduler.log('reducer');
      return state + action;
    });

    function Reader({name}) {
      return <Text text={name + ': ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <>
          <Reader name="Loose" />
          <StrictMode>
            <Reader name="Strict" />
          </StrictMode>
        </>,
      );
    });
    assertLog(['Loose: 0', 'Strict: 0']);

    await act(() => store.update(1));
    if (__DEV__) {
      // Once for the eager state, and once more for the reader in
      // StrictMode.
      assertLog(['reducer', 'reducer', 'Loose: 1', 'Strict: 1']);
    } else {
      assertLog(['reducer', 'Loose: 1', 'Strict: 1']);
    }
  });
  // @gate enableStore
  it('a render that skips every update to a store does not run its reducer again', async () => {
    let reducerCalls = 0;
    const store = createStore({n: 0}, (state, action) => {
      reducerCalls++;
      return {n: state.n + action};
    });
    let setCount;
    const effects = [];

    function Reader() {
      const value = use(store);
      const [count, set] = useState(0);
      setCount = set;
      useEffect(() => {
        effects.push(value.n);
      }, [value]);
      return <Text text={value.n + ':' + count} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Reader />));
    assertLog(['0:0']);
    expect(effects).toEqual([0]);

    await act(() => {
      store.update(1);
      store.update(10);
    });
    assertLog(['11:0']);
    expect(effects).toEqual([0, 11]);

    // Another transition update to the store, not rendered yet.
    startTransition(() => store.update(100));
    const callsBefore = reducerCalls;

    // Force a render that skips the pending store write.
    ReactNoop.flushSync(() => setCount(1));
    assertLog(['11:1']);
    expect(effects).toEqual([0, 11]);
    expect(reducerCalls).toBe(callsBefore);

    await act(() => {});
    assertLog(['111:1']);
    expect(root).toMatchRenderedOutput('111:1');
  });
  // @gate enableStore
  it('reduces once at dispatch and restarts without repeating reductions', async () => {
    const store = createStore('', (state, action) => {
      Scheduler.log(state + action);
      return state + action;
    });
    function Reader() {
      return <Text text={'Read ' + use(store)} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Reader />
          <Reader />
        </>,
      ),
    );
    assertLog(['Read ', 'Read ']);
    await act(async () => {
      startTransition(() => store.update('a'));
      assertLog(['a']);
      await waitFor(['Read a']);
      ReactNoop.flushSync(() => store.update('b'));
      assertLog(['ab', 'Read ab', 'Read ab']);
      expect(root).toMatchRenderedOutput('Read abRead ab');
    });
    assertLog([]);
  });
});

describe('transitions', () => {
  // @gate enableStore
  it('renders a transition update without blocking', async () => {
    const store = createStore('A');

    function App() {
      return <Text text={use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A']);

    await act(async () => {
      startTransition(() => {
        store.update('B');
      });
      // The transition renders in a later task.
      expect(root).toMatchRenderedOutput('A');
      await waitForPaint(['B']);
      expect(root).toMatchRenderedOutput('B');
    });
  });

  // @gate enableStore
  it('a write can restore the committed value during a pending action', async () => {
    const store = createStore(1);

    function App() {
      return <Text text={use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog([1]);

    let resolve;
    await act(async () => {
      startTransition(async () => {
        store.update(5);
        await new Promise(r => (resolve = r));
      });
    });
    assertLog([]);

    // Restore the committed value while the action is still pending.
    await act(() => store.update(1));
    expect(root).toMatchRenderedOutput('1');

    await act(() => resolve());
    assertLog([]);
    expect(root).toMatchRenderedOutput('1');
  });

  // @gate enableStore
  it('a second transition that reverts the first commits the original value', async () => {
    const store = createStore(1);

    function App() {
      return <Text text={use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog([1]);

    await act(async () => {
      startTransition(() => {
        store.update(2);
      });
      startTransition(() => {
        store.update(1);
      });
    });
    // Both updates are in the same transition, so the value doesn't change
    // and the component bails out.
    assertLog([]);
    expect(root).toMatchRenderedOutput('1');
  });

  // @gate enableStore
  it('multiple transitions that update the same store are entangled', async () => {
    const store = createStore('A');

    function App() {
      return <Text text={use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A']);

    await act(async () => {
      startTransition(() => {
        store.update('B');
      });
      // Start rendering the first transition, then dispatch a second one in
      // a separate event before the first one commits.
      await waitFor(['B']);
      startTransition(() => {
        store.update('C');
      });
    });
    // The in-progress render finishes with B since C was dispatched after
    // it started. After that, the transitions are entangled, so there's no
    // render of an intermediate state.
    assertLog(['C']);
    expect(root).toMatchRenderedOutput('C');

    // Two transitions dispatched in separate events before either renders
    // commit together.
    await act(async () => {
      startTransition(() => {
        store.update('D');
      });
      await waitFor([]);
      startTransition(() => {
        store.update('E');
      });
    });
    assertLog(['E']);
    expect(root).toMatchRenderedOutput('E');

    await act(() => store.update('E!'));
    assertLog(['E!']);
  });

  async function testParallelStoreTransitions(sharedBoundary) {
    const updates = {};
    function Counter({name, store}) {
      const count = use(store);
      const [isPending, start] = React.useTransition();
      updates[name] = () => start(() => store.update(1));
      return (
        <>
          {isPending && 'Pending '}
          <AsyncText text={name + count} />
        </>
      );
    }

    resolveText('A0');
    resolveText('B0');
    const a = <Counter name="A" store={createStore(0)} />;
    const b = <Counter name="B" store={createStore(0)} />;
    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        sharedBoundary ? (
          <Suspense fallback="Loading">
            {a} {b}
          </Suspense>
        ) : (
          <>
            <Suspense fallback="Loading A">{a}</Suspense>{' '}
            <Suspense fallback="Loading B">{b}</Suspense>
          </>
        ),
      );
    });
    assertLog(['A0', 'B0']);
    expect(root).toMatchRenderedOutput('A0 B0');

    await act(() => updates.A());
    assertLog(['A0', 'Suspend! [A1]']);
    expect(root).toMatchRenderedOutput('Pending A0 B0');
    await act(() => updates.B());
    assertLog(['B0', 'Suspend! [A1]', 'Suspend! [B1]']);
    expect(root).toMatchRenderedOutput('Pending A0 Pending B0');

    await act(() => resolveText('B1'));
    assertLog(['B1', 'Suspend! [A1]']);
    expect(root).toMatchRenderedOutput('Pending A0 B1');
    await act(() => resolveText('A1'));
    assertLog(['A1']);
    expect(root).toMatchRenderedOutput('A1 B1');
  }

  // @gate enableStore
  it('finishes parallel store transitions independently in separate Suspense boundaries', async () => {
    await testParallelStoreTransitions(false);
  });

  // @gate enableStore
  it('finishes parallel store transitions independently in a shared Suspense boundary', async () => {
    await testParallelStoreTransitions(true);
  });

  // @gate enableStore
  it('keeps separate useTransition hooks pending together when they update the same store', async () => {
    const store = createStore(0);
    let startFirst;
    let startSecond;
    function App() {
      const count = use(store);
      const [pendingA, startA] = React.useTransition();
      const [pendingB, startB] = React.useTransition();
      startFirst = () => startA(() => store.update(1));
      startSecond = () => startB(() => store.update(11));
      return (
        <>
          {pendingA && 'Pending A '}
          {pendingB && 'Pending B '}
          <AsyncText text={'Count: ' + count} />
        </>
      );
    }

    resolveText('Count: 0');
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Count: 0']);
    await act(() => startFirst());
    assertLog(['Count: 0', 'Suspend! [Count: 1]']);
    expect(root).toMatchRenderedOutput('Pending A Count: 0');
    await act(() => startSecond());
    assertLog(['Count: 0', 'Suspend! [Count: 11]']);
    expect(root).toMatchRenderedOutput('Pending A Pending B Count: 0');

    // The first write is ready, but the shared store entangles both lanes.
    await act(() => resolveText('Count: 1'));
    assertLog(['Suspend! [Count: 11]']);
    expect(root).toMatchRenderedOutput('Pending A Pending B Count: 0');
    await act(() => resolveText('Count: 11'));
    assertLog(['Count: 11']);
    expect(root).toMatchRenderedOutput('Count: 11');
  });

  // @gate enableStore
  it('transitions that update different stores are not entangled', async () => {
    const a = createStore(0);
    const b = createStore(0);

    function ReadA() {
      return <AsyncText text={'A: ' + use(a)} />;
    }
    function ReadB() {
      return <AsyncText text={'B: ' + use(b)} />;
    }

    resolveText('A: 0');
    resolveText('B: 0');
    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <>
          <Suspense fallback="Loading A">
            <ReadA />
          </Suspense>
          <Suspense fallback="Loading B">
            <ReadB />
          </Suspense>
        </>,
      );
    });
    assertLog(['A: 0', 'B: 0']);

    await act(() => startTransition(() => a.update(1)));
    assertLog(['Suspend! [A: 1]']);
    await act(() => startTransition(() => b.update(1)));
    // React tries A again too, since it's still pending.
    assertLog(['Suspend! [A: 1]', 'Suspend! [B: 1]']);

    // Like transitions that update two different useState Hooks, B commits
    // on its own. Then A tries again, and it's still waiting.
    await act(() => resolveText('B: 1'));
    assertLog(['B: 1', 'Suspend! [A: 1]']);
    expect(root).toMatchRenderedOutput('A: 0B: 1');

    await act(() => resolveText('A: 1'));
    assertLog(['A: 1']);
    expect(root).toMatchRenderedOutput('A: 1B: 1');
  });

  // @gate enableStore
  it('transitions that share a store entangle transitively', async () => {
    const showA = createStore(false);
    const showB = createStore(false);
    const showC = createStore(false);

    // Only one child is meant to be visible at a time, but each one has
    // its own store, and every switch updates two of them.
    function App() {
      return (
        <Suspense fallback={<Text text="Loading..." />}>
          {use(showA) ? <AsyncText text="A" /> : null}
          {use(showB) ? <AsyncText text="B" /> : null}
          {use(showC) ? <AsyncText text="C" /> : null}
        </Suspense>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog([]);

    await act(() => startTransition(() => showA.update(true)));
    assertLog(['Suspend! [A]', 'Loading...']);

    // Before A loads, switch to B. This entangles A with B.
    await act(() => {
      startTransition(() => {
        showA.update(false);
        showB.update(true);
      });
    });
    assertLog(['Suspend! [B]', 'Loading...']);

    // Before A or B loads, switch to C. This entangles C with B, and so
    // with A.
    await act(() => {
      startTransition(() => {
        showB.update(false);
        showC.update(true);
      });
    });
    assertLog(['Suspend! [C]', 'Loading...']);

    // Resolving B or A still renders C, since everything is entangled.
    await act(() => resolveText('B'));
    assertLog(['Suspend! [C]', 'Loading...']);
    await act(() => resolveText('A'));
    assertLog(['Suspend! [C]', 'Loading...']);
    expect(root).toMatchRenderedOutput(null);

    await act(() => resolveText('C'));
    assertLog(['C']);
    expect(root).toMatchRenderedOutput('C');
  });

  // @gate enableStore
  it('never commits readers showing different versions of the store', async () => {
    const store = createStore(1);

    function Reader({name}) {
      return <Text text={name + ': ' + use(store)} />;
    }

    // Records what each commit shows, to check that A and B always agree.
    // It reads the store so that it commits whenever the readers do.
    const commits = [];
    function CommitLogger() {
      use(store);
      useLayoutEffect(() => {
        commits.push(
          root
            .getChildren()
            .map(child => child.text)
            .join(''),
        );
      });
      return null;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <>
          <Reader name="A" />
          <Reader name="B" />
          <CommitLogger />
        </>,
      );
    });
    assertLog(['A: 1', 'B: 1']);
    expect(commits).toEqual(['A: 1B: 1']);

    await act(async () => {
      startTransition(() => {
        store.update(2);
      });
      await waitFor(['A: 2']);
      // Interleave another transition update before B renders.
      startTransition(() => {
        store.update(3);
      });
    });
    // Restart before B reads the updated transition slot.
    assertLog(['A: 3', 'B: 3']);
    expect(commits).toEqual(['A: 1B: 1', 'A: 3B: 3']);
    expect(root).toMatchRenderedOutput('A: 3B: 3');
  });

  // @gate enableStore
  it('a replacement during a yield commits with the other store from the transition', async () => {
    const a = createStore(0);
    const b = createStore(0);

    function ReadA() {
      const value = use(a);
      Scheduler.log('A:' + value);
      return 'A:' + value + ' ';
    }
    function ReadB() {
      const value = use(b);
      Scheduler.log('B:' + value);
      return 'B:' + value + ' ';
    }
    function ReadBoth() {
      const text = use(a) + ',' + use(b);
      Scheduler.log('Both:' + text);
      return 'Both:' + text;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <>
          <ReadA />
          <ReadB />
          <ReadBoth />
        </>,
      );
    });
    assertLog(['A:0', 'B:0', 'Both:0,0']);

    await act(async () => {
      // One transition updates both stores.
      startTransition(() => {
        a.update(1);
        b.update(1);
      });
      // Render part of the transition, then interrupt it.
      await waitFor(['A:1']);
      ReactNoop.flushSync(() => {
        b.update(10);
      });
      assertLog(['A:1', 'B:10', 'Both:1,10']);
      expect(root).toMatchRenderedOutput('A:1 B:10 Both:1,10');
    });
    assertLog([]);
    expect(root).toMatchRenderedOutput('A:1 B:10 Both:1,10');
  });

  // @gate enableStore
  it('a derived store updated twice waits for the source in the pending Action', async () => {
    // Computing derived data in an event and storing it in another store
    // reads the latest values of the other stores, including updates from
    // transitions that haven't committed. Derive it during render instead.
    const latest = {posts: [{id: 0, score: 0}], comments: []};
    const derive = (p, c) => ({
      total: p.reduce((sum, x) => sum + x.score, 0),
      comments: c.length,
    });
    const posts = createStore(latest.posts);
    const comments = createStore(latest.comments);
    const stats = createStore(derive(latest.posts, latest.comments));

    function Score() {
      return 'score:' + use(posts)[0].score + ' ';
    }
    function Stats() {
      const {total, comments: count} = use(stats);
      return 'total:' + total + ' comments:' + count;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <>
          <Score />
          <Stats />
        </>,
      );
    });
    expect(root).toMatchRenderedOutput('score:0 total:0 comments:0');

    let resolve;
    await act(async () => {
      // An async transition keeps the transition pending.
      startTransition(async () => {
        latest.posts = [{...latest.posts[0], score: 1000}];
        posts.update(latest.posts);
        stats.update(derive(latest.posts, latest.comments));
        await new Promise(r => (resolve = r));
      });
    });
    await act(() => {
      ReactNoop.flushSync(() => {
        latest.comments = [...latest.comments, {id: 1}];
        comments.update(latest.comments);
        stats.update(derive(latest.posts, latest.comments));
      });
    });
    // Both writes to stats are part of the pending transition.
    expect(root).toMatchRenderedOutput('score:0 total:0 comments:0');

    await act(() => resolve());
    expect(root).toMatchRenderedOutput('score:1000 total:1000 comments:1');
  });

  // @gate enableStore
  it('async actions batch store updates with updates after await', async () => {
    const store = createStore('A');

    let setLabel;
    function App() {
      const [label, _setLabel] = useState('Initial');
      setLabel = _setLabel;
      return <Text text={label + ' ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Initial A']);

    let resolve;
    await act(async () => {
      startTransition(async () => {
        store.update('B');
        await new Promise(r => (resolve = r));
        startTransition(() => {
          setLabel('Updated');
        });
      });
    });
    assertLog([]);
    expect(root).toMatchRenderedOutput('Initial A');

    await act(() => resolve());
    assertLog(['Updated B']);
    expect(root).toMatchRenderedOutput('Updated B');
  });

  // @gate enableStore
  it('store updates do not count toward the warning about many updates in a transition', async () => {
    // The warning tells userland subscriptions to use a primitive React
    // provides instead. A store is one.
    const stores = [];
    const setStates = [];
    function Reader({index}) {
      setStates[index] = useState(0)[1];
      return use(stores[index]);
    }
    for (let i = 0; i < 11; i++) {
      stores.push(createStore(0));
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(stores.map((store, i) => <Reader key={i} index={i} />));
    });

    // Updating the state of eleven components in one transition warns.
    await act(() => {
      startTransition(() => setStates.forEach(setState => setState(1)));
    });
    assertConsoleWarnDev(
      [
        'Detected a large number of updates inside startTransition. ' +
          'If this is due to a subscription please re-write it to use React provided hooks. ' +
          'Otherwise concurrent mode guarantees are off the table.',
      ],
      {withoutStack: true},
    );

    // Updating eleven stores that they read doesn't.
    await act(() => {
      startTransition(() => stores.forEach(store => store.update(1)));
    });
    expect(root).toMatchRenderedOutput('11111111111');
  });

  // @gate enableStore && enableGestureTransition
  it('a store update inside a gesture transition throws and does not change the store', async () => {
    const store = createStore(0);

    function Reader({name}) {
      return <Text text={name + ': ' + use(store)} />;
    }

    const root1 = ReactNoop.createRoot();
    await act(() => root1.render(<Reader name="A" />));
    assertLog(['A: 0']);

    await act(() => {
      React.unstable_startGestureTransition({}, () => {
        store.update(1);
      });
    });
    assertLog([
      'reportError: Cannot update a store inside a startGestureTransition',
    ]);
    expect(root1).toMatchRenderedOutput('A: 0');

    await act(() => root1.render(null));
    const root2 = ReactNoop.createRoot();
    await act(() => root2.render(<Reader name="B" />));
    assertLog(['B: 0']);

    await act(() => store.update(1));
    assertLog(['B: 1']);
    expect(root2).toMatchRenderedOutput('B: 1');
  });

  describe('readers that mount during a transition', () => {
    // @gate enableStore
    it('a reader that mounts during a transition shows the committed value, then updates with the transition', async () => {
      const store = createStore(1);

      function Reader({name}) {
        return <Text text={name + ': ' + use(store)} />;
      }

      let setShowConditional;
      function App() {
        const [showConditional, _setShowConditional] = useState(false);
        setShowConditional = _setShowConditional;
        return (
          <>
            <Reader name="Stable" />
            {showConditional ? <Reader name="Conditional" /> : null}
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['Stable: 1']);

      let resolve;
      await act(async () => {
        startTransition(async () => {
          store.update(2);
          await new Promise(r => (resolve = r));
        });
      });
      assertLog([]);
      expect(root).toMatchRenderedOutput('Stable: 1');

      // Mount a new reader with a sync update. It should match its sibling,
      // which still shows the committed value.
      await act(() => setShowConditional(true));
      assertLog(['Stable: 1', 'Conditional: 1']);
      expect(root).toMatchRenderedOutput('Stable: 1Conditional: 1');

      // When the transition finishes, both readers update together.
      await act(() => resolve());
      assertLog(['Stable: 2', 'Conditional: 2']);
      expect(root).toMatchRenderedOutput('Stable: 2Conditional: 2');
    });

    // @gate enableStore
    it('a reader that mounts as part of the transition that updates the store reads the new value', async () => {
      const store = createStore(1);

      function Reader({name}) {
        return <Text text={name + ': ' + use(store)} />;
      }

      function App() {
        const value = use(store);
        Scheduler.log('App: ' + value);
        return value > 1 ? <Reader name="Conditional" /> : null;
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['App: 1']);

      await act(() => {
        startTransition(() => {
          store.update(2);
        });
      });
      assertLog(['App: 2', 'Conditional: 2']);
      expect(root).toMatchRenderedOutput('Conditional: 2');
    });

    // @gate enableStore
    it('a reader that mounts in a render in progress catches up with updates dispatched during it', async () => {
      const store = createStore(0);

      function Reader({id}) {
        return <Text text={id + ': ' + use(store)} />;
      }

      let setShowB;
      function App() {
        const [showB, _setShowB] = useState(false);
        setShowB = _setShowB;
        return (
          <>
            <Reader id="A" />
            {showB ? <Reader id="B" /> : null}
            <Text text="End" />
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['A: 0', 'End']);

      await act(async () => {
        startTransition(() => setShowB(true));
        await waitFor(['A: 0', 'B: 0']);
        // B has rendered but hasn't subscribed. Two updates in another
        // transition, which doesn't interrupt this render.
        startTransition(() => {
          store.update(1);
          store.update(2);
        });
      });
      // B commits with the value it rendered, then catches up along with A.
      assertLog(['End', 'A: 2', 'B: 2']);
      expect(root).toMatchRenderedOutput('A: 2B: 2End');
    });

    // @gate enableStore
    it('keeps the snapshot when one reader replaces another in the same commit', async () => {
      const store = createStore(0);
      function Reader({name}) {
        return <Text text={name + use(store)} />;
      }
      const root = ReactNoop.createRoot();
      await act(() => root.render(<Reader key="a" name="A" />));
      assertLog(['A0']);
      await act(() => {
        startTransition(() => store.update(1));
        ReactNoop.flushSync(() => root.render(<Reader key="b" name="B" />));
        assertLog(['B0']);
        expect(root).toMatchRenderedOutput('B0');
      });
      assertLog(['B1']);
      expect(root).toMatchRenderedOutput('B1');
    });

    // @gate enableStore
    it('a first reader after a subscription gap keeps the committed value during a transition', async () => {
      const store = createStore(0);

      function Reader() {
        return <Text text={'Reader: ' + use(store)} />;
      }

      let setShow, setTab, setCount;
      function App() {
        const [show, _setShow] = useState(true);
        const [tab, _setTab] = useState('a');
        const [count, _setCount] = useState(0);
        setShow = _setShow;
        setTab = _setTab;
        setCount = _setCount;
        return (
          <>
            <Text text={'Tab: ' + tab + ' ' + count} />
            {show && <Reader />}
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['Tab: a 0', 'Reader: 0']);

      await act(async () => {
        startTransition(() => {
          store.update(1);
          setTab('b');
        });
        ReactNoop.flushSync(() => setShow(false));
        expectStoreOwned(store, false);
        expectNoPendingUpdates(store);
        ReactNoop.flushSync(() => setCount(1));
        // The tab and its store write are both still pending.
        ReactNoop.flushSync(() => setShow(true));
        assertLog(['Tab: a 0', 'Tab: a 1', 'Tab: a 1', 'Reader: 0']);
        expect(root).toMatchRenderedOutput('Tab: a 1Reader: 0');
      });
      assertLog(['Tab: b 1', 'Reader: 1']);
      expect(root).toMatchRenderedOutput('Tab: b 1Reader: 1');
    });

    // @gate enableStore
    it('a first reader after a subscription gap keeps the committed value during an async action', async () => {
      const store = createStore(0);

      function Reader() {
        return <Text text={'Reader: ' + use(store)} />;
      }

      let setShow;
      function App() {
        const [show, _setShow] = useState(true);
        setShow = _setShow;
        return show ? <Reader /> : <Text text="Nothing" />;
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['Reader: 0']);

      let resolve;
      await act(() => {
        startTransition(async () => {
          store.update(1);
          await new Promise(r => (resolve = r));
        });
      });
      assertLog([]);
      expect(root).toMatchRenderedOutput('Reader: 0');

      // Unmount the only reader while the action is pending.
      await act(() => setShow(false));
      assertLog(['Nothing']);

      expectStoreOwned(store, false);
      await act(() => ReactNoop.flushSync(() => setShow(true)));
      assertLog(['Reader: 0']);
      expect(root).toMatchRenderedOutput('Reader: 0');

      await act(() => resolve());
      assertLog(['Reader: 1']);
      expect(root).toMatchRenderedOutput('Reader: 1');
    });
  });

  // Before the first read, the lane storage keeps the previous value.
  describe('updates to a store that no root reads', () => {
    // @gate enableStore
    it('a reader that mounts in the same transition sees an unread update', async () => {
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

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['Nothing']);

      await act(() => {
        startTransition(() => {
          store.update(2);
          setShow(true);
        });
      });
      assertLog(['Reader: 2']);
      expect(root).toMatchRenderedOutput('Reader: 2');
      expectNoPendingUpdates(store);
    });

    // @gate enableStore
    it('an urgent first reader skips all writes from a pending action', async () => {
      const store = createStore('');

      function Reader() {
        return <Text text={'Reader: ' + use(store)} />;
      }

      let setShow;
      function App() {
        const [show, _setShow] = useState(false);
        setShow = _setShow;
        return show ? <Reader /> : <Text text="Nothing" />;
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['Nothing']);

      let resolve;
      await act(() => {
        startTransition(async () => {
          store.update('A');
          await new Promise(r => (resolve = r));
        });
      });
      store.update('B');
      await act(() => ReactNoop.flushSync(() => setShow(true)));
      assertLog(['Reader: ']);
      expect(root).toMatchRenderedOutput('Reader: ');

      await act(() => resolve());
      assertLog(['Reader: B']);
      expectNoPendingUpdates(store);
    });

    // @gate enableStore
    it('an unread update whose transition is done stays visible when a later transition starts', async () => {
      const store = createStore(1);

      function Reader() {
        return <Text text={'Reader: ' + use(store)} />;
      }

      let setShow, setTab;
      function App() {
        const [show, _setShow] = useState(false);
        const [tab, _setTab] = useState('a');
        setShow = _setShow;
        setTab = _setTab;
        return (
          <>
            <Text text={'Tab: ' + tab} />
            {show ? <Reader /> : null}
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['Tab: a']);

      // A transition that only updates a store nothing reads. It has
      // nothing to render, so it's done when the event ends.
      await act(() => {
        startTransition(() => {
          store.update(2);
        });
      });

      await act(() => {
        startTransition(() => {
          setTab('b');
        });
        // A reader that mounts urgently shows the update of the transition
        // that's done, and not the pending tab.
        ReactNoop.flushSync(() => setShow(true));
        assertLog(['Tab: a', 'Reader: 2']);
      });
      assertLog(['Tab: b', 'Reader: 2']);
    });

    // @gate enableStore
    it('an unread update whose transition had nothing else to render is visible after its lane is reused', async () => {
      const store = createStore(1);
      const otherStore = createStore(0);
      const never = new Promise(() => {});

      function Reader() {
        return <Text text={'Reader: ' + use(store)} />;
      }

      let setShow, setTab;
      function App() {
        const [show, _setShow] = useState(false);
        const [tab, _setTab] = useState('a');
        setShow = _setShow;
        setTab = _setTab;
        if (tab === 'b') {
          use(never);
        }
        return (
          <>
            <Text text={'Tab: ' + tab} />
            {show ? <Reader /> : null}
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['Tab: a']);

      // No root reads the store, and the transition updates nothing else,
      // so it's done when the event ends.
      await act(() => startTransition(() => store.update(2)));
      // Use the rest of the transition lanes, with updates to another store
      // that no root reads, so nothing commits.
      for (let i = 1; i < 10; i++) {
        await act(() => startTransition(() => otherStore.update(i)));
      }
      // This transition gets the same lane as the first one, and suspends.
      await act(() => startTransition(() => setTab('b')));
      assertLog([]);

      await act(() => ReactNoop.flushSync(() => setShow(true)));
      assertLog(['Tab: a', 'Reader: 2']);
      expect(root).toMatchRenderedOutput('Tab: aReader: 2');
    });

    // @gate enableStore
    it('preserves an unread write through an abandoned first render', async () => {
      const store = createStore(1);

      function Reader() {
        return <Text text={'Reader: ' + use(store)} />;
      }

      let setShow;
      function App() {
        const [show, _setShow] = useState(false);
        setShow = _setShow;
        return show ? (
          <>
            <Reader />
            <Text text="After" />
          </>
        ) : (
          <Text text="Nothing" />
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['Nothing']);

      let resolve;
      await act(() => {
        startTransition(async () => {
          store.update(2);
          await new Promise(r => (resolve = r));
        });
      });

      await act(async () => {
        ReactNoop.idleUpdates(() => setShow(true));
        // The action is still pending. Abandon the first read before it
        // commits a subscription, then check that the write survives.
        await waitFor(['Reader: 1']);
        ReactNoop.flushSync(() => setShow(false));
      });
      assertLog([]);

      // The action finishes. Its update is done, and nothing reads the
      // store, so nothing keeps it.
      await act(() => resolve());
      expectStoreOwned(store, false);
      expectNoPendingUpdates(store);

      // A reader that mounts now renders the update right away.
      await act(() => ReactNoop.flushSync(() => setShow(true)));
      assertLog(['Reader: 2', 'After']);
      expect(root).toMatchRenderedOutput('Reader: 2After');
    });
    // @gate enableStore
    it('an unread transition leaves no pending work', async () => {
      const store = createStore('A');
      ReactNoop.createRoot().render(<Text text="Unrelated" />);
      await act(() => {});
      assertLog(['Unrelated']);

      await act(() => startTransition(() => store.update('B')));
      expectNoPendingUpdates(store);

      store.update('C');
      expectNoPendingUpdates(store);
    });

    // @gate enableStore
    it('an unread action leaves no pending work on settlement', async () => {
      const store = createStore('A');
      ReactNoop.createRoot().render(<Text text="Unrelated" />);
      await act(() => {});
      assertLog(['Unrelated']);

      let resolve;
      await act(() =>
        startTransition(async () => {
          store.update('B');
          await new Promise(r => (resolve = r));
        }),
      );
      await act(() => resolve());
      expectNoPendingUpdates(store);
    });

    // @gate enableStore
    it('an unread update from an async action that is done is visible after its lane is reused', async () => {
      const store = createStore(1);
      const otherStore = createStore(0);
      const never = new Promise(() => {});

      function Reader() {
        return <Text text={'Reader: ' + use(store)} />;
      }

      let setShow, setTab;
      function App() {
        const [show, _setShow] = useState(false);
        const [tab, _setTab] = useState('a');
        setShow = _setShow;
        setTab = _setTab;
        if (tab === 'b') {
          use(never);
        }
        return (
          <>
            <Text text={'Tab: ' + tab} />
            {show ? <Reader /> : null}
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['Tab: a']);

      let resolve;
      await act(() =>
        startTransition(async () => {
          store.update(2);
          await new Promise(r => (resolve = r));
        }),
      );
      // The action is done. Nothing else rendered in it.
      await act(() => resolve());
      // Use the rest of the transition lanes, with updates to another store
      // that no root reads, so nothing commits.
      for (let i = 1; i <= 9; i++) {
        await act(() => startTransition(() => otherStore.update(i)));
      }
      // This transition gets the action's lane, and it suspends.
      await act(() => startTransition(() => setTab('b')));
      assertLog([]);

      // The action is done, so a reader that mounts shows its update.
      await act(() => ReactNoop.flushSync(() => setShow(true)));
      assertLog(['Tab: a', 'Reader: 2']);
      expect(root).toMatchRenderedOutput('Tab: aReader: 2');
    });
  });
  // @gate enableStore
  it('does not reveal an async action update in a boundary that was waiting on the store before the action is done', async () => {
    const store = createStore(0);
    // Suspends until the data for the value it read is loaded. It never
    // committed, so the boundary is what subscribes to the store.
    function Child() {
      return <AsyncText text={'Data ' + use(store)} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback={<Text text="Loading" />}>
          <Child />
        </Suspense>,
      ),
    );
    assertLog(['Suspend! [Data 0]', 'Loading', 'Suspend! [Data 0]']);
    // The data for the action's value is already loaded.
    resolveText('Data 1');
    let resolve;
    await act(() => {
      startTransition(async () => {
        store.update(1);
        await new Promise(r => (resolve = r));
      });
    });
    assertLog([]);
    expect(root).toMatchRenderedOutput('Loading');
    await act(() => resolve());
    assertLog(['Data 1']);
    expect(root).toMatchRenderedOutput('Data 1');
  });

  // @gate enableStore
  it('does not commit an async action update read only by a hidden reader before the action is done', async () => {
    const store = createStore(0);
    function Reader({name}) {
      return <Text text={name + ': ' + use(store)} />;
    }
    let setShow;
    function App() {
      const [show, _setShow] = useState(false);
      setShow = _setShow;
      return (
        <>
          <Activity mode="hidden">
            <Reader name="Hidden" />
          </Activity>
          {show ? <Reader name="Visible" /> : null}
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Hidden: 0']);

    let resolve;
    await act(() => {
      startTransition(async () => {
        store.update(1);
        await new Promise(r => (resolve = r));
      });
    });
    // The action is pending, so its update isn't rendered, even in the
    // hidden tree.
    assertLog([]);

    // A reader that mounts urgently shows the committed value.
    await act(() => ReactNoop.flushSync(() => setShow(true)));
    assertLog(['Visible: 0']);
    expect(root).toMatchRenderedOutput('Visible: 0');

    await act(() => resolve());
    assertLog(['Visible: 1', 'Hidden: 1']);
    expect(root).toMatchRenderedOutput('Visible: 1');
  });

  // @gate enableStore
  it('does not commit an async action update whose only rendered reader suspends inside a boundary showing its fallback', async () => {
    const store = createStore(0);
    function Reader({name}) {
      return <Text text={name + ': ' + use(store)} />;
    }
    let setTab, setShow;
    function App() {
      const [tab, _setTab] = useState('a');
      const [show, _setShow] = useState(false);
      setTab = _setTab;
      setShow = _setShow;
      return (
        <>
          <Suspense fallback={<Text text="Loading" />}>
            <Reader name="Inner" />
            <AsyncText text={'Tab ' + tab} />
          </Suspense>
          {show ? <Reader name="Outer" /> : null}
        </>
      );
    }
    resolveText('Tab a');
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Inner: 0', 'Tab a']);

    // An urgent update suspends, so the boundary shows its fallback and the
    // reader is hidden.
    await act(() => ReactNoop.flushSync(() => setTab('b')));
    assertLog([
      'Inner: 0',
      'Suspend! [Tab b]',
      'Loading',
      'Inner: 0',
      'Suspend! [Tab b]',
    ]);

    let resolve;
    await act(() => {
      startTransition(async () => {
        store.update(1);
        await new Promise(r => (resolve = r));
      });
    });
    assertLog([]);

    // A reader that mounts urgently while the action is pending shows the
    // committed value.
    await act(() => ReactNoop.flushSync(() => setShow(true)));
    assertLog([
      'Inner: 0',
      'Suspend! [Tab b]',
      'Loading',
      'Outer: 0',
      'Inner: 0',
      'Suspend! [Tab b]',
    ]);
    expect(root).toMatchRenderedOutput('LoadingOuter: 0');

    await act(() => resolve());
    assertLog([
      'Inner: 1',
      'Suspend! [Tab b]',
      'Outer: 1',
      'Inner: 1',
      'Suspend! [Tab b]',
    ]);
    await act(() => resolveText('Tab b'));
    assertLog(['Inner: 1', 'Tab b']);
    expect(root).toMatchRenderedOutput('Inner: 1Tab bOuter: 1');
  });

  // @gate enableStore
  it('waits to reveal an Activity until overlapping writes settle despite a replacement inside flushSync', async () => {
    const store = createStore('A');
    let setVisible;
    function Reader({name}) {
      const value = use(store);
      Scheduler.log(name + ': ' + value);
      return <span prop={name + ': ' + value} />;
    }
    function Gate({children}) {
      const [visible, _setVisible] = useState(false);
      setVisible = _setVisible;
      return (
        <Activity mode={visible ? 'visible' : 'hidden'}>{children}</Activity>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Reader name="Visible" />
          <Gate>
            <Reader name="Hidden" />
          </Gate>
        </>,
      ),
    );
    assertLog(['Visible: A', 'Hidden: A']);

    // A transition updates the store and reveals the hidden reader. It
    // starts rendering.
    startTransition(() => {
      store.update('B');
      setVisible(true);
    });
    await waitFor(['Visible: B']);
    // An async action updates the store, and is still pending.
    let resolveAction;
    startTransition(async () => {
      store.update('C');
      await new Promise(resolve => (resolveAction = resolve));
    });
    // Replacing the pending value does not unblock the Action.
    ReactNoop.flushSync(() => store.update('D'));
    await act(() => {});
    assertLog([]);
    expect(root).toMatchRenderedOutput(
      <>
        <span prop="Visible: A" />
        <span hidden={true} prop="Hidden: A" />
      </>,
    );
    await act(() => resolveAction());
    assertLog(['Visible: D', 'Hidden: D']);
    expect(root).toMatchRenderedOutput(
      <>
        <span prop="Visible: D" />
        <span prop="Hidden: D" />
      </>,
    );
  });
});

describe('Suspense and Activity', () => {
  // @gate enableStore
  it('a reader in a suspended tree mounts with the latest value', async () => {
    const store = createStore('A');
    let resolve;
    const promise = new Promise(r => (resolve = r));
    let resolved = false;
    promise.then(() => {
      resolved = true;
    });

    function Suspender() {
      if (!resolved) {
        throw promise;
      }
      return null;
    }

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Suspense fallback={<Text text="Loading" />}>
          <Reader />
          <Suspender />
        </Suspense>,
      );
    });
    assertLog(['Reader: A', 'Loading', 'Reader: A']);
    expect(root).toMatchRenderedOutput('Loading');

    await act(() => store.update('B'));
    await act(() => resolve());
    assertLog(['Reader: B']);
    expect(root).toMatchRenderedOutput('Reader: B');

    await act(() => store.update('C'));
    assertLog(['Reader: C']);
  });

  // @gate enableStore
  it('a store update does not retry a boundary for a sibling that mounts after the suspended component', async () => {
    const store = createStore('A');
    let resolve;
    const promise = new Promise(r => (resolve = r));
    let resolved = false;
    promise.then(() => {
      resolved = true;
    });

    function Suspender() {
      if (!resolved) {
        Scheduler.log('Suspend!');
        throw promise;
      }
      return <Text text="Suspender" />;
    }

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Suspense fallback={<Text text="Loading" />}>
          <Suspender />
          <Reader />
        </Suspense>,
      );
    });
    // The fallback commits, then the siblings of the suspended component
    // render in a prerender pass.
    assertLog(['Suspend!', 'Loading', 'Suspend!', 'Reader: A']);
    expect(root).toMatchRenderedOutput('Loading');

    await act(() => store.update('B'));
    // The Reader never committed, so it isn't subscribed, and the boundary
    // only waits on stores read by the component that suspended and the
    // components above it. Retrying wouldn't stop it from suspending.
    assertLog([]);

    await act(() => resolve());
    // The boundary retries when the data resolves, and the Reader mounts with
    // the latest value.
    assertLog(['Suspender', 'Reader: B']);
    expect(root).toMatchRenderedOutput('SuspenderReader: B');
  });

  // @gate enableStore
  it('a hidden reader in a boundary showing its fallback renders store updates', async () => {
    const store = createStore('A');
    let resolve;
    const promise = new Promise(r => (resolve = r));
    let resolved = false;
    promise.then(() => {
      resolved = true;
    });

    function Suspender({suspend}) {
      if (suspend && !resolved) {
        Scheduler.log('Suspend!');
        throw promise;
      }
      return <Text text="Suspender" />;
    }

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    let setSuspend;
    function App() {
      const [suspend, _setSuspend] = useState(false);
      setSuspend = _setSuspend;
      return (
        <Suspense fallback={<Text text="Loading" />}>
          <Reader />
          <Suspender suspend={suspend} />
        </Suspense>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Reader: A', 'Suspender']);

    // The content hides and the fallback shows. The Reader stays mounted.
    await act(() => setSuspend(true));
    assertLog(['Reader: A', 'Suspend!', 'Loading', 'Reader: A', 'Suspend!']);
    expect(root).toMatchRenderedOutput('Loading');

    await act(() => store.update('B'));
    // The hidden Reader stays subscribed, so the store update renders it. The
    // component that suspended still suspends, so the fallback stays.
    assertLog(['Reader: B', 'Suspend!', 'Reader: B', 'Suspend!']);
    expect(root).toMatchRenderedOutput('Loading');

    await act(() => resolve());
    assertLog(['Reader: B', 'Suspender']);
    expect(root).toMatchRenderedOutput('Reader: BSuspender');
  });

  // @gate enableStore
  it('a store update retries a boundary whose reader suspended on mount', async () => {
    const store = createStore(new Promise(() => {}));
    let setFallback;
    function Fallback() {
      const [text, set] = useState('Loading');
      setFallback = set;
      return <Text text={text} />;
    }

    function Consumer() {
      return <Text text={use(use(store))} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Suspense fallback={<Fallback />}>
          <Consumer />
        </Suspense>,
      );
    });
    // The Consumer never committed, so it can't subscribe. The boundary
    // subscribes to the stores it read instead.
    assertLog(['Loading']);

    // A fallback-only update skips the primary children. Keep the queue
    // from their last attempt so the store can still unblock the boundary.
    await act(() => setFallback('Still loading'));
    assertLog(['Still loading']);

    await act(() => {
      store.update({status: 'fulfilled', value: 'Result', then() {}});
    });
    assertLog(['Result']);
    expect(root).toMatchRenderedOutput('Result');

    // Now that it has committed, the Consumer is subscribed.
    await act(() => {
      store.update({status: 'fulfilled', value: 'Next', then() {}});
    });
    assertLog(['Next']);
    expect(root).toMatchRenderedOutput('Next');
  });

  // @gate enableStore
  it('a store update retries a boundary whose new reader suspended during an update', async () => {
    const store = createStore(new Promise(() => {}));

    function Consumer() {
      return <Text text={use(use(store))} />;
    }

    let setShow;
    function Show() {
      const [show, _setShow] = useState(false);
      setShow = _setShow;
      return show ? <Consumer /> : <Text text="Nothing" />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Suspense fallback={<Text text="Loading" />}>
          <Show />
        </Suspense>,
      );
    });
    assertLog(['Nothing']);

    await act(() => setShow(true));
    assertLog(['Loading']);
    expect(root).toMatchRenderedOutput('Loading');

    await act(() => {
      store.update({status: 'fulfilled', value: 'Result', then() {}});
    });
    assertLog(['Result']);
    expect(root).toMatchRenderedOutput('Result');
  });

  // @gate enableStore
  it('a store update does not retry suspended content that does not read the store', async () => {
    const store = createStore(0);

    function Fallback() {
      return <Text text={'Loading ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Suspense fallback={<Fallback />}>
          <AsyncText text="Content" />
        </Suspense>,
      );
    });
    // After the fallback commits, React tries the content again.
    assertLog(['Suspend! [Content]', 'Loading 0', 'Suspend! [Content]']);

    // A store update only schedules the components that read it. Unlike a
    // context Provider whose value changes, it doesn't retry the content
    // below the boundary.
    await act(() => store.update(1));
    assertLog(['Loading 1']);
    expect(root).toMatchRenderedOutput('Loading 1');
  });

  // @gate enableStore
  it('retries a suspended store reader in the same transition as companion state', async () => {
    const store = createStore('Pending');
    let setLabel;
    const commits = [];
    function Reader() {
      return <AsyncText text={use(store)} />;
    }
    const content = (
      <Suspense fallback="Loading">
        <Reader />
      </Suspense>
    );
    function App() {
      const [label, set] = useState('Before');
      setLabel = set;
      useLayoutEffect(() => {
        commits.push(root.getChildrenAsJSX());
      });
      return (
        <>
          <AsyncText text={label} /> {content}
        </>
      );
    }

    resolveText('Before');
    resolveText('Ready');
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Before', 'Suspend! [Pending]', 'Suspend! [Pending]']);
    await act(() => {
      startTransition(() => {
        store.update('Ready');
        setLabel('After');
      });
    });
    assertLog(['Suspend! [After]', 'Ready']);
    expect(root).toMatchRenderedOutput('Before Loading');

    await act(() => resolveText('After'));
    assertLog(['After', 'Ready']);
    expect(commits).toEqual(['Before Loading', 'After Ready']);
  });

  // @gate enableStore && enableSuspenseCallback
  it('passes only wakeables to the suspense callback when a store is read', async () => {
    const promise = new Promise(() => {});
    const store = createStore(promise);
    const calls = [];
    function Reader() {
      return use(use(store));
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Suspense
          fallback="Loading"
          suspenseCallback={queue => calls.push(queue)}>
          <Reader />
        </Suspense>,
      );
    });
    expect(calls.length).toBeGreaterThan(0);
    calls.forEach(queue => {
      expect(queue.size).toBe(1);
      expect(queue.has(promise)).toBe(true);
    });
  });

  // @gate enableStore
  it('retries the outer boundary when a store can unblock a child whose fallback suspended', async () => {
    const never = new Promise(() => {});
    const store = createStore(false);
    function Content() {
      if (!use(store)) use(never);
      return 'Ready';
    }
    function Fallback() {
      return use(never);
    }
    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Suspense fallback="Outer">
          <Suspense fallback={<Fallback />}>
            <Content />
          </Suspense>
        </Suspense>,
      );
    });
    expect(root).toMatchRenderedOutput('Outer');
    await act(() => store.update(true));
    expect(root).toMatchRenderedOutput('Ready');
    await act(() => root.render(null));
    expectStoreOwned(store, false);
  });

  // @gate enableStore && enableSuspenseList
  it('retries a dropped tail row when its store selects ready content', async () => {
    const SuspenseList = React.unstable_SuspenseList;
    const never = new Promise(() => {});
    const store = createStore(false);
    function Content({ready}) {
      if (!ready) use(never);
      return 'B';
    }
    function Row() {
      const ready = use(store);
      return (
        <Suspense fallback="Loading">
          <Content ready={ready} />
        </Suspense>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <SuspenseList revealOrder="forwards" tail="hidden">
          <Suspense fallback="Loading">A</Suspense>
          <Row />
        </SuspenseList>,
      );
    });
    expect(root).toMatchRenderedOutput('A');
    await act(() => store.update(true));
    expect(root).toMatchRenderedOutput('AB');
    await act(() => root.render(null));
    expectStoreOwned(store, false);
  });

  // @gate enableStore
  it('switches store subscriptions while suspended on the same promise', async () => {
    const never = new Promise(() => {});
    const a = createStore(never);
    const b = createStore(never);
    function Row({store}) {
      return use(use(store));
    }
    const root = ReactNoop.createRoot();
    function render(store) {
      root.render(
        <Suspense fallback="Loading">
          <Row store={store} />
        </Suspense>,
      );
    }
    await act(() => render(a));
    expectStoreOwned(a, true);
    await act(() => render(b));
    expect(root).toMatchRenderedOutput('Loading');
    expectStoreOwned(a, false);
    expectStoreOwned(b, true);
    await act(() => b.update(Promise.resolve('B')));
    expect(root).toMatchRenderedOutput('B');
    await act(() => root.render(null));
    expectStoreOwned(b, false);
  });

  // @gate enableStore
  it('unsubscribes when a suspended child retries and stops reading the store', async () => {
    const store = createStore('A');
    let resolve;
    const promise = new Promise(r => {
      resolve = r;
    });

    function Reader({shouldRead}) {
      const value = shouldRead ? use(store) : 'Skipped';
      Scheduler.log(value);
      use(promise);
      return value;
    }

    const root = ReactNoop.createRoot();
    function render(shouldRead) {
      root.render(
        <Suspense fallback="Loading">
          <Reader shouldRead={shouldRead} />
        </Suspense>,
      );
    }

    await act(() => render(true));
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('Loading');
    expectStoreOwned(store, true);

    await act(() => render(false));
    assertLog(['Skipped', 'Skipped']);
    expect(root).toMatchRenderedOutput('Loading');
    expectStoreOwned(store, false);

    await act(() => store.update('B'));
    assertLog([]);
    expect(root).toMatchRenderedOutput('Loading');

    await act(() => resolve());
    assertLog(['Skipped']);
    expect(root).toMatchRenderedOutput('Skipped');
    expectStoreOwned(store, false);
    await act(() => store.update('C'));
    assertLog([]);
  });

  // @gate enableStore
  it('a boundary waiting on a store unsubscribes when it unmounts', async () => {
    const store = createStore(new Promise(() => {}));

    function Consumer() {
      return <Text text={use(use(store))} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Suspense fallback={<Text text="Loading" />}>
          <Consumer />
        </Suspense>,
      );
    });
    assertLog(['Loading']);
    expectStoreOwned(store, true);

    await act(() => root.render(null));
    expectStoreOwned(store, false);
  });

  // @gate enableStore
  it('readers in a hidden Activity update in the background', async () => {
    const store = createStore('A');

    function Reader({name}) {
      return <Text text={name + ': ' + use(store)} />;
    }

    let setMode;
    function App() {
      const [mode, _setMode] = useState('visible');
      setMode = _setMode;
      return (
        <>
          <Reader name="Visible" />
          <Activity mode={mode}>
            <Reader name="Hidden" />
          </Activity>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Visible: A', 'Hidden: A']);

    await act(() => setMode('hidden'));
    assertLog(['Visible: A', 'Hidden: A']);

    await act(async () => {
      store.update('B');
      // The visible reader updates first. The hidden one updates later, at
      // offscreen priority.
      await waitForPaint(['Visible: B']);
    });
    assertLog(['Hidden: B']);

    // When it's revealed, it already shows the latest value.
    await act(() => setMode('visible'));
    assertLog(['Visible: B', 'Hidden: B']);
    expect(root).toMatchRenderedOutput('Visible: BHidden: B');
  });

  // @gate enableStore
  it('a hidden reader renders the value committed at the root, not an intermediate value', async () => {
    const text = createStore('A');
    const step = createStore(0);

    function Child() {
      return <AsyncText text={use(text) + use(step)} />;
    }

    const root = ReactNoop.createRoot();
    resolveText('A0');
    await act(() => {
      root.render(
        <Activity mode="hidden">
          <span>
            <Child />
          </span>
        </Activity>,
      );
    });
    assertLog(['A0']);
    expect(root).toMatchRenderedOutput(<span hidden={true}>A0</span>);

    // An explicit transition followed by a write inside flushSync.
    await act(() => {
      startTransition(() => {
        step.update(1);
      });
      ReactNoop.flushSync(() => {
        text.update('B');
      });
    });
    // Activity defers the reader while both store writes commit. When the
    // hidden tree renders, it sees B1 on its first attempt.
    assertLog(['Suspend! [B1]']);
    expect(root).toMatchRenderedOutput(<span hidden={true}>A0</span>);

    await act(() => resolveText('B1'));
    assertLog(['B1']);
    expect(root).toMatchRenderedOutput(<span hidden={true}>B1</span>);
  });

  // @gate enableStore
  it('readers inside a revealed Activity read the same version as the rest of the tree', async () => {
    const store = createStore(0);

    function Reader({name}) {
      return <Text text={name + ': ' + use(store)} />;
    }

    let setMode;
    function App() {
      const [mode, _setMode] = useState('visible');
      setMode = _setMode;
      return (
        <>
          <Reader name="Outside" />
          <Activity mode={mode}>
            <Reader name="Inside" />
          </Activity>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Outside: 0', 'Inside: 0']);

    await act(async () => {
      // Hide the Activity at idle priority, so its base lanes are IdleLane.
      ReactNoop.idleUpdates(() => setMode('hidden'));
      await waitForPaint(['Outside: 0']);
      // A store transition is pending when a sync update reveals
      // the Activity, before its hidden tree has rendered.
      ReactNoop.idleUpdates(() => store.update(1));
      ReactNoop.flushSync(() => setMode('visible'));
      // The revealed tree renders with its base lanes too, but store reads
      // use the lanes of the root, so both readers skip the transition.
      assertLog(['Outside: 0', 'Inside: 0']);
      expect(root).toMatchRenderedOutput('Outside: 0Inside: 0');
    });
    assertLog(['Outside: 1', 'Inside: 1']);
    expect(root).toMatchRenderedOutput('Outside: 1Inside: 1');
  });
  // @gate enableStore
  it('a store update retries an outer boundary in a hidden Activity when a nested boundary also suspends', async () => {
    const never = {then() {}};
    const fulfilled = value => ({status: 'fulfilled', value, then() {}});
    const outer = createStore(never);
    const inner = createStore(never);

    function OuterReader() {
      return <Text text={'Outer: ' + use(use(outer))} />;
    }
    function InnerReader() {
      return <Text text={'Inner: ' + use(use(inner))} />;
    }

    // The same element each render, so revealing the tree reuses the work
    // done while it was hidden.
    const content = (
      <Suspense fallback={<Text text="Loading outer" />}>
        <OuterReader />
        <Suspense fallback={<Text text="Loading inner" />}>
          <InnerReader />
        </Suspense>
      </Suspense>
    );
    let setMode;
    function App() {
      const [mode, _setMode] = useState('hidden');
      setMode = _setMode;
      return <Activity mode={mode}>{content}</Activity>;
    }

    // A hidden render doesn't skip the siblings of a component that
    // suspends, so the nested boundary suspends before the outer one takes
    // its reads. Each boundary keeps its own.
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Loading inner', 'Loading outer']);

    await act(() => outer.update(fulfilled('A')));
    assertLog(['Outer: A', 'Loading inner']);
    await act(() => setMode('visible'));
    assertLog([]);
    expect(root).toMatchRenderedOutput('Outer: ALoading inner');
  });

  // @gate enableStore && enableSuspenseList
  it('releases a list store subscription when the next attempt suspends on a different promise', async () => {
    const SuspenseList = React.unstable_SuspenseList;
    const store = createStore(new Promise(() => {}));
    let resolve;
    const replacement = new Promise(r => {
      resolve = r;
    });
    function Row({readStore}) {
      return use(readStore ? use(store) : replacement);
    }
    function App({readStore}) {
      return (
        <SuspenseList revealOrder="together">
          <Suspense fallback="Loading A">
            <Row readStore={readStore} />
          </Suspense>
          <Suspense fallback="Loading B">B</Suspense>
        </SuspenseList>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App readStore={true} />));
    expectStoreOwned(store, true);
    await act(() => root.render(<App readStore={false} />));
    expect(root).toMatchRenderedOutput('Loading ALoading B');
    expectStoreOwned(store, false);

    await act(() => resolve('A'));
    expect(root).toMatchRenderedOutput('AB');
  });

  // @gate enableStore && enableSuspenseList
  it('retries successive store dependencies before revealing a together list', async () => {
    const SuspenseList = React.unstable_SuspenseList;
    const never = new Promise(() => {});
    const a = createStore(never);
    const b = createStore(never);
    function Row({store}) {
      return use(use(store));
    }

    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <SuspenseList revealOrder="together">
          <Suspense fallback="Loading A">
            <Row store={a} />
          </Suspense>
          <Suspense fallback="Loading B">
            <Row store={b} />
          </Suspense>
        </SuspenseList>,
      ),
    );
    expect(root).toMatchRenderedOutput('Loading ALoading B');
    await act(() => a.update(Promise.resolve('A')));
    expect(root).toMatchRenderedOutput('Loading ALoading B');
    await act(() => b.update(Promise.resolve('B')));
    expect(root).toMatchRenderedOutput('AB');
    expect(a._readers.size).toBe(1);
    expect(b._readers.size).toBe(1);
  });

  // @gate enableStore && enableSuspenseList
  it('a store update retries a row of a "together" list whose reader suspended on mount', async () => {
    const SuspenseList = React.unstable_SuspenseList;
    const never = {then() {}};
    const store = createStore(never);
    function Row() {
      return <Text text={'A: ' + use(use(store))} />;
    }

    // The list takes over the row's retry queue before forcing fallbacks.
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <SuspenseList revealOrder="together">
          <Suspense fallback={<Text text="Loading A" />}>
            <Row />
          </Suspense>
          <Suspense fallback={<Text text="Loading B" />}>
            <Text text="B" />
          </Suspense>
        </SuspenseList>,
      ),
    );
    assertLog(['Loading A', 'B', 'Loading A', 'Loading B']);
    expect(root).toMatchRenderedOutput('Loading ALoading B');

    await act(() =>
      store.update({status: 'fulfilled', value: 'Result', then() {}}),
    );
    assertLog(['A: Result', 'B']);
    expect(root).toMatchRenderedOutput('A: ResultB');
    // Only the mounted reader remains subscribed after reveal.
    expect(store._readers.size).toBe(1);
    await act(() => root.render(null));
    expectStoreOwned(store, false);
  });
});

describe('updates during render', () => {
  // @gate enableStore
  it('an error boundary catches a store write that invalidates every attempt', async () => {
    const store = createStore(0);
    function Counter() {
      store.update(use(store) + 1);
      return null;
    }
    const root = createRootLoggingErrors();
    await act(() =>
      root.render(
        <ErrorBoundary fallback="Stopped">
          <Counter />
        </ErrorBoundary>,
      ),
    );
    assertConsoleErrorDev([storeUpdateInRenderWarning('Counter')]);
    assertLog(['onCaughtError: Maximum update depth exceeded']);
    expect(root).toMatchRenderedOutput('Stopped');
  });

  // @gate enableStore
  it('warns when a store is updated during render and retries with the write', async () => {
    const store = createStore(0);

    function App() {
      const value = use(store);
      if (value === 1) {
        store.update(2);
      }
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog([0]);

    await act(() => store.update(1));
    assertConsoleErrorDev([storeUpdateInRenderWarning('App')]);
    assertLog([1, 2]);
    expect(root).toMatchRenderedOutput('2');
  });

  // @gate enableStore
  it('keeps rendering until there are no more updates during render', async () => {
    const store = createStore(0);

    function Counter() {
      const count = use(store);
      if (count < 3) {
        store.update(count + 1);
      }
      return <Text text={count} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Counter />));
    // Each update is rendered after the render that dispatched it, and the
    // warning fires once.
    assertConsoleErrorDev([storeUpdateInRenderWarning('Counter')]);
    assertLog([0, 1, 2, 3]);
    expect(root).toMatchRenderedOutput('3');
  });

  // @gate enableStore
  it('warns once per component that updates a store another component reads', async () => {
    const store = createStore(0);

    function Foo() {
      return <Text text={'Foo [' + use(store) + ']'} />;
    }

    function Bar({triggerUpdate}) {
      if (triggerUpdate) {
        store.update(triggerUpdate);
      }
      return <Text text="Bar" />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <>
          <Foo />
          <Bar />
        </>,
      );
    });
    assertLog(['Foo [0]', 'Bar']);

    // Bar schedules a transition on Foo.
    await act(() => {
      root.render(
        <>
          <Foo />
          <Bar triggerUpdate={1} />
        </>,
      );
    });
    assertConsoleErrorDev([storeUpdateInRenderWarning('Bar')]);
    assertLog(['Foo [0]', 'Bar', 'Foo [1]']);

    // Bar has already warned.
    await act(() => {
      root.render(
        <>
          <Foo />
          <Bar triggerUpdate={2} />
        </>,
      );
    });
    assertLog(['Foo [1]', 'Bar', 'Foo [2]']);
  });

  // @gate enableStore
  it('does not discard an update during a render that suspends', async () => {
    const counter = createStore(0);
    const signal = createStore(true);
    const never = new Promise(() => {});

    function Bar({signal: newSignal}) {
      const count = use(counter);
      // Count the times the signal changes.
      if (use(signal) !== newSignal) {
        counter.update(count + 1);
        signal.update(newSignal);
        if (count === 0) {
          Scheduler.log('Suspend!');
          use(never);
        }
      }
      return <Text text={count} />;
    }

    function App({signal: newSignal}) {
      return (
        <Suspense fallback="Loading">
          <Bar signal={newSignal} />
        </Suspense>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App signal={true} />));
    assertLog([0]);

    await act(() => {
      startTransition(() => {
        root.render(<App signal={false} />);
      });
    });
    assertConsoleErrorDev([storeUpdateInRenderWarning('Bar', 'App')]);
    // The writes invalidate the suspended attempt and unblock the restart.
    assertLog(['Suspend!', 1]);
    expect(root).toMatchRenderedOutput('1');
  });

  // @gate enableStore
  it('does not discard an update during a render that is thrown away', async () => {
    const store = createStore(0);

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    function Updater({shouldUpdate}) {
      if (shouldUpdate) {
        store.update(1);
      }
      return <Text text="Updater" />;
    }

    let setShouldUpdate, setShow;
    function App() {
      const [shouldUpdate, _setShouldUpdate] = useState(false);
      const [show, _setShow] = useState(true);
      setShouldUpdate = _setShouldUpdate;
      setShow = _setShow;
      return (
        <>
          <Reader />
          {show ? <Updater shouldUpdate={shouldUpdate} /> : null}
          <Text text="End" />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Reader: 0', 'Updater', 'End']);

    await act(async () => {
      startTransition(() => setShouldUpdate(true));
      await waitFor(['Reader: 0', 'Updater']);
      assertConsoleErrorDev([storeUpdateInRenderWarning('Updater', 'App')]);
      // An urgent update removes the Updater, and throws away the render
      // that updated the store.
      ReactNoop.flushSync(() => setShow(false));
      assertLog(['Reader: 0', 'End']);
    });
    // The update is still rendered, after the render that dispatched it,
    // like an update to another component's state.
    assertLog(['Reader: 1', 'End']);
    expect(root).toMatchRenderedOutput('Reader: 1End');
  });
});

describe('reducer errors', () => {
  // @gate enableStore
  it('rejects a write before scheduling its readers', async () => {
    const store = createStore(0, throwingReducer);

    function App() {
      return <Text text={'Value: ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <ErrorBoundary key="1">
          <App />
        </ErrorBoundary>,
      );
    });
    assertLog(['Value: 0']);

    expect(() => store.update('throw')).toThrow('Oops');
    expect(root).toMatchRenderedOutput('Value: 0');
    await act(() => store.update(2));
    assertLog(['Value: 2']);
    expectNoPendingUpdates(store);
  });

  // @gate enableStore
  it('throws a reducer error from store.update when nothing reads the store', async () => {
    const store = createStore(0, throwingReducer);

    store.update(1);
    // There's no render to throw the error in, so it throws here, and the
    // update isn't applied.
    expect(() => store.update('throw')).toThrow('Oops');
    store.update(2);
    expectNoPendingUpdates(store);

    function App() {
      return <Text text={'Value: ' + use(store)} />;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Value: 2']);
  });

  // @gate enableStore
  it('rejects a write while its only reader is hidden', async () => {
    const store = createStore(0, throwingReducer);

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    let setMode;
    function App() {
      const [mode, _setMode] = useState('hidden');
      setMode = _setMode;
      return (
        <ErrorBoundary>
          <Activity mode={mode}>
            <Reader />
          </Activity>
        </ErrorBoundary>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Reader: 0']);

    expect(() => store.update('throw')).toThrow('Oops');
    await act(() => setMode('visible'));
    assertLog(['Reader: 0']);
    expect(root).toMatchRenderedOutput('Reader: 0');

    await act(() => store.update(1));
    assertLog(['Reader: 1']);
  });

  // @gate enableStore
  it('preserves an accepted transition when a later write fails during a yield', async () => {
    const store = createStore(0, throwingReducer);

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    let setShow;
    function App() {
      const [show, _setShow] = useState(true);
      setShow = _setShow;
      return (
        <>
          <ErrorBoundary>
            {show ? <Reader /> : <Text text="None" />}
          </ErrorBoundary>
          <Text text="Sibling" />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Reader: 0', 'Sibling']);

    await act(async () => {
      startTransition(() => store.update(1));
      await waitFor(['Reader: 1']);
      expect(() => store.update('throw')).toThrow('Oops');
      ReactNoop.flushSync(() => setShow(false));
    });
    assertLog(['None', 'Sibling']);
    await act(() => setShow(true));
    assertLog(['Reader: 1', 'Sibling']);
  });

  // @gate enableStore
  it('rejects a write before a reader suspends on mount', async () => {
    const store = createStore(0, throwingReducer);
    const never = new Promise(() => {});

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }
    function Suspender() {
      Scheduler.log('Suspend');
      use(never);
      return null;
    }

    let setShow;
    function App() {
      const [show, _setShow] = useState(false);
      setShow = _setShow;
      return (
        <>
          <Activity mode="hidden">
            <Reader />
          </Activity>
          {show ? (
            <Suspense fallback={<Text text="Loading" />}>
              <ErrorBoundary>
                <Reader />
              </ErrorBoundary>
              <Suspender />
            </Suspense>
          ) : null}
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Reader: 0']);

    expect(() => store.update('throw')).toThrow('Oops');
    await act(() => setShow(true));
    const log = Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('Loading');
    expect(log).toContain('Reader: 0');
    expect(log).not.toContain('reportError: Oops');
  });

  // @gate enableStore
  it('rejects a write before reaching a rethrowing boundary', async () => {
    const store = createStore(0, throwingReducer);
    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }
    const root = createRootLoggingErrors();
    await act(() => {
      root.render(
        <ErrorBoundary name="Outer">
          <ErrorBoundary rethrow={true}>
            <Reader />
          </ErrorBoundary>
        </ErrorBoundary>,
      );
    });
    assertLog(['Reader: 0']);

    expect(() => store.update('throw')).toThrow('Oops');
    assertLog([]);
    expect(root).toMatchRenderedOutput('Reader: 0');
  });

  // @gate enableStore
  it('rejects a write before reaching a store-reading boundary', async () => {
    const store = createStore(0, throwingReducer);
    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }
    const root = createRootLoggingErrors();
    await act(() => {
      root.render(
        <ErrorBoundary name="Outer">
          <ErrorBoundary fallback={<Reader />}>
            <Reader />
          </ErrorBoundary>
        </ErrorBoundary>,
      );
    });
    assertLog(['Reader: 0']);

    expect(() => store.update('throw')).toThrow('Oops');
    assertLog([]);
    expect(root).toMatchRenderedOutput('Reader: 0');
  });

  // @gate enableStore
  it('rejects a write inside a transition before the first reader mounts', async () => {
    const store = createStore(0, throwingReducer);

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    let setShow;
    function App() {
      const [show, _setShow] = useState(false);
      setShow = _setShow;
      return show ? (
        <ErrorBoundary>
          <Reader />
        </ErrorBoundary>
      ) : (
        <Text text="Nothing" />
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Nothing']);

    await act(() =>
      startTransition(() => {
        expect(() => store.update('throw')).toThrow('Oops');
        setShow(true);
      }),
    );
    assertLog(['Reader: 0']);
  });

  // @gate enableStore
  it('startTransition reports an uncaught dispatch error', async () => {
    const store = createStore(0, throwingReducer);

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Text text="Nothing" />));
    assertLog(['Nothing']);

    await act(() => {
      startTransition(() => {
        store.update('throw');
      });
    });
    assertLog(['reportError: Oops']);

    await act(() => root.render(<Reader />));
    assertLog(['Reader: 0']);
  });

  // @gate enableStore
  it('runs the reducer without a dispatcher', async () => {
    const Context = React.createContext('default');
    const store = createStore(0, (state, action) => {
      if (action === 'read context') {
        return React.useContext(Context);
      }
      return action;
    });

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    // A store is shared by components under different providers, so its
    // reducer runs outside of any component, like the eager state of
    // useReducer. Calling a Hook in it logs an invalid Hook call and throws.
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    try {
      // startTransition reports the exception that escapes its callback.
      await act(() => {
        startTransition(() => {
          store.update('read context');
        });
      });
      assertLog([
        "reportError: Cannot read properties of null (reading 'useContext')",
      ]);
      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(
          <Context value="provided">
            <ErrorBoundary>
              <Reader />
            </ErrorBoundary>
          </Context>,
        );
      });
      assertLog(['Reader: 0']);

      expect(() => store.update('read context')).toThrow(TypeError);
      await act(() => store.update(1));
      assertLog(['Reader: 1']);
    } finally {
      consoleError.mockRestore();
    }
  });

  // @gate enableStore
  it('evaluates a rejected action once', async () => {
    const store = createStore(0, (state, action) => {
      Scheduler.log('Reduce: ' + action);
      return throwingReducer(state, action);
    });

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <ErrorBoundary>
          <Reader />
        </ErrorBoundary>,
      );
    });
    assertLog(['Reader: 0']);

    expect(() => store.update('throw')).toThrow('Oops');
    assertLog(['Reduce: throw']);
  });

  describe('reducer errors and the order updates apply in', () => {
    // A reducer that only accepts 'next' after 'ready'.
    function reducer(state, action) {
      if (action === 'ready') {
        return 'ready';
      }
      if (action === 'next') {
        if (state !== 'ready') {
          throw new Error('Not ready');
        }
        return 'next';
      }
      return action;
    }

    // @gate enableStore
    it('a write inside flushSync can depend on an earlier transition', async () => {
      const store = createStore('initial', reducer);
      function Reader() {
        return <Text text={'Value: ' + use(store)} />;
      }

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(
          <ErrorBoundary>
            <Reader />
          </ErrorBoundary>,
        );
      });
      assertLog(['Value: initial']);

      await act(async () => {
        startTransition(() => store.update('ready'));
        // 'next' is reduced against the pending 'ready' value.
        ReactNoop.flushSync(() => store.update('next'));
        assertLog(['Value: next']);
        expect(root).toMatchRenderedOutput('Value: next');
      });
      assertLog([]);
      expect(root).toMatchRenderedOutput('Value: next');
    });

    // @gate enableStore
    it('keeps dependent writes together while the root suspends', async () => {
      const store = createStore('initial', reducer);
      function Reader() {
        return <Text text={'Value: ' + use(store)} />;
      }
      let resolve;
      const data = new Promise(r => {
        resolve = r;
      });
      function Page() {
        return <Text text={'Page: ' + use(data)} />;
      }

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(
          <ErrorBoundary key="1">
            <Reader />
          </ErrorBoundary>,
        );
      });
      assertLog(['Value: initial']);

      await act(async () => {
        // The transition also renders a page that suspends with no Suspense
        // boundary, so it waits on the data. Nothing from it is on screen.
        startTransition(() => {
          store.update('ready');
          root.render(
            <>
              <ErrorBoundary key="1">
                <Reader />
              </ErrorBoundary>
              <Page />
            </>,
          );
        });
        store.update('next');
      });
      // The dependent write is valid, but the page still suspends.
      assertLog(['Value: next']);
      expect(root).toMatchRenderedOutput('Value: initial');

      // When the data resolves, the transition commits with 'next' applied
      // after 'ready'.
      await act(() => resolve('loaded'));
      assertLog(['Value: next', 'Page: loaded']);
      expect(root).toMatchRenderedOutput('Value: nextPage: loaded');

      // A subsequent owner starts with the fully reduced value.
      await act(() => root.render(null));
      const otherRoot = ReactNoop.createRoot();
      await act(() => otherRoot.render(<Reader />));
      assertLog(['Value: next']);
    });

    // @gate enableStore
    it('a dependent write in a later event preserves revealed content', async () => {
      const store = createStore('initial', reducer);
      function Reader() {
        return <Text text={'Value: ' + use(store)} />;
      }
      let setPage;
      function Page() {
        const [page, _setPage] = useState('a');
        setPage = _setPage;
        return <AsyncText text={'Page ' + page} />;
      }

      resolveText('Page a');
      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(
          <>
            <ErrorBoundary>
              <Reader />
            </ErrorBoundary>
            <Suspense fallback={<Text text="Loading page" />}>
              <Page />
            </Suspense>
          </>,
        );
      });
      assertLog(['Value: initial', 'Page a']);

      // The page that's on screen suspends again in the transition, so the
      // transition waits on the data.
      await act(() => {
        startTransition(() => {
          store.update('ready');
          setPage('b');
        });
      });
      assertLog(['Value: ready', 'Suspend! [Page b]', 'Loading page']);
      expect(root).toMatchRenderedOutput('Value: initialPage a');

      // Both writes wait for the page, even across events.
      await act(() => store.update('next'));
      assertLog(['Value: next', 'Suspend! [Page b]', 'Loading page']);
      expect(root).toMatchRenderedOutput('Value: initialPage a');

      await act(() => resolveText('Page b'));
      assertLog(['Value: next', 'Page b']);
      expect(root).toMatchRenderedOutput('Value: nextPage b');
    });
  });
});

describe('root ownership', () => {
  // @gate enableStore
  it('rejects sharing a store until the last reader releases it', async () => {
    const store = createStore(0);
    const first = ReactNoop.createRoot();
    const second = ReactNoop.createRoot();
    function Reader() {
      return use(store);
    }
    await act(() =>
      first.render(
        <>
          <Reader />
          <Reader />
        </>,
      ),
    );
    await act(() => first.render(<Reader />));
    await act(() => second.render(<Reader />));
    assertLog([
      'reportError: A store can only be read by one React root at a time',
    ]);
    await act(() => store.update(1));
    expect(first).toMatchRenderedOutput('1');
    await act(() => first.render(null));
    await act(() => second.render(<Reader />));
    expect(second).toMatchRenderedOutput('1');
    await act(() => store.update(2));
    expect(second).toMatchRenderedOutput('2');
  });

  // @gate enableStore
  it('claims ownership on a suspended first read and releases it on abandonment', async () => {
    const store = createStore(0);
    const first = ReactNoop.createRoot();
    const second = ReactNoop.createRoot();
    const never = new Promise(() => {});
    function Reader({suspend}) {
      const value = use(store);
      if (suspend) use(never);
      return value;
    }
    await act(() =>
      startTransition(() => first.render(<Reader suspend={true} />)),
    );
    await act(() => second.render(<Reader />));
    assertLog([
      'reportError: A store can only be read by one React root at a time',
    ]);
    await act(() => first.render('replacement'));
    await act(() => second.render(<Reader />));
    expect(second).toMatchRenderedOutput('0');
  });

  // @gate enableStore && enableSuspenseyImages
  it('an unrelated update in the same lane before the commit does not keep the store pending', async () => {
    const store = createStore(1);

    function Reader() {
      const value = use(store);
      Scheduler.log('Reader: ' + value);
      return 'Reader: ' + value;
    }

    let setOther;
    function Other() {
      const [value, _setOther] = useState(0);
      setOther = _setOther;
      return <Text text={'Other: ' + value} />;
    }

    const root = ReactNoop.createRoot();
    const otherRoot = ReactNoop.createRoot();
    await act(() => {
      root.render(<Reader />);
      otherRoot.render(<Other />);
    });
    assertLog(['Reader: 1', 'Other: 0']);

    // The commit of the render that updates the store waits on a suspensey
    // resource.
    await act(() => {
      startTransition(() => {
        store.update(2);
        root.render(
          <>
            <Reader />
            <suspensey-thing src="A" />
          </>,
        );
      });
    });
    assertLog(['Reader: 2']);
    expect(root).toMatchRenderedOutput('Reader: 1');

    // Cycle through the other transition lanes without scheduling a commit.
    const unread = createStore(0);
    for (let i = 1; i < 10; i++) {
      await act(() => unread.update(i));
    }

    await act(() => {
      // Another root is updated in the same lane before the commit.
      startTransition(() => setOther(1));
      ReactNoop.resolveSuspenseyThing('A');
      expect(root).toMatchRenderedOutput(
        <>
          Reader: 2<suspensey-thing src="A" />
        </>,
      );
      // The owner committed every update to the store.
      expectNoPendingUpdates(store);
      // The store has nothing pending, so an update to the same value
      // bails out without rendering the reader.
      store.update(2);
    });
    assertLog(['Other: 1']);
  });
});

describe('lifetime', () => {
  // @gate enableStore
  it('collects merged unread store maps while a transition is still suspended', async () => {
    const root = ReactNoop.createRoot();
    const shared = createStore(0);
    const never = new Promise(() => {});
    function Block() {
      use(never);
    }
    await act(() => root.render('ready'));
    await act(() =>
      startTransition(() => {
        shared.update(1);
        root.render(<Block />);
      }),
    );

    // Weak keys alone aren't enough. Earlier implementations kept every
    // merged map, even after all the stores in it had been collected.
    const refs = [];
    const seen = new WeakSet();
    const set = WeakMap.prototype.set;
    for (let i = 0; i < 100; i++) {
      await act(() => {
        const fresh = createStore(0);
        const spy = jest
          .spyOn(WeakMap.prototype, 'set')
          .mockImplementation(function (key, value) {
            if (key === fresh && !seen.has(this)) {
              seen.add(this);
              refs.push(new WeakRef(this));
            }
            return set.call(this, key, value);
          });
        try {
          fresh.update(1);
          shared.update(i + 2);
        } finally {
          spy.mockRestore();
        }
      });
    }
    const gc = getGC();
    for (let i = 0; i < 5; i++) {
      await new Promise(require('timers').setImmediate);
      gc();
    }
    // Allow shared maps. A history of merges would retain almost 100.
    expect(refs.filter(ref => ref.deref() !== undefined).length).toBeLessThan(
      10,
    );
    expect(root).toMatchRenderedOutput('ready');
  });

  // @gate enableStore
  it('state survives remounting, unlike component state', async () => {
    const store = createStore(0);

    function Counter() {
      return <Text text={'Count: ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Counter key="a" />));
    assertLog(['Count: 0']);

    await act(() => store.update(1));
    assertLog(['Count: 1']);

    await act(() => root.render(<Counter key="b" />));
    assertLog(['Count: 1']);
  });

  // @gate enableStore
  it('stops updating unmounted readers and releases the root', async () => {
    const store = createStore(0);

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Reader />));
    assertLog(['Reader: 0']);
    expectStoreOwned(store, true);

    await act(() => root.render(null));
    // The commit that unmounts the last reader releases the root, even if
    // the store is never updated again.
    expectStoreOwned(store, false);
    await act(() => store.update(1));
    assertLog([]);
    expectStoreOwned(store, false);
  });

  // @gate enableStore
  it('subscribes to an added store and unsubscribes from a dropped one, keeping the rest', async () => {
    const shared = createStore('S');
    const storeA = createStore('A');
    const storeB = createStore('B');

    function Reader({store}) {
      return <Text text={use(shared) + use(store)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Reader store={storeA} />));
    assertLog(['SA']);

    await act(() => root.render(<Reader store={storeB} />));
    assertLog(['SB']);

    // Updates to the old store are ignored.
    await act(() => storeA.update('A2'));
    assertLog([]);
    expectStoreOwned(storeA, false);

    await act(() => shared.update('S2'));
    assertLog(['S2B']);
    await act(() => storeB.update('B2'));
    assertLog(['S2B2']);

    await act(() => root.render(null));
    await act(() => shared.update('S3'));
    assertLog([]);
    expectStoreOwned(shared, false);
    expectStoreOwned(storeB, false);
  });

  // @gate enableStore
  it('releases the stores that are no longer read, among many', async () => {
    const stores = [];
    for (let i = 0; i < 20; i++) {
      stores.push(createStore(i));
    }

    function Item({store}) {
      return <Text text={use(store)} />;
    }

    function List({count}) {
      return stores
        .slice(0, count)
        .map((store, i) => <Item key={i} store={store} />);
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<List count={20} />));
    assertLog(Array.from({length: 20}, (_, i) => i));

    await act(() => root.render(<List count={10} />));
    assertLog(Array.from({length: 10}, (_, i) => i));
    // The commit releases the stores of the unmounted readers.
    for (let i = 0; i < 20; i++) {
      expectStoreOwned(stores[i], i < 10);
    }

    await act(() => stores[0].update(100));
    assertLog([100]);

    // Updates to stores that aren't read anymore are applied to the value
    // a new reader starts from.
    await act(() => stores[15].update(150));
    assertLog([]);
    await act(() => root.render(<List count={16} />));
    assertLog([100, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 150]);
  });

  // @gate enableStore
  it('releases a pending transition when its only reader unmounts in a root render', async () => {
    const store = createStore(0);

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    function App({show}) {
      return show ? <Reader /> : <Text text="Nothing" />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App show={true} />));
    assertLog(['Reader: 0']);

    await act(() => {
      startTransition(() => {
        store.update(1);
      });
      // Unmount the reader in an update to the root, before the transition
      // renders.
      ReactNoop.flushSync(() => {
        root.render(<App show={false} />);
      });
      assertLog(['Nothing']);
    });

    // Ending the subscription settles the pending value.
    expectNoPendingUpdates(store);
    expectStoreOwned(store, false);

    // A new reader reads the committed value.
    await act(() => root.render(<App show={true} />));
    assertLog(['Reader: 1']);
    expect(root).toMatchRenderedOutput('Reader: 1');
  });

  // @gate enableStore
  it('a write after the last reader unmounts advances the head during unrelated root work', async () => {
    const store = createStore(0);

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    let setShow, setTab;
    function App() {
      const [show, _setShow] = useState(true);
      const [tab, _setTab] = useState('a');
      setShow = _setShow;
      setTab = _setTab;
      return (
        <>
          <Text text={'Tab: ' + tab} />
          {show && <Reader />}
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Tab: a', 'Reader: 0']);

    await act(() => {
      startTransition(() => {
        store.update(1);
        setTab('b');
      });
      ReactNoop.flushSync(() => setShow(false));
      assertLog(['Tab: a']);
      expectStoreOwned(store, false);

      ReactNoop.idleUpdates(() => {
        store.update(2);
      });
      expectNoPendingUpdates(store);
      ReactNoop.flushSync(() => {
        root.render(<App />);
      });
      assertLog(['Tab: a']);
    });
    assertLog(['Tab: b']);

    expectNoPendingUpdates(store);
    expectStoreOwned(store, false);

    await act(() => setShow(true));
    assertLog(['Tab: b', 'Reader: 2']);
  });

  // @gate enableStore
  it('does not retain a store that no component on the root reads anymore', async () => {
    let store = createStore(1);

    function Reader() {
      return <Text text={'Reader: ' + use(store)} />;
    }

    let setShow;
    function App() {
      const [show, _setShow] = useState(true);
      setShow = _setShow;
      return show ? <Reader /> : <Text text="Nothing" />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Reader: 1']);
    const ref = new WeakRef(store);

    await act(() => store.update(2));
    assertLog(['Reader: 2']);

    // The HostRoot bails out in this render. The state it carries forward
    // must not keep the store.
    await act(() => setShow(false));
    assertLog(['Nothing']);
    expectStoreOwned(store, false);
    store = null;
    expect(await isCollected(ref)).toBe(true);
    expect(root).toMatchRenderedOutput('Nothing');
  });

  // @gate enableStore
  it('does not retain a store through the cache of another store', async () => {
    const storeA = createStore('a');
    let storeB = createStore('b');

    function ReaderA() {
      return <Text text={'A: ' + use(storeA)} />;
    }
    function ReaderB() {
      return <Text text={'B: ' + use(storeB)} />;
    }

    let setShowB;
    function App() {
      const [showB, _setShowB] = useState(true);
      setShowB = _setShowB;
      return (
        <>
          <ReaderA />
          {showB ? <ReaderB /> : null}
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A: a', 'B: b']);
    const ref = new WeakRef(storeB);

    // A's last read is from a render that also processed B.
    await act(() => {
      storeA.update('a1');
      storeB.update('b1');
    });
    assertLog(['A: a1', 'B: b1']);

    await act(() => storeB.update('b2'));
    assertLog(['B: b2']);

    // A doesn't render again, so what it remembers about its last read
    // must not keep B.
    await act(() => setShowB(false));
    assertLog(['A: a1']);
    expectStoreOwned(storeB, false);
    storeB = null;
    expect(await isCollected(ref)).toBe(true);
    expectStoreOwned(storeA, true);
    expect(root).toMatchRenderedOutput('A: a1');
  });
  // @gate enableStore
  it('a store updated in a transition after its readers unmounted is garbage collected without another commit', async () => {
    let update;
    async function mount() {
      const root = ReactNoop.createRoot();
      let ref;
      function Owner() {
        const [store] = useState(() => createStore(0));
        ref = ref || new WeakRef(store);
        update = store.update;
        return <Text text={'Value: ' + use(store)} />;
      }
      await act(() => root.render(<Owner />));
      assertLog(['Value: 0']);
      await act(() => root.render(null));
      await act(() => startTransition(() => update(1)));
      update = null;
      return ref;
    }
    const ref = await mount();
    expect(await isCollected(ref)).toBe(true);
  });
});

// Store updates follow the same rules as useState updates. Each test runs
// one scenario twice, once with the value in useState, passed down through
// context, and once with the value in a store, and asserts the same logs.
describe('same as useState in a transition', () => {
  function createStateSource(initialValue) {
    const Context = React.createContext(null);
    let setValue;
    function Root({children}) {
      const [value, _setValue] = useState(initialValue);
      setValue = _setValue;
      return <Context value={value}>{children}</Context>;
    }
    return {
      Root,
      read: () => use(Context),
      update: action => startTransition(() => setValue(action)),
    };
  }

  function createStoreSource(initialValue) {
    const store = createStore(initialValue);
    return {
      Root: ({children}) => children,
      read: () => use(store),
      update: action => store.update(action),
    };
  }

  async function runWithStateAndStore(scenario) {
    await scenario(createStateSource);
    await scenario(createStoreSource);
  }

  // @gate enableStore
  it('batches implicit and explicit transitions in dispatch order', async () => {
    await runWithStateAndStore(async createSource => {
      const source = createSource(0);
      function Reader({name}) {
        return <Text text={name + ': ' + source.read()} />;
      }

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(
          <source.Root>
            <Reader name="A" />
            <Reader name="B" />
          </source.Root>,
        );
      });
      assertLog(['A: 0', 'B: 0']);

      // Updates in the same event render once.
      await act(() => {
        source.update(1);
        source.update(2);
      });
      assertLog(['A: 2', 'B: 2']);

      await act(() => {
        source.update(3);
        startTransition(() => source.update(30));
        source.update(4);
        startTransition(() => source.update(31));
      });
      assertLog(['A: 31', 'B: 31']);
    });
  });

  // @gate enableStore
  it('a later replacement waits for the Action', async () => {
    await runWithStateAndStore(async createSource => {
      const source = createSource(2);
      function Reader() {
        return <Text text={source.read()} />;
      }

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(
          <source.Root>
            <Reader />
          </source.Root>,
        );
      });
      assertLog([2]);

      let resolve;
      await act(() => {
        startTransition(async () => {
          source.update(3);
          await new Promise(r => (resolve = r));
        });
      });
      assertLog([]);

      await act(() => source.update(4));
      assertLog([]);
      expect(root).toMatchRenderedOutput('2');

      await act(() => resolve());
      assertLog([4]);
      expect(root).toMatchRenderedOutput('4');
    });
  });

  // @gate enableStore
  it('a reader that mounts while a transition is rendering joins it', async () => {
    await runWithStateAndStore(async createSource => {
      const source = createSource(0);
      function Reader({name}) {
        return <Text text={name + ': ' + source.read()} />;
      }

      let setShow;
      function App() {
        const [show, _setShow] = useState(false);
        setShow = _setShow;
        return (
          <>
            <Reader name="A" />
            <Text text="Sibling" />
            {show ? <Reader name="B" /> : null}
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(
          <source.Root>
            <App />
          </source.Root>,
        );
      });
      assertLog(['A: 0', 'Sibling']);

      await act(async () => {
        startTransition(() => source.update(1));
        await waitFor(['A: 1']);
        // Mount B in an urgent update, in the middle of the transition. It
        // shows the committed value, like A.
        ReactNoop.flushSync(() => setShow(true));
        assertLog(['A: 0', 'Sibling', 'B: 0']);
      });
      // Then the transition renders again, and includes B.
      assertLog(['A: 1', 'B: 1']);
      expect(root).toMatchRenderedOutput('A: 1SiblingB: 1');
    });
  });

  // @gate enableStore
  it('a write inside flushSync supersedes a yielded transition for all readers', async () => {
    const store = createStore('');
    function Reader() {
      return <Text text={'Read ' + use(store)} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Reader />
          <Reader />
        </>,
      ),
    );
    assertLog(['Read ', 'Read ']);
    await act(async () => {
      startTransition(() => store.update('a'));
      await waitFor(['Read a']);
      ReactNoop.flushSync(() => store.update('b'));
      assertLog(['Read b', 'Read b']);
      expect(root).toMatchRenderedOutput('Read bRead b');
    });
    assertLog([]);
    expect(root).toMatchRenderedOutput('Read bRead b');
  });
});

async function checkUnmountedRoot(suspend) {
  const store = createStore(0);
  function Reader() {
    use(store);
    if (suspend) use(new Promise(() => {}));
    return null;
  }
  // The development JSX runtime captures a stack when first loaded. Load
  // it before mount so that stack cannot retain a closure over the root.
  const element = <Reader />;
  async function mount() {
    const root = ReactNoop.createRoot();
    await act(() => startTransition(() => root.render(element)));
    const ref = new WeakRef(store._owner);
    await act(() => root.render(null));
    expect(store._owner).toBe(null);
    expect(store._readers).toBe(null);
    expectNoPendingUpdates(store);
    return ref;
  }
  const ref = await mount();
  // Move the renderer’s lastSuspendedFiber diagnostic to another tree.
  function Other() {
    use(new Promise(() => {}));
    return null;
  }
  await act(() =>
    startTransition(() => ReactNoop.createRoot().render(<Other />)),
  );
  expect(await isCollected(ref)).toBe(true);
  store.update(1);
  expectStoreOwned(store, false);
}

// @gate enableStore
it('collects an unmounted root while its store remains reachable', async () =>
  checkUnmountedRoot(false));

// @gate enableStore
it('collects an unmounted root that suspended before subscribing', async () =>
  checkUnmountedRoot(true));

// @gate enableStore
it('retains provisional interest while the suspended root is reachable', async () => {
  const store = createStore(0);
  const root = ReactNoop.createRoot();
  const never = new Promise(() => {});
  function Reader() {
    if (use(store) === 0) use(never);
    return 'ready';
  }
  await act(() => startTransition(() => root.render(<Reader />)));
  getGC()();
  await act(() => store.update(1));
  expect(root).toMatchRenderedOutput('ready');
});
