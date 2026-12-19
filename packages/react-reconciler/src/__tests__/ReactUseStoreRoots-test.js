/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

let React, noop, act, createStore, root;

beforeEach(() => {
  jest.resetModules();
  React = require('react');
  noop = require('react-noop-renderer');
  ({act} = require('internal-test-utils'));
  createStore = React.unstable_createStore;
  root = noop.createRoot();
});

for (let block = 0; block < 2; block++) {
  const blockBeforeRead = block === 0;
  for (let order = 0; order < 3; order++) {
    const position = ['before', 'between', 'after'][order];
    // @gate enableStore
    it(
      'suspends ' +
        (blockBeforeRead ? 'before' : 'after') +
        ' reading an unread pair with navigation ' +
        position +
        ' the writes',
      async () => {
        const empty = [];
        const messages = ['mail'];
        const title = createStore('Home');
        const items = createStore(empty);
        const renders = [];
        const commits = [];
        let resume, setPage, preview;
        const gate = new Promise(resolve => {
          resume = resolve;
        });
        function Reader({name}) {
          if (name === 'Inbox' && blockBeforeRead) React.use(gate);
          const t = React.use(title);
          const list = React.use(items);
          renders.push([name, t, list]);
          if (name === 'Inbox' && !blockBeforeRead) React.use(gate);
          React.useLayoutEffect(() => {
            commits.push([name, t, list]);
          });
          return name + ':' + t + '/' + list.length;
        }
        function App() {
          const [page, set] = React.useState('home');
          const [show, setShow] = React.useState(false);
          setPage = set;
          preview = () => setShow(true);
          return (
            <>
              {page === 'inbox' && <Reader name="Inbox" />}
              {show && <Reader name="Preview" />}
            </>
          );
        }
        await act(() => root.render(<App />));
        await act(() =>
          React.startTransition(() => {
            if (position === 'before') setPage('inbox');
            title.set('Inbox');
            if (position === 'between') setPage('inbox');
            items.set(messages);
            if (position === 'after') setPage('inbox');
          }),
        );
        const inbox = ['Inbox', 'Inbox', messages];
        const home = ['Preview', 'Home', empty];
        const next = ['Preview', 'Inbox', messages];
        if (blockBeforeRead) expect(renders).toEqual([]);
        else expect(renders[0]).toEqual(inbox);
        expect(commits).toEqual([]);
        await act(() => noop.flushSync(preview));
        expect(commits).toEqual([home]);
        expect(renders.find(r => r[0] === 'Preview')).toEqual(home);
        await act(() => resume());
        expect(commits).toEqual([home, inbox, next]);
        expect(renders).toContainEqual(inbox);
        for (let i = 0; i < renders.length; i++) {
          const render = renders[i];
          expect(render[0] === 'Inbox' ? [inbox] : [home, next]).toContainEqual(
            render,
          );
        }
      },
    );
  }
}

// @gate enableStore
it('keeps a first store read consistent with state when another root holds an earlier transition', async () => {
  const commits = [];
  const renders = [];
  const detail = React.unstable_createStore(0);
  const peer = noop.createRoot();
  const pending = new Promise(() => {});
  let setSummary, reveal;
  function App() {
    const [summary, set] = React.useState(0);
    const [show, setShow] = React.useState(false);
    setSummary = set;
    reveal = () => setShow(true);
    const value = show ? React.use(detail) : '-';
    renders.push([summary, value]);
    React.useLayoutEffect(() => {
      commits.push([summary, value]);
    });
    return summary + '/' + value;
  }
  function Other() {
    React.use(pending);
    return null;
  }
  await act(() => {
    root.render(<App />);
    peer.render('ready');
  });
  // The other root keeps the first transition pending without reading detail.
  await act(() =>
    React.startTransition(() => {
      detail.set(1);
      peer.render(<Other />);
    }),
  );
  // Writing detail again links the two transitions. Only the second one
  // has work on this root, so it can commit while the first is suspended.
  await act(() =>
    React.startTransition(() => {
      setSummary(2);
      detail.set(2);
    }),
  );
  expect(root).toMatchRenderedOutput('2/-');
  await act(() => noop.flushSync(reveal));
  // A final output check alone would miss a commit of 2/0 before 2/2.
  expect(renders).toContainEqual([2, 2]);
  for (let i = 0; i < renders.length; i++) {
    const pair = renders[i];
    if (pair[1] !== '-') expect(pair).toEqual([2, 2]);
  }
  expect(commits).toEqual([
    [0, '-'],
    [2, '-'],
    [2, 2],
  ]);
});

// A later event can be linked to this root entirely through an unread store.
for (let order = 0; order < 2; order++) {
  const sharedFirst = order === 0;
  for (let index = 0; index < 2; index++) {
    const second = index + 1;
    // @gate enableStore
    it(
      'links an unread ' +
        (second === 1 ? 'equal' : 'changed') +
        ' write ' +
        (sharedFirst ? 'before' : 'after') +
        ' a second store',
      async () => {
        const shared = createStore(0);
        const detail = createStore(0);
        const unrelated = createStore(0);
        const renders = [];
        let navigate, reveal, finish;
        const pending = new Promise(r => (finish = r));
        function App() {
          const [page, setPage] = React.useState(false);
          const [show, setShow] = React.useState(false);
          navigate = () => setPage(true);
          reveal = () => setShow(true);
          if (page) React.use(pending);
          if (!show) return '-';
          const values = [
            React.use(shared),
            React.use(detail),
            React.use(unrelated),
          ];
          renders.push([page, ...values]);
          return values.join('/');
        }
        await act(() => root.render(<App />));
        await act(() =>
          React.startTransition(() => {
            shared.set(1);
            navigate();
          }),
        );
        await act(() => {
          if (sharedFirst) shared.set(second);
          detail.set(2);
          if (!sharedFirst) shared.set(second);
        });
        await act(() => unrelated.set(3));
        await act(() => noop.flushSync(reveal));
        expect(root).toMatchRenderedOutput('0/0/3');
        await act(() => finish());
        expect(root).toMatchRenderedOutput(second + '/2/3');
        expect(renders[0]).toEqual([false, 0, 0, 3]);
        for (let i = 0; i < renders.length; i++) {
          const [page, a, b, c] = renders[i];
          expect([a, b, c]).toEqual(page ? [second, 2, 3] : [0, 0, 3]);
        }
      },
    );
  }
}

// There are ten transition update lanes. Advance the real allocator to
// just before it returns to the bit held by the previous event.
async function wrapTransitionLanes() {
  const other = noop.createRoot();
  for (let i = 0; i < 9; i++) {
    await act(() => React.startTransition(() => other.render('page' + i)));
  }
}

// @gate enableStore
it('includes an already committed update when a store write reuses its lane', async () => {
  const detail = createStore(0);
  const renders = [];
  const commits = [];
  let setOuter, setTab, setOther, resolve;
  const data = new Promise(r => (resolve = r));
  function Outer() {
    const [n, set] = React.useState(0);
    setOuter = set;
    return 'Outer ' + n;
  }
  function Other() {
    const [, set] = React.useState(0);
    setOther = set;
    return null;
  }
  function Tab() {
    const [n, set] = React.useState(0);
    setTab = set;
    renders.push(n);
    if (n === 1) React.use(data);
    React.useLayoutEffect(() => {
      commits.push(root.getChildrenAsJSX());
    });
    return 'Tab ' + n;
  }
  function render(mode) {
    root.render(
      <>
        <Outer />
        <Other />
        <React.Activity mode={mode}>
          <Tab />
        </React.Activity>
      </>,
    );
  }

  await act(() => render('hidden'));
  await act(() =>
    React.startTransition(() => {
      setOuter(1);
      setTab(1);
    }),
  );
  // The transition committed outside the tab. Its hidden content
  // suspended, so it still needs that lane to catch up on reveal.
  expect(root).toMatchRenderedOutput('Outer 1');
  await wrapTransitionLanes();
  expect(commits).toEqual([]);
  renders.length = 0;
  await act(async () => {
    resolve('ready');
    await data;
    React.startTransition(() => {
      setOther(1);
      detail.set(1);
    });
    noop.flushSync(() => render('visible'));
  });
  expect(renders).toEqual([1]);
  expect(commits).toEqual(['Outer 1Tab 1']);
  expect(root).toMatchRenderedOutput('Outer 1Tab 1');
});

async function mountPair() {
  const x = createStore(0);
  const y = createStore(0);
  const peer = noop.createRoot();
  const never = new Promise(() => {});
  const first = {};
  const second = {};
  function App({controls}) {
    const [page, navigate] = React.useState(0);
    const [visible, show] = React.useState(false);
    controls.navigate = navigate;
    controls.show = () => show(true);
    if (page === 1) React.use(never);
    if (!visible) return '-';
    const pair = React.use(x) + '/' + React.use(y);
    controls.reads.push(pair);
    return pair;
  }
  first.reads = [];
  second.reads = [];
  await act(() => {
    root.render(<App controls={first} />);
    peer.render(<App controls={second} />);
  });
  return {x, y, first, second, peer};
}

// @gate enableStore
it('retains different histories when a different update reuses the same lane', async () => {
  const {x, first, second, peer} = await mountPair();
  await act(() =>
    React.startTransition(() => {
      first.navigate(2);
      second.navigate(1);
      x.set(1);
    }),
  );
  await wrapTransitionLanes();
  await act(() => React.startTransition(() => first.navigate(1)));
  await act(() =>
    noop.flushSync(() => {
      first.show();
      second.show();
    }),
  );
  expect(first.reads[0]).toBe('1/0');
  expect(second.reads[0]).toBe('0/0');
  expect(root).toMatchRenderedOutput('1/0');
  expect(peer).toMatchRenderedOutput('0/0');
});

for (let order = 0; order < 2; order++) {
  const writeFirst = order === 0;
  // @gate enableStore
  it(
    'only includes the root updated ' +
      (writeFirst ? 'after' : 'before') +
      ' a write on a reused lane',
    async () => {
      const {x, y, first, second, peer} = await mountPair();
      await act(() =>
        React.startTransition(() => {
          first.navigate(1);
          second.navigate(1);
          x.set(1);
        }),
      );
      await wrapTransitionLanes();
      await act(() =>
        React.startTransition(() => {
          if (writeFirst) y.set(2);
          first.navigate(1);
          if (!writeFirst) y.set(2);
        }),
      );
      await act(() =>
        noop.flushSync(() => {
          first.show();
          second.show();
        }),
      );
      expect(first.reads[0]).toEqual('0/0');
      expect(second.reads[0]).toEqual('0/2');
      expect(root).toMatchRenderedOutput('0/0');
      expect(peer).toMatchRenderedOutput('0/2');
    },
  );
}

// @gate enableStore
it('retries an urgent first read that suspended on the value before an Action', async () => {
  const resource = createStore(false);
  const never = new Promise(() => {});
  const reads = [];
  let finish;
  function Reader() {
    const ready = React.use(resource);
    reads.push(ready);
    if (!ready) throw never;
    return 'ready';
  }
  await act(() =>
    React.startTransition(async () => {
      resource.set(true);
      await new Promise(resolve => (finish = resolve));
    }),
  );
  await act(() => noop.flushSync(() => root.render(<Reader />)));
  expect(reads[0]).toBe(false);
  expect(root).toMatchRenderedOutput(null);
  await act(() => finish());
  expect(root).toMatchRenderedOutput('ready');
});

// @gate enableStore
it('does not expose a render-phase write to a later sibling in the same attempt', async () => {
  const value = createStore(0);
  const reads = [];
  let update;
  function Parent() {
    const [write, set] = React.useState(false);
    update = set;
    const first = React.use(value);
    if (write && first === 0) value.set(1);
    return <Child first={first} />;
  }
  function Child({first}) {
    const second = React.use(value);
    reads.push([first, second]);
    return first + '/' + second;
  }
  await act(() => root.render(<Parent />));
  await act(() => React.startTransition(() => update(true)));
  require('internal-test-utils').assertConsoleErrorDev([
    'Cannot update a store while rendering a component (`Parent`). Updating a store is a side effect, so it should happen in an event handler or an effect. To locate the bad store.set() call inside `Parent`, follow the stack trace as described in https://react.dev/link/setstate-in-render\n    in Parent (at **)',
  ]);
  expect(reads).toEqual([
    [0, 0],
    [0, 0],
    [1, 1],
  ]);
  expect(root).toMatchRenderedOutput('1/1');
});

for (let i = 0; i < 2; i++) {
  const writeBeforeRetry = i === 0;
  // @gate enableStore
  it(
    'hands off the last committed subscription when a write arrives ' +
      (writeBeforeRetry ? 'before' : 'after') +
      ' the first retry',
    async () => {
      const ready = createStore(false);
      const never = new Promise(() => {});
      const reads = [];
      let remove, navigate;
      function Old() {
        return React.use(ready) ? 'changed' : 'old';
      }
      function Next() {
        const value = React.use(ready);
        reads.push(value);
        if (!value) throw never;
        return 'new';
      }
      function App() {
        const [showOld, setOld] = React.useState(true);
        const [showNext, setNext] = React.useState(false);
        remove = () => setOld(false);
        navigate = () => setNext(true);
        return showNext ? <Next /> : showOld ? <Old /> : '-';
      }
      await act(() => root.render(<App />));
      await act(() => React.startTransition(navigate));
      expect(reads).toEqual([false]);
      expect(root).toMatchRenderedOutput('old');
      await act(() => {
        noop.flushSync(remove);
        expect(root).toMatchRenderedOutput('-');
        if (writeBeforeRetry) ready.set(true);
      });
      if (!writeBeforeRetry) {
        expect(reads.length).toBeGreaterThan(1);
        await act(() => ready.set(true));
      }
      expect(root).toMatchRenderedOutput('new');
      expect(reads[reads.length - 1]).toBe(true);
    },
  );
}

// @gate enableStore
it('uses the value that made it to the screen during a suspended catch-up', async () => {
  const store = createStore(0);
  const commits = [];
  const reads = [];
  let remount, remove, reveal, unblock, block;
  const wait = new Promise(resolve => (unblock = resolve));
  function Reader({id}) {
    const value = React.use(store);
    reads.push([id, value]);
    if (value !== 0) React.use(wait);
    React.useLayoutEffect(() => {
      commits.push([id, value]);
    });
    return id + '/' + value;
  }
  function App() {
    const [id, set] = React.useState('one');
    const [blocked, setBlocked] = React.useState(false);
    block = setBlocked;
    if (blocked) React.use(wait);
    remount = () => set('two');
    remove = () => set(null);
    reveal = () => set('three');
    return id === null ? '-' : <Reader key={id} id={id} />;
  }
  await act(() => {
    store.set(1);
    noop.flushSync(() => root.render(<App />));
  });
  expect(root).toMatchRenderedOutput('one/0');
  await act(() => noop.flushSync(remount));
  expect(root).toMatchRenderedOutput('two/0');
  expect(reads.find(pair => pair[0] === 'two')).toEqual(['two', 0]);
  // Keep work pending outside the reader. Otherwise removing the reader
  // finishes the last lane, and a new reader can already see 1.
  await act(() =>
    React.startTransition(() => {
      store.set(1);
      block(true);
    }),
  );
  await act(() => noop.flushSync(remove));
  await act(() => store.set(2));
  await act(() => noop.flushSync(reveal));
  expect(root).toMatchRenderedOutput('three/0');
  expect(reads.find(pair => pair[0] === 'three')).toEqual(['three', 0]);
  await act(() => unblock());
  expect(commits).toEqual([
    ['one', 0],
    ['two', 0],
    ['three', 0],
    ['three', 2],
  ]);
});
