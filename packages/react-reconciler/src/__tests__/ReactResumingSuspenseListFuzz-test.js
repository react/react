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

const SEEDS = parseInt(process.env.SUSPENSE_LIST_SEEDS, 10) || 60;

// Opens pages with a SuspenseList, interrupts them at random points, and lets data
// arrive in a random order. Checks after every commit that the rows appear in the
// order that the list promises.
describe('ReactResumingSuspenseListFuzz', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({act} = require('internal-test-utils'));
  });

  function createRandom(seed) {
    let state = seed * 7919 + 1;
    return max => {
      state = (state * 48271) % 2147483647;
      return state % max;
    };
  }

  async function run(seed) {
    const random = createRandom(seed);
    const SuspenseList = React.unstable_SuspenseList;
    const resolvers = [];
    const promises = new Map();
    const read = name => {
      if (!promises.has(name)) {
        promises.set(
          name,
          new Promise(resolve => resolvers.push(() => resolve(name))),
        );
      }
      return React.use(promises.get(name));
    };
    const orders = ['forwards', 'backwards', 'together', 'independent'];
    const count = 2 + random(5);
    const pages = [1, 2].map(page => ({
      order: orders[random(4)],
      tail: ['visible', 'visible', 'collapsed', 'hidden'][random(4)],
      rows: Array.from({length: count}, (_, i) => ({
        id: page + '-' + i,
        waits: random(2) === 0,
        waitsLater: random(2) === 0,
        before: random(2) === 0,
        isMemo: random(2) === 0,
      })),
    }));

    // What each row shows: its content, its fallback, or nothing.
    const shown = new Map();
    const Shows = ({id, what}) => {
      React.useLayoutEffect(() => {
        shown.set(id, what);
        return () => shown.delete(id);
      }, [id, what]);
      return null;
    };
    // An urgent update to this can make rows suspend that had finished.
    const Version = React.createContext(0);
    const Data = ({row}) => {
      const version = React.useContext(Version);
      return row.waits || (row.waitsLater && version > 0) ? (
        <i>{read(row.id + '/' + version)}</i>
      ) : null;
    };
    const Content = ({row, n}) => {
      const [state] = React.useState(row.id);
      Scheduler.log(row.id);
      return (
        <b>
          {state + ':' + n}
          <Shows id={row.id} what="content" />
        </b>
      );
    };
    const MemoContent = React.memo(Content);
    const Row = ({row, n}) => {
      const Type = row.isMemo ? MemoContent : Content;
      return (
        <React.Suspense fallback={<Shows id={row.id} what="fallback" />}>
          {row.before ? <Data row={row} /> : null}
          <Type row={row} n={row.isMemo ? 0 : n} />
          {!row.before ? <Data row={row} /> : null}
        </React.Suspense>
      );
    };
    let setPage;
    let setN;
    let setInput;
    const Input = () => {
      const [value, _setInput] = React.useState(0);
      setInput = _setInput;
      return <u>{value}</u>;
    };
    // So that a render can also stop after the list decided what it shows.
    const AfterList = () => {
      Scheduler.log('after');
      return null;
    };
    const Pages = () => {
      const [page, _setPage] = React.useState(0);
      const [n, _setN] = React.useState(0);
      setPage = _setPage;
      setN = _setN;
      if (page === 0) {
        return null;
      }
      const {order, tail, rows} = pages[page - 1];
      return (
        <>
          <SuspenseList
            key={page}
            revealOrder={order}
            tail={
              order === 'forwards' || order === 'backwards' ? tail : undefined
            }>
            {rows.map(row => (
              <Row key={row.id} row={row} n={n} />
            ))}
          </SuspenseList>
          <AfterList />
          <AfterList />
          <AfterList />
        </>
      );
    };
    let setVersion;
    const VersionProvider = ({children}) => {
      const [version, _setVersion] = React.useState(0);
      setVersion = _setVersion;
      return <Version value={version}>{children}</Version>;
    };
    const App = () => (
      <VersionProvider>
        <Input />
        <Pages />
      </VersionProvider>
    );

    const check = where => {
      pages.forEach(({order, rows}) => {
        const states = rows.map(({id}) => shown.get(id));
        if (states.every(state => state === undefined)) {
          return;
        }
        let isWrong = false;
        // Backwards only changes where they are, the first child is still first.
        if (order === 'forwards' || order === 'backwards') {
          const first = states.findIndex(state => state !== 'content');
          isWrong = first !== -1 && states.slice(first).includes('content');
        } else if (order === 'together') {
          isWrong = new Set(states).size > 1;
        }
        expect({seed, where, order, states: isWrong ? states : null}).toEqual({
          seed,
          where,
          order,
          states: null,
        });
      });
    };

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    let page = 0;
    let n = 0;
    let input = 0;
    let version = 0;
    for (let step = 0; step < 14; step++) {
      switch (random(7)) {
        case 0:
          page = 1 + random(2);
          React.startTransition(() => setPage(page));
          break;
        case 1:
          // The rows that aren't memoized render again.
          n++;
          React.startTransition(() => setN(n));
          break;
        case 2:
          if (resolvers.length > 0) {
            resolvers.splice(random(resolvers.length), 1)[0]();
            await null;
            await null;
            await null;
          }
          break;
        case 3:
        case 4:
          // Rows that are on the screen already don't wait for each other.
          if (shown.size === 0) {
            version++;
            ReactNoop.flushSync(() => setVersion(version));
          }
          break;
        default:
          input++;
          ReactNoop.flushSync(() => setInput(input));
      }
      check('step ' + step);
      // React schedules renders in a microtask.
      await null;
      if (random(3) === 0) {
        Scheduler.unstable_flushAllWithoutAsserting();
        jest.advanceTimersByTime(500);
        Scheduler.unstable_advanceTime(500);
      } else {
        // Stop in the middle of a render.
        Scheduler.unstable_flushNumberOfYields(1 + random(4));
      }
      Scheduler.unstable_clearLog();
      check('after step ' + step);
    }
    await act(async () => {
      while (resolvers.length > 0) {
        resolvers.pop()();
        await null;
      }
    });
    Scheduler.unstable_clearLog();
    await act(() => {
      while (resolvers.length > 0) {
        resolvers.pop()();
      }
    });
    Scheduler.unstable_clearLog();
    check('end');
    const expected = ReactNoop.createRoot();
    const actual = JSON.stringify(root.getChildrenAsJSX());
    await act(() => root.render(null));
    expect(shown.size).toBe(0);
    await act(() => expected.render(<App />));
    Scheduler.unstable_clearLog();
    await act(() => {
      setPage(page);
      setN(n);
      setInput(input);
      setVersion(version);
    });
    Scheduler.unstable_clearLog();
    expect({seed, output: actual}).toEqual({
      seed,
      output: JSON.stringify(expected.getChildrenAsJSX()),
    });
  }

  // @gate enableSuspenseList
  it('shows the rows in the right order', async () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      await run(seed);
    }
  }, 600000);
});
