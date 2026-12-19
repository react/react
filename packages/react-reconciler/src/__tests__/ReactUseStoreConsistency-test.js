/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */
'use strict';

let React, noop, act, store, root, commits, Scheduler, waitFor, assertLog;
beforeEach(() => {
  jest.resetModules();
  if (gate(flags => flags.source)) {
    require('shared/ReactFeatureFlags').enableSuspenseyImages = true;
  }

  React = require('react');
  noop = require('react-noop-renderer');
  Scheduler = require('scheduler');
  ({act, waitFor, assertLog} = require('internal-test-utils'));
  root = noop.createRoot();
  commits = [];
});
function Reader() {
  const v = React.use(store);
  Scheduler.log(v);
  return <span prop={v} />;
}
function Pair() {
  React.use(store);
  React.useLayoutEffect(() => {
    commits.push(
      root
        .getChildren()
        .slice(0, 2)
        .map(c => c.prop),
    );
  });
  return (
    <>
      <Reader />
      <Reader />
    </>
  );
}
// @gate enableStore
it('restarts a yielded transition with matching siblings', async () => {
  await checkYield();
});

async function checkYield() {
  store = React.unstable_createStore(1);
  await act(() => root.render(<Pair />));
  assertLog([1, 1]);
  await act(async () => {
    React.startTransition(() => store.set(2));
    await waitFor([2]);
    React.startTransition(() => store.set(3));
  });
  assertLog([3, 3]);
  expect(commits).toEqual([
    [1, 1],
    [3, 3],
  ]);
}

async function checkInterleavedReplacement(schedule, idle) {
  store = React.unstable_createStore(0);
  let update;
  function App() {
    const value = React.use(store);
    const [count, setCount] = React.useState(0);
    update = action => {
      store.set(action);
      setCount(action);
    };
    Scheduler.log(value);
    React.useLayoutEffect(() => {
      commits.push([value, count]);
    });
    return <Reader />;
  }
  await act(() => root.render(<App />));
  assertLog([0, 0]);
  await act(async () => {
    React.startTransition(() => update(10));
    await waitFor([10]);
    schedule(() => update(1));
  });
  // The second hook update keeps the priority of its caller.
  assertLog(idle ? [1, 1, 1, 1] : [0, 0, 1, 1]);
  expect(commits).toEqual([[0, 0], idle ? [1, 10] : [0, 1], [1, 1]]);
}

// @gate enableStore
it('default state can interrupt a yielded store transition', async () => {
  await checkInterleavedReplacement(fn => fn(), false);
});

// @gate enableStore
it('idle state can follow a yielded store transition', async () => {
  await checkInterleavedReplacement(fn => noop.idleUpdates(fn), true);
});

// @gate enableStore
it('flushSync only publishes urgent state before a store transition', async () => {
  await checkInterleavedReplacement(noop.flushSync, false);
});

// @gate enableStore
it('a store write from an idle event can commit before idle state', async () => {
  store = React.unstable_createStore(0);
  let set;
  function App() {
    const [n, s] = React.useState(0);
    set = s;
    const v = React.use(store);
    React.useLayoutEffect(() => {
      commits.push([v, n]);
    });
    return null;
  }
  await act(() => root.render(<App />));
  await act(() => {
    noop.idleUpdates(() => {
      store.set(10);
      set(10);
    });
    noop.flushSync(() => store.set(1));
  });
  expect(commits).toEqual([
    [0, 0],
    [1, 0],
    [1, 10],
  ]);
});

async function checkFirstReaderDuringAction(additionalWrite) {
  store = React.unstable_createStore(0);
  let show;
  function App() {
    const [visible, setVisible] = React.useState(false);
    show = setVisible;
    return visible ? <Pair /> : null;
  }
  if (additionalWrite) await act(() => root.render(<App />));
  let resolve;
  const pending = new Promise(r => {
    resolve = r;
  });
  React.startTransition(async () => {
    store.set(1);
    await pending;
  });
  if (additionalWrite) {
    await act(() => {});
    store.set(2);
    await act(() => noop.flushSync(() => show(true)));
  } else {
    await act(() => noop.flushSync(() => root.render(<Pair />)));
  }
  assertLog([0, 0]);
  await act(() => resolve());
  const latest = additionalWrite ? 2 : 1;
  assertLog([latest, latest]);
  expect(commits).toEqual([
    [0, 0],
    [latest, latest],
  ]);
}

// @gate enableStore
it('an urgent first reader skips a write until its async action settles', async () =>
  checkFirstReaderDuringAction(false));

// @gate enableStore
it('an urgent first reader also skips a later write during the action', async () =>
  checkFirstReaderDuringAction(true));

// @gate enableStore
it('reads the committed value after interruption under a bailed out HostRoot', async () => {
  store = React.unstable_createStore(1);
  let bump;
  function App() {
    const [n, set] = React.useState(0);
    bump = () => set(n + 1);
    return <Pair tick={n} />;
  }
  await act(() => root.render(<App />));
  assertLog([1, 1]);
  await act(async () => {
    React.startTransition(() => store.set(2));
    await waitFor([2]);
    noop.flushSync(bump);
  });
  assertLog([1, 1, 2, 2]);
  expect(commits).toEqual([
    [1, 1],
    [1, 1],
    [2, 2],
  ]);
});

async function checkPriorities(interrupt) {
  store = React.unstable_createStore('');
  await act(() => root.render(<Pair />));
  assertLog(['', '']);
  await act(async () => {
    noop.idleUpdates(() => store.set('I'));
    React.startTransition(() => store.set('T'));
    await waitFor(['T']);
    if (interrupt) {
      noop.flushSync(() => store.set('U'));
      expect(commits).toEqual([['', '']]);
    } else {
      noop.idleUpdates(() => store.set('J'));
    }
  });
  if (interrupt) {
    assertLog(['U', 'U']);
    expect(commits).toEqual([
      ['', ''],
      ['U', 'U'],
    ]);
  } else {
    assertLog(['J', 'J']);
    expect(commits).toEqual([
      ['', ''],
      ['J', 'J'],
    ]);
  }
}

// @gate enableStore
it('a write inside flushSync supersedes earlier writes during a yield', async () => {
  await checkPriorities(true);
});

// @gate enableStore
it('restarts a transition after a host idle replacement', async () => {
  await checkPriorities(false);
});

// @gate enableStore
it('waits for both overlapping actions even when the first write had no reader', async () => {
  store = React.unstable_createStore('');
  let finishA;
  let finishB;
  React.startTransition(async () => {
    store.set('A');
    await new Promise(resolve => {
      finishA = resolve;
    });
  });
  await act(() => root.render(<Pair />));
  assertLog(['', '']);
  await act(() => {
    React.startTransition(async () => {
      store.set('B');
      await new Promise(resolve => {
        finishB = resolve;
      });
    });
  });
  assertLog([]);
  await act(() => finishB());
  assertLog([]);
  await act(() => finishA());
  assertLog(['B', 'B']);
  expect(commits).toEqual([
    ['', ''],
    ['B', 'B'],
  ]);
});

// @gate enableStore
it('an ordinary state render skips a store transition before a paired replacement', async () => {
  store = React.unstable_createStore(0);
  let write;
  const never = new Promise(() => {});
  function App() {
    const storeValue = React.use(store);
    const [state, setState] = React.useState(0);
    write = update => {
      store.set(update);
      setState(update);
    };
    React.useLayoutEffect(() => {
      Scheduler.log(['commit', storeValue, state]);
    });
    if (state === 1) {
      Scheduler.log(['suspend', storeValue, state]);
      React.use(never);
    }
    return state;
  }
  // Let the ordinary update suspend the root itself.
  await act(() => root.render(<App />));
  assertLog([['commit', 0, 0]]);
  await act(() => {
    write(1);
    React.startTransition(() => write(11));
  });
  assertLog([
    ['suspend', 0, 1],
    ['commit', 11, 11],
  ]);
});

// Give the store and the hook identical writes. Use the hook to decide when
// to suspend so we can compare their values in every tree React commits.
function useStoreAndState() {
  const storeValue = React.use(store);
  const [state, setState] = React.useState(0);
  React.useLayoutEffect(() => {
    commits.push({store: storeValue, state});
  });
  function write(update) {
    store.set(update);
    setState(update);
  }
  return [state, write];
}

async function checkThirdTransition() {
  store = React.unstable_createStore(0);
  const never = new Promise(() => {});
  let updateA;
  let updateB;
  function App() {
    const [a, writeA] = useStoreAndState();
    const [b, setB] = React.useState(0);
    updateA = writeA;
    updateB = setB;
    if (a === 1 || b === 1) {
      React.use(never);
    }
    return a;
  }

  await act(() => root.render(<App />));
  await act(() => React.startTransition(() => updateB(1)));
  await act(() => React.startTransition(() => updateA(1)));
  expect(commits).toEqual([{store: 0, state: 0}]);

  await act(() => {
    React.startTransition(() => {
      updateA(11);
      updateB(2);
    });
  });
}

// @gate enableStore
it('matches useState when a third transition replaces two suspended values', async () => {
  await checkThirdTransition();
  expect(commits).toEqual([
    {store: 0, state: 0},
    {store: 11, state: 11},
  ]);
});

async function checkSupersededRetry() {
  store = React.unstable_createStore(0);
  let resolveOne;
  let resolveEleven;
  const one = new Promise(resolve => {
    resolveOne = resolve;
  });
  const eleven = new Promise(resolve => {
    resolveEleven = resolve;
  });
  let write;
  function App() {
    const [state, update] = useStoreAndState();
    write = update;
    if (state === 1) {
      React.use(one);
    } else if (state === 11) {
      React.use(eleven);
    }
    return state;
  }

  await act(() => root.render(<App />));
  await act(() => React.startTransition(() => write(1)));
  await act(() => React.startTransition(() => write(11)));
  expect(commits).toEqual([{store: 0, state: 0}]);

  commits.length = 0;
  await act(() => resolveOne());
  expect(commits).toEqual([]);
  await act(() => resolveEleven());
}

// @gate enableStore
it('an earlier retry waits for the latest paired replacement', async () => {
  await checkSupersededRetry();
  expect(commits).toEqual([{store: 11, state: 11}]);
});

// @gate enableStore
it('an urgent first read skips a transition write from the same event', async () => {
  store = React.unstable_createStore(1);
  await act(() => {
    React.startTransition(() => store.set(2));
    noop.flushSync(() => root.render(<Pair />));
  });
  // Returning from the callback does not commit the transition.
  assertLog([1, 1, 2, 2]);
  expect(commits).toEqual([
    [1, 1],
    [2, 2],
  ]);
});

// @gate enableStore
it('an urgent first read skips a useTransition write from the same event', async () => {
  store = React.unstable_createStore(1);
  let start;
  function Control() {
    [, start] = React.useTransition();
    return null;
  }
  await act(() => root.render(<Control />));
  await act(() => {
    start(() => store.set(2));
    noop.flushSync(() => root.render(<Pair />));
  });
  // Returning from the callback does not commit the transition.
  assertLog([1, 1, 2, 2]);
  expect(commits).toEqual([
    [1, 1],
    [2, 2],
  ]);
});

async function checkNested(afterAwait) {
  store = React.unstable_createStore(1);
  await act(() => root.render(<Pair />));
  assertLog([1, 1]);
  let finish;
  const gate = new Promise(resolve => {
    finish = resolve;
  });
  await act(() => {
    React.startTransition(async () => {
      if (afterAwait) await Promise.resolve();
      React.startTransition(() => store.set(2));
      await gate;
    });
  });
  expect(commits).toEqual([[1, 1]]);
  Scheduler.unstable_clearLog();
  await act(() => finish());
  expect(commits).toEqual([
    [1, 1],
    [2, 2],
  ]);
  Scheduler.unstable_clearLog();
}

// @gate enableStore
it('joins the outer action when a nested scope writes before await', async () =>
  checkNested(false));

// @gate enableStore
it('joins the renderer action group on a first write after await', async () =>
  checkNested(true));

async function checkFailedScope(asyncFailure) {
  store = React.unstable_createStore(1);
  const error = new Error('action failed');
  await expect(
    act(() => {
      React.startTransition(() => {
        store.set(2);
        if (asyncFailure) return Promise.reject(error);
        throw error;
      });
    }),
  ).rejects.toThrow(error);
  await act(() => root.render(<Pair />));
  assertLog([2, 2]);
}

// @gate enableStore
it('releases accepted writes on synchronous throw', async () =>
  checkFailedScope(false));

// @gate enableStore
it('releases accepted writes on action rejection', async () =>
  checkFailedScope(true));

// @gate enableStore
it('preserves a write during mutation after committing the selected value', async () => {
  store = React.unstable_createStore(0);
  class WriteOnUnmount extends React.Component {
    componentWillUnmount() {
      store.set(11);
    }
    render() {
      return null;
    }
  }
  function App() {
    const value = React.use(store);
    return (
      <>
        {value === 0 && <WriteOnUnmount />}
        <Pair />
      </>
    );
  }
  await act(() => root.render(<App />));
  assertLog([0, 0]);
  await act(() => React.startTransition(() => store.set(1)));
  assertLog([1, 1, 11, 11]);
  expect(commits).toEqual([
    [0, 0],
    [1, 1],
    [11, 11],
  ]);
});

// @gate enableStore
it('shares the last replacement across readers in the same event', async () => {
  store = React.unstable_createStore('');
  await act(() => root.render(<Pair />));
  assertLog(['', '']);
  await act(() => {
    React.startTransition(() => store.set('A'));
    noop.flushSync(() => store.set('AB'));
    expect(commits).toEqual([['', '']]);
  });
  assertLog(['AB', 'AB']);
  expect(commits).toEqual([
    ['', ''],
    ['AB', 'AB'],
  ]);
});

async function checkReplacementDuringTransition(source) {
  const tree = noop.createRoot();
  let write;
  let block;
  let resolve;
  const resource = new Promise(r => (resolve = r));
  const values = [];
  function App() {
    const [state, set] = React.useState(0);
    const [blocked, setBlocked] = React.useState(false);
    write =
      source === null ? n => React.startTransition(() => set(n)) : source.set;
    block = setBlocked;
    const value = source === null ? state : React.use(source);
    React.useLayoutEffect(() => {
      values.push([value, blocked]);
    });
    if (blocked) React.use(resource);
    return value;
  }
  await act(() => tree.render(<App />));
  await act(() =>
    React.startTransition(() => {
      write(1);
      block(true);
    }),
  );
  await act(() => noop.flushSync(() => write(2)));
  expect(values).toEqual([[0, false]]);
  values.length = 0;
  await act(() => React.startTransition(() => write(3)));
  const beforeResolve = values.slice();
  values.length = 0;
  await act(() => resolve());
  expect(values).toEqual([[3, true]]);
  return beforeResolve;
}

// @gate enableStore
it('preserves same-store entanglement across a replacement inside flushSync', async () => {
  const implicit = React.unstable_createStore(0);
  expect(await checkReplacementDuringTransition(null)).toEqual([]);
  expect(await checkReplacementDuringTransition(implicit)).toEqual([]);
});

async function checkHiddenPrerender(withStore) {
  const tree = noop.createRoot();
  const never = new Promise(() => {});
  const source = React.unstable_createStore(never);
  let write;
  function HiddenReader({resource}) {
    const selected = withStore ? React.use(source) : resource;
    return <span prop={React.use(selected)} />;
  }
  function App({mode}) {
    const [resource, set] = React.useState(never);
    write = withStore ? source.set : set;
    return (
      <React.Activity mode={mode}>
        <HiddenReader resource={resource} />
      </React.Activity>
    );
  }
  await act(() => tree.render(<App mode="hidden" />));
  expect(tree.getChildren()).toEqual([]);
  await act(() => write(Promise.resolve('ready')));
  const hidden = tree.getChildren().map(child => child.prop);
  await act(() => tree.render(<App mode="visible" />));
  expect(tree).toMatchRenderedOutput(<span prop="ready" />);
  return hidden;
}

// @gate enableStore
it('retries a replacement resource after the first read suspends in a hidden Activity', async () => {
  expect(await checkHiddenPrerender(false)).toEqual(['ready']);
  expect(await checkHiddenPrerender(true)).toEqual(['ready']);
});

// @gate enableStore
it('an implicit transition waits for a suspended write and its companion', async () => {
  store = React.unstable_createStore(0);
  let block, resolve;
  const gate = new Promise(r => (resolve = r));
  function App() {
    const [blocked, setBlocked] = React.useState(false);
    block = setBlocked;
    const value = React.use(store);
    React.useLayoutEffect(() => {
      commits.push([value, blocked]);
    });
    if (blocked) React.use(gate);
    return value;
  }
  await act(() => root.render(<App />));
  await act(() =>
    React.startTransition(() => {
      store.set(1);
      block(true);
    }),
  );
  await act(() => store.set(11));
  expect(commits).toEqual([[0, false]]);
  await act(() => resolve());
  expect(commits).toEqual([
    [0, false],
    [11, true],
  ]);
});

// @gate enableStore
it('one fiber can read the committed value of A and the upcoming value of B', async () => {
  const a = React.unstable_createStore(0);
  const b = React.unstable_createStore(0);
  const never = new Promise(() => {});
  function App() {
    const first = React.use(a);
    const second = React.use(b);
    if (first === 1) React.use(never);
    return first + ':' + second;
  }
  await act(() => root.render(<App />));
  await act(() => React.startTransition(() => a.set(1)));
  await act(() => React.startTransition(() => b.set(1)));
  expect(root).toMatchRenderedOutput('0:1');
});

// T4 connects the suspended queues. Both hooks and stores must include
// T3's companion when the destination shows the latest value.
async function navigateWithOverlappingQueues(useHook, newBoundary) {
  store = useHook ? null : React.unstable_createStore(0);
  let committed;
  let write, setB, setC, setCompanion, navigate, resolve;
  const gate = new Promise(r => (resolve = r));
  const never = new Promise(() => {});
  function Detail({value, companion}) {
    if (companion === 2) React.use(gate);
    return value + ':' + companion;
  }
  function App() {
    const [state, setState] = React.useState(0);
    const [b, updateB] = React.useState(0);
    const [c, updateC] = React.useState(0);
    const [companion, updateCompanion] = React.useState(0);
    const [away, setAway] = React.useState(false);
    write = useHook ? setState : store.set;
    setB = updateB;
    setC = updateC;
    setCompanion = updateCompanion;
    navigate = setAway;
    const value = useHook ? state : React.use(store);
    React.useLayoutEffect(() => {
      committed = value;
    });
    if (b === 1 || c === 1) React.use(never);
    const detail = <Detail value={value} companion={companion} />;
    return (
      <React.Suspense fallback="Outer">
        {away ? (
          <>
            Destination{' '}
            {newBoundary ? (
              <React.Suspense fallback="Loading">{detail}</React.Suspense>
            ) : (
              detail
            )}
          </>
        ) : (
          'Home'
        )}
      </React.Suspense>
    );
  }
  await act(() => root.render(<App />));
  await act(() => React.startTransition(() => setB(1)));
  await act(() =>
    React.startTransition(() => {
      write(1);
      setC(1);
    }),
  );
  await act(() =>
    React.startTransition(() => {
      write(2);
      setCompanion(2);
    }),
  );
  expect(root).toMatchRenderedOutput('Home');
  await act(() =>
    React.startTransition(() => {
      setB(2);
      setC(2);
      navigate(true);
    }),
  );
  if (newBoundary) {
    expect(root).toMatchRenderedOutput('Destination Loading');
    expect(committed).toBe(2);
  } else {
    expect(root).toMatchRenderedOutput('Home');
    expect(committed).toBe(0);
  }
  await act(() => resolve());
  expect(root).toMatchRenderedOutput('Destination 2:2');
  expect(committed).toBe(2);
}

it('connected hook updates wait together at a revealed boundary', async () => {
  await navigateWithOverlappingQueues(true, false);
});

// @gate enableStore
it('connected store writes commit the destination fallback together', async () => {
  await navigateWithOverlappingQueues(false, true);
});

// @gate enableStore
it('connected store writes wait together at a revealed boundary', async () => {
  await navigateWithOverlappingQueues(false, false);
});

// @gate enableStore
it('a layout write starts from the just committed transition', async () => {
  store = React.unstable_createStore(0);
  function ReaderWithEffect() {
    const value = React.use(store);
    React.useLayoutEffect(() => {
      commits.push(value);
      if (value === 10) store.set(value + 1);
    }, [value]);
    return value;
  }
  await act(() => root.render(<ReaderWithEffect />));
  await act(() => React.startTransition(() => store.set(10)));
  expect(commits).toEqual([0, 10, 11]);
});

// @gate enableStore
it('coalesces repeated invalidations until both siblings finish', async () => {
  store = React.unstable_createStore(0);
  await act(() => root.render(<Pair />));
  assertLog([0, 0]);
  await act(async () => {
    for (let i = 1; i <= 12; i++) {
      React.startTransition(() => store.set(i));
      await waitFor([i]);
      // Each attempt yields after the first sibling. A sustained stream
      // can delay visible progress until an attempt gets to finish.
      expect(commits).toEqual([[0, 0]]);
    }
  });
  assertLog([12]);
  expect(commits).toEqual([
    [0, 0],
    [12, 12],
  ]);
});

// @gate enableStore
it('makes progress when a store keeps changing before its first reader mounts', async () => {
  const {waitForPaint} = require('internal-test-utils');
  const visible = React.unstable_createStore(false);
  const payload = React.unstable_createStore(0);

  function App() {
    if (!React.use(visible)) {
      return null;
    }
    // Yield before the row has a chance to read the payload.
    Scheduler.unstable_requestPaint();
    return <Row />;
  }

  function Row() {
    return React.use(payload);
  }

  await act(() => root.render(<App />));
  let outputDuringStream;
  await act(async () => {
    // The first payload and the update that reveals the row share an event.
    payload.set(1);
    visible.set(true);
    for (let i = 2; i <= 12; i++) {
      await waitForPaint([]);
      payload.set(i);
    }
    outputDuringStream = root.getChildrenAsJSX();
  });

  expect(root).toMatchRenderedOutput('12');
  expect(outputDuringStream).not.toBeNull();
});

// @gate enableStore
it('keeps subscribed and unread stores consistent when a queued action writes to both', async () => {
  const summary = React.unstable_createStore(0);
  const detail = React.unstable_createStore(0);
  let dispatch, reveal, finishFirst, finishSecond;
  async function action(previous, next) {
    if (next === 1) {
      await new Promise(resolve => (finishFirst = resolve));
    } else {
      summary.set(next);
      detail.set(next);
      await new Promise(resolve => (finishSecond = resolve));
    }
    return next;
  }
  function App() {
    const [result, update] = React.useActionState(action, 0);
    const [visible, setVisible] = React.useState(false);
    dispatch = update;
    reveal = () => setVisible(true);
    const current = React.use(summary);
    const value = visible ? React.use(detail) : null;
    React.useLayoutEffect(() => {
      if (visible) commits.push([result, current, value]);
    });
    return result + '/' + current + '/' + value;
  }
  await act(() => root.render(<App />));
  await act(() => {
    React.startTransition(() => {
      dispatch(1);
      dispatch(2);
    });
  });
  // The result was queued at dispatch, but React runs the second action
  // later. Its two writes must commit with the result.
  await act(() => finishFirst());
  await act(() => noop.flushSync(reveal));
  expect(root).toMatchRenderedOutput('0/0/0');
  await act(() => finishSecond());
  expect(root).toMatchRenderedOutput('2/2/2');
  expect(commits).toEqual([
    [0, 0, 0],
    [2, 2, 2],
  ]);
});

// @gate enableStore
it('a store written by a queued discrete callback can commit separately from its result', async () => {
  store = React.unstable_createStore(0);
  let finish;
  const first = new Promise(r => (finish = r));
  let resolve;
  const resource = new Promise(r => (resolve = r));
  let dispatch;
  let reveal;
  function action(_, next) {
    if (next === 1) return first;
    store.set(next);
    return next;
  }
  function App() {
    const [result, update] = React.useActionState(action, 0);
    const [visible, setVisible] = React.useState(false);
    dispatch = update;
    reveal = () => setVisible(true);
    if (result === 2) React.use(resource);
    const value = visible ? React.use(store) : null;
    React.useLayoutEffect(() => {
      if (visible) commits.push([result, value]);
    });
    return value;
  }
  await act(() => root.render(<App />));
  await act(() => React.startTransition(() => dispatch(1)));
  await act(() => noop.discreteUpdates(() => dispatch(2)));
  // The result keeps its discrete priority. Its store write is a transition.
  await act(() => finish(0));
  await act(() => React.startTransition(reveal));
  await act(() => resolve());
  expect(root).toMatchRenderedOutput('2');
  expect(commits).toEqual([
    [0, 2],
    [2, 2],
  ]);
});

// @gate enableStore
it('reveals a suspended tree with the hidden hook update included by its companion store', async () => {
  store = React.unstable_createStore(0);
  let block;
  let setRevision;
  let resolve;
  const pending = new Promise(r => (resolve = r));
  function Child() {
    const [blocked, setBlocked] = React.useState(false);
    const [revision, set] = React.useState(0);
    block = setBlocked;
    setRevision = set;
    const value = React.use(store);
    if (revision !== value) Scheduler.log([revision, value]);
    if (blocked) React.use(pending);
    React.useLayoutEffect(() => {
      commits.push([revision, value]);
    });
    return revision + '/' + value;
  }
  await act(() =>
    root.render(
      <React.Suspense fallback="waiting">
        <Child />
      </React.Suspense>,
    ),
  );
  await act(() => block(true));
  expect(root).toMatchRenderedOutput('waiting');
  await act(async () => {
    React.startTransition(() => store.set(1));
    await waitFor([[0, 1]]);
    // The store entangles the two transitions. The second transition's
    // hook update must be included even though the fallback hides Child.
    // Outside startTransition, setRevision could reveal Child on its own.
    React.startTransition(() => {
      setRevision(2);
      store.set(2);
    });
    resolve();
  });
  assertLog([]);
  expect(commits).toEqual([
    [0, 0],
    [2, 2],
  ]);
});

// @gate enableStore
it('subscribes both siblings when they pass a store value to a cached function', async () => {
  store = React.unstable_createStore(0);
  const format = React.cache(value => String(value));
  function Child() {
    return format(React.use(store));
  }
  await act(() =>
    root.render(
      <>
        <Child />/<Child />
      </>,
    ),
  );
  expect(root).toMatchRenderedOutput('0/0');
  await act(() => store.set(1));
  expect(root).toMatchRenderedOutput('1/1');
});

// @gate enableStore
it('reveals the committed revision while a transition from its layout effect waits', async () => {
  const detail = React.unstable_createStore(0);
  let advance, reveal, release;
  const waiting = new Promise(resolve => (release = resolve));
  function App() {
    const [summary, setSummary] = React.useState(0);
    const [visible, setVisible] = React.useState(false);
    advance = n =>
      React.startTransition(() => {
        setSummary(n);
        detail.set(n);
      });
    reveal = () => setVisible(true);
    React.useLayoutEffect(() => {
      if (summary === 1) advance(2);
    }, [summary]);
    if (summary === 2) React.use(waiting);
    return summary + '/' + (visible ? React.use(detail) : 'hidden');
  }
  await act(() => root.render(<App />));
  await act(() => advance(1));
  expect(root).toMatchRenderedOutput('1/hidden');
  await act(() => noop.flushSync(reveal));
  expect(root).toMatchRenderedOutput('1/1');
  await act(() => release());
  expect(root).toMatchRenderedOutput('2/2');
});

// @gate enableStore
it('preserves null and undefined on first read when a transition links two pending writes', async () => {
  const first = React.unstable_createStore(undefined);
  const second = React.unstable_createStore(null);
  let writeFirst, writeSecond, writeBoth, reveal, resolve;
  const pending = new Promise(r => (resolve = r));

  function App() {
    const [show, setShow] = React.useState(false);
    const [a, setA] = React.useState(false);
    const [b, setB] = React.useState(false);
    const [both, setBoth] = React.useState(false);
    reveal = () => setShow(true);
    writeFirst = () => {
      first.set(1);
      setA(true);
    };
    writeSecond = () => {
      second.set(2);
      setB(true);
    };
    writeBoth = () => {
      first.set(3);
      second.set(3);
      setBoth(true);
    };
    if (a || b) React.use(pending);
    const pair = show ? [React.use(first), React.use(second)] : null;
    React.useLayoutEffect(() => {
      if (pair !== null) commits.push([a, b, both, pair]);
    });
    return null;
  }

  await act(() => root.render(<App />));
  await act(() => React.startTransition(writeFirst));
  await act(() => React.startTransition(writeSecond));
  await act(() => React.startTransition(writeBoth));

  // Neither store had a reader when the three transitions wrote to it.
  // An urgent first read must still see the original values.
  await act(() => noop.flushSync(reveal));
  expect(commits).toEqual([[false, false, false, [undefined, null]]]);
  await act(() => resolve());
  expect(commits).toEqual([
    [false, false, false, [undefined, null]],
    [true, true, true, [3, 3]],
  ]);
});

// @gate enableStore
it('reveals both paired writes when an Action restores a hidden store value', async () => {
  store = React.unstable_createStore(0);
  let write, block, finish;
  const pending = new Promise(resolve => (finish = resolve));
  const blocked = new Promise(() => {});

  function Child() {
    const [n, set] = React.useState(0);
    write = next => {
      set(next);
      store.set(next);
    };
    const pair = n + '/' + React.use(store);
    React.useLayoutEffect(() => {
      commits.push(pair);
    });
    return pair;
  }

  function Gate() {
    const [hidden, set] = React.useState(false);
    block = set;
    if (hidden) React.use(blocked);
    return <Child />;
  }

  await act(() =>
    root.render(
      <React.Suspense fallback="waiting">
        <Gate />
      </React.Suspense>,
    ),
  );
  await act(() => noop.flushSync(() => block(true)));
  await act(async () => {
    React.startTransition(() => write(1));
    // Put the second write in a different transition lane.
    await Promise.resolve();
    React.startTransition(() => {
      write(0);
      return pending;
    });
  });
  await act(() => noop.flushSync(() => block(false)));
  // The Action is still pending. Skipping only its lane would show 1/0.
  expect(root).toMatchRenderedOutput('0/0');
  await act(() => finish());
  expect(root).toMatchRenderedOutput('0/0');
  for (let i = 0; i < commits.length; i++) {
    expect(commits[i]).toBe('0/0');
  }
});

// @gate enableStore && !disableClientCache
it('rejects reading a store inside a cached function', async () => {
  const {assertConsoleErrorDev} = require('internal-test-utils');
  store = React.unstable_createStore(1);
  const read = React.cache(() => React.use(store));
  function Child() {
    return read();
  }
  await expect(act(() => root.render(<Child />))).rejects.toThrow(
    "Cannot read properties of null (reading 'use')",
  );
  assertConsoleErrorDev([
    'Invalid hook call. Hooks (including `use`) cannot be called inside ' +
      'a `cache()` function on the client. A cache hit skips the function ' +
      'body, which would cause hooks to run conditionally.\n' +
      '    in Child (at **)',
  ]);
});

// @gate enableStore
it('flushSync commits urgent state before a store write and transition state', async () => {
  store = React.unstable_createStore(0);
  let write;
  function App() {
    const [urgent, setUrgent] = React.useState(0);
    const [slow, setSlow] = React.useState(0);
    write = () => {
      store.set(1);
      setUrgent(1);
      React.startTransition(() => setSlow(1));
    };
    const value = React.use(store);
    React.useLayoutEffect(() => {
      commits.push([urgent, slow, value]);
    });
    return null;
  }
  await act(() => root.render(<App />));
  await act(() => {
    noop.flushSync(write);
    expect(commits).toEqual([
      [0, 0, 0],
      [1, 0, 0],
    ]);
  });
  expect(commits).toEqual([
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 1],
  ]);
});

// @gate enableStore
it('applies the optimistic update to the committed value on the first store read', async () => {
  const count = React.unstable_createStore(0);
  let resolve;
  const ready = new Promise(r => (resolve = r));
  let click;
  function App() {
    const [shown, setShown] = React.useState(false);
    const base = shown ? React.use(count) : 0;
    const [value, addOptimistic] = React.useOptimistic(base);
    click = () => {
      setShown(true);
      React.startTransition(() => {
        addOptimistic(n => n + 1);
      });
      count.set(1);
    };
    if (base === 1 && value === 1) React.use(ready);
    return value;
  }
  await act(() => root.render(<App />));
  await act(() => noop.discreteUpdates(click));
  // The urgent screen applies +1 to 0. If it also reads the transition's
  // store value, this one click would display 2 until the transition finishes.
  expect(root).toMatchRenderedOutput('1');

  await act(async () => resolve());
  expect(root).toMatchRenderedOutput('1');
});

// @gate enableStore
it('reveals this root’s committed pair while a peer still holds an older base', async () => {
  const summary = React.unstable_createStore(0);
  const detail = React.unstable_createStore(0);
  const peer = noop.createRoot();
  let reveal, resolve;
  const data = new Promise(r => (resolve = r));
  function App() {
    const [show, setShow] = React.useState(false);
    reveal = () => setShow(true);
    const a = React.use(summary);
    if (a === 2) React.use(data);
    const b = show ? React.use(detail) : '-';
    React.useLayoutEffect(() => {
      commits.push([a, b]);
    });
    return a + '/' + b;
  }
  function Other() {
    React.use(data);
    return 'ready';
  }
  await act(() => {
    root.render(<App />);
    peer.render('waiting');
  });
  await act(() => {
    summary.set(1);
    detail.set(1);
    React.startTransition(() => peer.render(<Other />));
  });
  expect(root).toMatchRenderedOutput('1/-');
  await act(() => {
    summary.set(2);
    detail.set(2);
  });
  await act(() => noop.flushSync(reveal));
  await act(() => resolve());
  expect(commits).toEqual([
    [0, '-'],
    [1, '-'],
    [1, 1],
    [2, 2],
  ]);
});

// @gate enableStore
it('keeps the base of a store that joins after an earlier commit', async () => {
  await checkLateJoin(false);
});

// @gate enableStore
it('keeps the same base if the shared unread write comes first', async () => {
  await checkLateJoin(true);
});

async function checkLateJoin(sharedFirst) {
  const summary = React.unstable_createStore(0);
  const shared = React.unstable_createStore(0);
  const detail = React.unstable_createStore(1);
  const peer = noop.createRoot();
  let reveal, resolve;
  const pending = new Promise(r => (resolve = r));
  function App() {
    const [show, setShow] = React.useState(false);
    reveal = () => setShow(true);
    const a = React.use(summary);
    const b = show ? React.use(detail) : '-';
    if (a === 2) React.use(pending);
    React.useLayoutEffect(() => {
      commits.push([a, b]);
    });
    return a + '/' + b;
  }
  function Other() {
    React.use(pending);
    return 'ready';
  }
  await act(() => {
    root.render(<App />);
    peer.render('waiting');
  });
  await act(() => {
    summary.set(1);
    shared.set(1);
    React.startTransition(() => peer.render(<Other />));
  });
  // The peer still holds the lane, but never reads any of these stores.
  expect(root).toMatchRenderedOutput('1/-');
  await act(() => {
    summary.set(2);
    if (sharedFirst) shared.set(2);
    detail.set(2);
    if (!sharedFirst) shared.set(2);
  });
  // Detail was first written after revision 1 committed. Unlike shared,
  // it still has a valid base for the urgent reveal.
  await act(() => noop.flushSync(reveal));
  expect(root).toMatchRenderedOutput('1/1');
  await act(() => resolve());
  expect(commits).toEqual([
    [0, '-'],
    [1, '-'],
    [1, 1],
    [2, 2],
  ]);
}

// @gate enableStore
it('a pending store write can unblock a first read that suspended at the shell', async () => {
  const initial = new Promise(() => {});
  store = React.unstable_createStore(initial);
  let finish;
  const action = new Promise(resolve => {
    finish = resolve;
  });
  function Page() {
    return React.use(React.use(store));
  }
  await act(() => root.render('previous page'));
  await act(() => {
    React.startTransition(() => {
      store.set(Promise.resolve('new page'));
      return action;
    });
  });
  await act(() => root.render(<Page />));
  expect(root).toMatchRenderedOutput('previous page');

  // The initial resource never settles. Only the pending write can retry
  // the page, which has yet to commit and register its subscription.
  await act(() => finish());
  expect(root).toMatchRenderedOutput('new page');
});

// @gate enableStore
it('pairs the updates on either side of an await when revealing a fallback', async () => {
  await checkDeferredCompanion('state');
});

// @gate enableStore
it('pairs a deferred class update with its late store write', async () => {
  await checkDeferredCompanion('class');
});

// @gate enableStore
it('reverts a deferred optimistic update with its authoritative store write', async () => {
  await checkDeferredCompanion('optimistic');
});

async function checkDeferredCompanion(source) {
  const detail = React.unstable_createStore(0);
  let resolve;
  const pending = new Promise(r => (resolve = r));
  let setRevision;
  let setPage;
  function Read({revision, page}) {
    const value = React.use(detail);
    if (page === 1) React.use(pending);
    React.useLayoutEffect(() => {
      commits.push([revision, value]);
    });
    return revision + '/' + value;
  }
  function Hooks() {
    const [revision, update] = React.useState(0);
    const [optimistic, addOptimistic] = React.useOptimistic(0);
    const [page, navigate] = React.useState(0);
    setPage = navigate;
    if (source === 'optimistic') {
      setRevision = addOptimistic;
      return <Read revision={optimistic} page={page} />;
    }
    setRevision = update;
    return <Read revision={revision} page={page} />;
  }
  class Class extends React.Component {
    state = {revision: 0, page: 0};
    render() {
      setRevision = revision => this.setState({revision});
      setPage = page => this.setState({page});
      return <Read revision={this.state.revision} page={this.state.page} />;
    }
  }
  await act(() =>
    root.render(
      <React.Suspense fallback="Loading">
        {source === 'class' ? <Class /> : <Hooks />}
      </React.Suspense>,
    ),
  );

  await act(() =>
    React.startTransition(async () => {
      setRevision(1);
      await pending;
      detail.set(1);
    }),
  );
  const optimistic = source === 'optimistic';
  expect(root).toMatchRenderedOutput(optimistic ? '1/0' : '0/0');
  await act(() => setPage(1));
  expect(root).toMatchRenderedOutput('Loading');

  // The primary tree deferred the update or revert before the store write.
  // Revealing it on an ordinary lane also processes that deferred work.
  commits.length = 0;
  Scheduler.unstable_advanceTime(500);
  await act(async () => {
    resolve();
    await pending;
    await Promise.resolve();
    setPage(2);
  });
  expect(root).toMatchRenderedOutput(optimistic ? '0/1' : '1/1');
  commits.forEach(([revision, value]) => {
    expect(value).toBe(optimistic ? 1 - revision : revision);
  });
}

async function revealDeferredCounter({
  sync = false,
  write = true,
  read = false,
  sibling = 'update',
}) {
  const detail = React.unstable_createStore(0);
  const renders = [];
  let setCount, setSibling, finish, release;
  const pending = new Promise(resolve => (finish = resolve));
  const blocked = new Promise(resolve => (release = resolve));

  function Counter({showDetail}) {
    const [count, set] = React.useState(0);
    setCount = set;
    const text = showDetail ? count + '/' + React.use(detail) : String(count);
    renders.push(text);
    React.useLayoutEffect(() => {
      commits.push(root.getChildrenAsJSX());
    });
    return text;
  }
  function Sibling() {
    const [updated, set] = React.useState(false);
    setSibling = set;
    if (updated && sibling === 'block') React.use(blocked);
    return null;
  }
  function render(mode, showDetail) {
    root.render(
      <>
        <Sibling />
        <React.Activity mode={mode}>
          <Counter showDetail={showDetail} />
        </React.Activity>
      </>,
    );
  }

  await act(() => render('visible', false));
  await act(() =>
    React.startTransition(async () => {
      setCount(1);
      await pending;
      React.startTransition(() => {
        if (sibling !== 'none') setSibling(true);
        if (write) detail.set(1);
      });
    }),
  );
  expect(root).toMatchRenderedOutput('0');
  await act(() => render('hidden', false));
  expect(root.getChildrenAsJSX()).toBe('');
  expect(renders).toEqual(['0']);
  expect(commits).toEqual(['0']);
  renders.length = 0;
  commits.length = 0;

  await act(async () => {
    finish();
    await pending;
    // Let the Action settle. A sync reveal still runs before the store
    // event closes. Only the reveal is synchronous, not the write.
    await Promise.resolve();
    if (sync) noop.flushSync(() => render('visible', read));
    else render('visible', read);
  });
  return {renders, release};
}

// TODO: Can we reveal the count in one commit when nobody reads the store?
// Today the Activity commits 0, then 1. We skip the Action's lane because
// the first store read could happen during the reveal, before there are
// any subscribers. Applying the state update alone could then show 1/0.
// @gate enableStore
// eslint-disable-next-line jest/no-disabled-tests
it.skip('reveals deferred state immediately when nobody reads the store', async () => {
  const {renders} = await revealDeferredCounter({});
  expect(renders).toEqual(['1']);
  expect(commits).toEqual(['1']);
  expect(root).toMatchRenderedOutput('1');
});

[false, true].forEach(sync => {
  const reveal = sync ? 'a sync reveal' : 'an ordinary reveal';

  // @gate enableStore
  it(
    'includes deferred state on ' + reveal + ' without store writes',
    async () => {
      const {renders} = await revealDeferredCounter({sync, write: false});
      expect(renders).toEqual(['1']);
      expect(commits).toEqual(['1']);
      expect(root).toMatchRenderedOutput('1');
    },
  );
});

async function checkFirstReadOnReveal(sync) {
  const {renders, release} = await revealDeferredCounter({
    sync,
    read: true,
    sibling: 'block',
  });
  expect(root).toMatchRenderedOutput('0/0');
  expect(commits).toEqual(['0/0']);
  await act(() => release('ready'));
  expect(root).toMatchRenderedOutput('1/1');
  expect(commits).toEqual(['0/0', '1/1']);
  renders.forEach(text => {
    expect(['0/0', '1/1']).toContain(text);
  });
}

// @gate enableStore
it('pairs deferred state with a first store read on an ordinary reveal', async () => {
  await checkFirstReadOnReveal(false);
});

// TODO: A sync Activity reveal can run before the Action's store write
// is assigned to the root. The counter commits 1/0 while its sibling is
// suspended. It should stay at 0/0 until both updates can commit together.
// @gate enableStore
// eslint-disable-next-line jest/no-disabled-tests
it.skip('pairs deferred state with a first store read on a sync reveal', async () => {
  await checkFirstReadOnReveal(true);
});

// TODO: Even without a sibling update, the first read on reveal must
// agree with the deferred state. Today it renders 1/0 before 1/1.
// @gate enableStore
// eslint-disable-next-line jest/no-disabled-tests
it.skip('pairs a first read with deferred state even if only the hidden tree had work', async () => {
  const {renders} = await revealDeferredCounter({
    sync: true,
    read: true,
    sibling: 'none',
  });
  expect(renders).toEqual(['0/0', '1/1']);
  expect(commits).toEqual(['0/0', '1/1']);
  expect(root).toMatchRenderedOutput('1/1');
});

// @gate enableStore
it('pairs writes after an await with the queued action result that still suspends', async () => {
  const summary = React.unstable_createStore(0);
  const detail = React.unstable_createStore(0);
  let dispatch;
  let reveal;
  let finishFirst;
  let finishSecond;
  let resolve;
  const resource = new Promise(r => (resolve = r));
  async function action(_, next) {
    if (next === 1) {
      await new Promise(r => (finishFirst = r));
    } else {
      await new Promise(r => (finishSecond = r));
      summary.set(next);
      detail.set(next);
    }
    return next;
  }
  function App() {
    const [result, update] = React.useActionState(action, 0);
    const [visible, show] = React.useState(false);
    dispatch = update;
    reveal = () => show(true);
    if (result === 2) React.use(resource);
    const a = React.use(summary);
    const b = visible ? React.use(detail) : null;
    React.useLayoutEffect(() => {
      commits.push([result, a, b]);
    }, [result, a, b]);
    return a;
  }
  await act(() => root.render(<App />));
  await act(() => {
    React.startTransition(() => {
      dispatch(1);
      dispatch(2);
    });
  });
  await act(() => finishFirst());
  await act(() => finishSecond());
  // The second action finished. Its result is waiting for the resource.
  await act(() => noop.flushSync(reveal));
  await act(() => resolve());
  expect(commits).toEqual([
    [0, 0, null],
    [0, 0, 0],
    [2, 2, 2],
  ]);
});

// @gate enableStore
it('reveals the last committed pair after two rounds of overlapping writes', async () => {
  const parent = React.unstable_createStore(0);
  const detail = React.unstable_createStore(0);
  let show;
  let resolve;
  const resource = new Promise(r => (resolve = r));

  function Screen() {
    const [visible, setVisible] = React.useState(false);
    show = setVisible;
    const left = React.use(parent);
    if (left === 1 || left >= 3) React.use(resource);
    const right = visible ? React.use(detail) : 'hidden';
    const text = left + '/' + right;
    React.useLayoutEffect(() => {
      commits.push(text);
    });
    return text;
  }

  function write(n) {
    detail.set(n);
    parent.set(n);
  }

  await act(() => root.render(<Screen />));
  await act(() => write(1)); // Suspends.
  await act(() => write(2)); // Replaces 1 and commits.
  await act(() => write(3)); // Suspends.
  await act(() => write(4)); // Still suspended.
  await act(() => noop.flushSync(() => show(true)));
  await act(() => resolve());
  expect(commits).toEqual(['0/hidden', '2/hidden', '2/2', '4/4']);
});

// These tests spy on the reconciler or override the compiled image flag.
if (gate(flags => flags.source)) {
  // @gate enableStore
  it('restarts when the lane is reused during a yield', async () => {
    const scheduler = require('../ReactFiberRootScheduler');
    const lane = scheduler.requestTransitionLane({});
    jest.spyOn(scheduler, 'requestTransitionLane').mockReturnValue(lane);
    await checkYield();
  });

  // Let real events advance the allocator without scheduling root work.
  const cycleUntil = async lane => {
    const scheduler = require('../ReactFiberRootScheduler');
    const unread = React.unstable_createStore(0);
    for (let i = 1; scheduler.peekTransitionLane() !== lane; i++) {
      if (i > 31) throw new Error('Transition lane was not reused');
      await act(() => unread.set(i));
    }
  };

  // @gate enableStore
  it('supersedes a finished tree waiting on a resource in the same transition lane', async () => {
    const scheduler = require('../ReactFiberRootScheduler');
    store = React.unstable_createStore(1);
    await act(() => root.render(<Pair />));
    assertLog([1, 1]);
    const lane = scheduler.peekTransitionLane();

    await act(() =>
      React.startTransition(() => {
        store.set(2);
        root.render(
          <>
            <Pair />
            <suspensey-thing src="late" />
          </>,
        );
      }),
    );
    assertLog([2, 2]);
    expect(commits).toEqual([[1, 1]]);
    await cycleUntil(lane);
    await act(() =>
      React.startTransition(() => {
        store.set(3);
        root.render(<Pair />);
      }),
    );
    assertLog([3, 3]);
    await act(() => noop.resolveSuspenseyThing('late'));
    expect(commits).toEqual([
      [1, 1],
      [3, 3],
    ]);
  });

  // @gate enableStore
  it('preserves the selection of a finished tree while another root commits', async () => {
    store = React.unstable_createStore(1);
    const independent = React.unstable_createStore(1);
    function Other() {
      const v = React.use(independent);
      Scheduler.log(v);
      return <span prop={v} />;
    }
    const other = noop.createRoot();
    await act(() => {
      root.render(<Pair />);
      other.render(<Other />);
    });
    assertLog([1, 1, 1]);
    await act(() =>
      React.startTransition(() => {
        store.set(2);
        independent.set(2);
        root.render(
          <>
            <Pair />
            <suspensey-thing src="waiting" />
          </>,
        );
      }),
    );
    assertLog([2, 2, 2]);
    expect(other.getChildren()[0].prop).toBe(2);
    expect(commits).toEqual([[1, 1]]);
    await act(() => noop.resolveSuspenseyThing('waiting'));
    expect(commits).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });

  // @gate enableStore
  it('rechecks a delayed commit after flushing a passive write from another root', async () => {
    const {waitForPaint} = require('internal-test-utils');
    store = React.unstable_createStore(0);
    const peer = noop.createRoot();
    const renders = [];
    let update;
    function App() {
      const [revision, setRevision] = React.useState(0);
      update = n =>
        React.startTransition(() => {
          setRevision(n);
          store.set(n);
        });
      const value = React.use(store);
      renders.push([revision, value]);
      React.useLayoutEffect(() => {
        commits.push([revision, value]);
      });
      return revision === 0 ? null : <suspensey-thing src="pending" />;
    }
    function Other() {
      React.useEffect(() => {
        update(2);
      }, []);
      return 'peer';
    }
    await act(() => root.render(<App />));
    await act(() => update(1));
    expect(commits).toEqual([[0, 0]]);
    await act(async () => {
      peer.render(<Other />);
      await waitForPaint([]);
      // Starting the delayed commit flushes the peer's pending effect.
      noop.resolveSuspenseyThing('pending');
    });
    expect(renders).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
    ]);
    expect(commits).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
    ]);
  });

  // @gate enableStore
  it('does not entangle a finished store transition with another store reusing its lane', async () => {
    const source = React.unstable_createStore(0);
    const other = React.unstable_createStore(false);
    const never = new Promise(() => {});
    function App() {
      const value = React.use(source);
      if (React.use(other)) React.use(never);
      return value;
    }
    await act(() => root.render(<App />));
    const scheduler = require('../ReactFiberRootScheduler');
    const lane = scheduler.peekTransitionLane();
    await act(() => {
      React.startTransition(() => source.set(1));
      noop.flushSync(() => source.set(2));
    });
    expect(root).toMatchRenderedOutput('2');
    await cycleUntil(lane);
    await act(() => React.startTransition(() => other.set(true)));
    await act(() => React.startTransition(() => source.set(3)));
    expect(root).toMatchRenderedOutput('3');
  });

  // @gate enableStore
  it('keeps both halves of an Action together when it settles just after render starts', async () => {
    store = React.unstable_createStore(0);
    let setRevision;
    let finish;
    function App() {
      const [revision, set] = React.useState(0);
      setRevision = set;
      const value = React.use(store);
      React.useLayoutEffect(() => {
        commits.push([revision, value]);
      });
      return value;
    }
    await act(() => root.render(<App />));
    // Yield before HostRoot checks whether the Action is still pending.
    const stores = require('../ReactFiberStore');
    const prepare = stores.prepareStoreHydration;
    const spy = jest
      .spyOn(stores, 'prepareStoreHydration')
      .mockImplementationOnce((...args) => {
        prepare(...args);
        Scheduler.log('prepared');
      });
    try {
      await act(async () => {
        React.startTransition(async () => {
          store.set(1);
          await new Promise(r => (finish = r));
          React.startTransition(() => setRevision(1));
        });
        await waitFor(['prepared']);
        finish();
      });
    } finally {
      spy.mockRestore();
    }
    expect(commits).toEqual([
      [0, 0],
      [1, 1],
    ]);
  });

  // @gate enableStore
  it('keeps an equal write in a reused lane entangled with its companion', async () => {
    const scheduler = require('../ReactFiberRootScheduler');
    const lane = scheduler.requestTransitionLane({});
    const requestLane = jest
      .spyOn(scheduler, 'requestTransitionLane')
      .mockReturnValue(lane);
    store = React.unstable_createStore(0);
    let block;
    let resolve;
    const pending = new Promise(r => {
      resolve = r;
    });
    function App() {
      const value = React.use(store);
      const [blocked, setBlocked] = React.useState(false);
      block = setBlocked;
      if (value === 1 && !blocked) Scheduler.log(1);
      if (blocked) React.use(pending);
      React.useLayoutEffect(() => {
        commits.push([value, blocked]);
      });
      return <span prop={value} />;
    }

    await act(() => root.render(<App />));
    await act(async () => {
      React.startTransition(() => store.set(1));
      await waitFor([1]);
      React.startTransition(() => {
        store.set(1);
        block(true);
      });
    });
    requestLane.mockReturnValue(lane << 1);
    await act(() => React.startTransition(() => store.set(3)));
    expect(commits).toEqual([[0, false]]);
    await act(() => resolve());
    expect(commits).toEqual([
      [0, false],
      [3, true],
    ]);
  });

  // @gate enableStore
  it('restarts if a first read would pick up a newer write on the same lane as its parent', async () => {
    await checkFirstReadAfterYield(false);
  });

  // @gate enableStore
  it('waits if an Action starts on the parent lane before the child first reads a store', async () => {
    await checkFirstReadAfterYield(true);
  });
}

async function checkFirstReadAfterYield(asyncAction) {
  const scheduler = require('../ReactFiberRootScheduler');
  const lane = scheduler.requestTransitionLane({});
  jest.spyOn(scheduler, 'requestTransitionLane').mockReturnValue(lane);
  const detail = React.unstable_createStore(0);
  let update, finish;
  function Detail({revision}) {
    const value = React.use(detail);
    React.useLayoutEffect(() => {
      commits.push([revision, value]);
    });
    return revision + '/' + value;
  }
  function App() {
    const [revision, set] = React.useState(null);
    update = set;
    if (revision === null) return 'hidden';
    Scheduler.log(revision);
    return <Detail revision={revision} />;
  }
  await act(() => root.render(<App />));
  await act(async () => {
    React.startTransition(() => update(0));
    await waitFor([0]);
    React.startTransition(() => {
      update(1);
      detail.set(1);
      if (asyncAction) return new Promise(resolve => (finish = resolve));
    });
  });
  if (asyncAction) {
    expect(root).toMatchRenderedOutput('hidden');
    await act(() => finish());
  }
  assertLog([1]);
  expect(commits).toEqual([[1, 1]]);
  expect(root).toMatchRenderedOutput('1/1');
}
