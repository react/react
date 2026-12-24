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

// Each test expects what the issue asks for. Without the flags the ones that
// are fixed fail.

let React;
let ReactNoop;
let Scheduler;
let act;
let startTransition;
let useState;
let useMemo;
let useRef;
let useLayoutEffect;
let use;
let lazy;
let Suspense;

describe('ReactResumingIssues', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({
      startTransition,
      useState,
      useMemo,
      useRef,
      useLayoutEffect,
      use,
      lazy,
      Suspense,
    } = React);
    ({act} = require('internal-test-utils'));
  });

  function log() {
    return Scheduler.unstable_clearLog();
  }
  let logs;
  beforeEach(() => {
    logs = [];
  });

  // Resolves everything that was requested, some rounds long.
  function createServer() {
    let pending = [];
    let requests = 0;
    return {
      get requests() {
        return requests;
      },
      fetch(value) {
        if (++requests > 60) {
          throw new Error('Too many requests');
        }
        return new Promise(resolve => {
          pending.push(() => resolve(value));
        });
      },
      async respond(rounds = 6) {
        for (let i = 0; i < rounds; i++) {
          const current = pending;
          pending = [];
          await act(async () => current.forEach(resolve => resolve()));
        }
      },
    };
  }

  // @gate enableResumingInterruptedRenders
  it('#35211: lazy siblings render once', async () => {
    const resolvers = {};
    const names = ['A', 'B', 'C', 'D'];
    const Lazies = names.map(name =>
      lazy(
        () =>
          new Promise(resolve => {
            resolvers[name] = () =>
              resolve({
                default: function Comp() {
                  logs.push(name);
                  return name;
                },
              });
          }),
      ),
    );
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="loading">
          {Lazies.map((Lazy, i) => (
            <Lazy key={i} />
          ))}
        </Suspense>,
      ),
    );
    for (let i = 0; i < names.length; i++) {
      await act(() => resolvers[names[i]]());
    }
    expect(root).toMatchRenderedOutput('ABCD');
    expect(logs).toEqual(['A', 'B', 'C', 'D']);
  });

  // @gate enableResumingInterruptedRenders
  it('#32313: lazy from useMemo in a boundary of the parent', async () => {
    const server = createServer();
    function Child({n}) {
      return 'Child ' + n;
    }
    function Layout2() {
      const LazyChild = useMemo(
        () => lazy(() => server.fetch({default: Child})),
        [],
      );
      return <LazyChild n={2} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <React.StrictMode>
          <Suspense fallback="Suspense 2">
            <Layout2 />
          </Suspense>
        </React.StrictMode>,
      ),
    );
    await server.respond();
    expect(root).toMatchRenderedOutput('Child 2');
  });

  // @gate enableResumingInterruptedRenders
  it('#24201: what is next to a lazy component keeps its state', async () => {
    let resolve;
    let created = 0;
    const Lazy = lazy(() => new Promise(r => (resolve = r)));
    const ids = new Set();
    function Sibling() {
      const [id] = useState(() => ++created);
      const ref = useRef(null);
      if (ref.current === null) {
        ref.current = {};
      }
      const memo = useMemo(() => ({}), []);
      ids.add(id);
      ids.add(ref.current);
      ids.add(memo);
      return 'Sibling';
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="loading">
          <Sibling />
          <Lazy />
        </Suspense>,
      ),
    );
    await act(() => resolve({default: () => ' lazy'}));
    expect(root).toMatchRenderedOutput('Sibling lazy');
    expect(ids.size).toBe(3);
    expect(created).toBe(1);
  });

  // @gate enableResumingInterruptedRenders
  it('#33939: a fallback that keeps updating does not hold up slow content', async () => {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    let tick;
    function Loading() {
      const [count, setCount] = useState(0);
      tick = () => setCount(c => c + 1);
      return 'Waiting ' + count;
    }
    function SlowThing() {
      const v = use(promise);
      // Takes longer than the interval of the fallback.
      Scheduler.log('Slow');
      Scheduler.unstable_advanceTime(100);
      return v;
    }
    const root = ReactNoop.createRoot();
    root.render(
      <Suspense fallback={<Loading />}>
        <SlowThing />
      </Suspense>,
    );
    await act(() => {});
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    resolve('Loaded');
    await null;
    await null;
    let renders = 0;
    for (let i = 0; i < 20; i++) {
      tick();
      await null;
      // The interval fires as soon as React yields after the slow component.
      Scheduler.unstable_flushNumberOfYields(1);
      renders += log().length;
      if (root.getChildrenAsJSX() === 'Loaded') {
        break;
      }
    }
    expect({renders, output: root.getChildrenAsJSX()}).toEqual({
      renders: 1,
      output: 'Loaded',
    });
  });

  ['input', 'fallback'].forEach(target => {
    [false, true].forEach(isMounted => {
      // @gate enableResumingInterruptedRenders
      it(`a reveal that is interrupted by the ${target}${isMounted ? ', of content that was there before' : ''}`, async () => {
        let resolve;
        let promise = isMounted ? null : new Promise(r => (resolve = r));
        const sets = {};
        function Counter({name}) {
          const [value, set] = useState(0);
          sets[name] = set;
          return '[' + value + ']';
        }
        const Row = React.memo(function Row({n, version}) {
          Scheduler.log('Row ' + n);
          return n + version + ' ';
        });
        const Data = React.memo(function Data({version}) {
          if (promise) {
            use(promise);
          }
          return ['A', 'B', 'C'].map(n => (
            <Row key={n} n={n} version={version} />
          ));
        });
        const root = ReactNoop.createRoot();
        function App({version}) {
          return (
            <>
              <Counter name="input" />
              <Suspense fallback={<Counter name="fallback" />}>
                <Data version={version} />
              </Suspense>
            </>
          );
        }
        const settle = async () => {
          for (let i = 0; i < 5; i++) {
            await null;
            Scheduler.unstable_flushAllWithoutAsserting();
          }
        };
        root.render(<App version={0} />);
        await settle();
        if (isMounted) {
          promise = new Promise(r => (resolve = r));
          root.render(<App version={1} />);
          await settle();
        }
        log();
        Scheduler.unstable_advanceTime(1000);
        jest.advanceTimersByTime(1000);
        resolve('data');
        for (let i = 0; i < 5; i++) {
          await null;
        }
        const all = [];
        for (let i = 0; i < 3; i++) {
          await null;
          Scheduler.unstable_flushNumberOfYields(1);
          const rendered = log();
          expect(rendered.length).toBe(1);
          all.push(...rendered);
          ReactNoop.flushSync(() => sets[target](i));
          all.push(...log());
        }
        await act(() => {});
        all.push(...log());
        expect(all).toEqual(['Row A', 'Row B', 'Row C']);
      });
    });
  });

  it('content that was hidden during an interruption runs its layout effects again', async () => {
    let resolve;
    const promises = [null, new Promise(r => (resolve = r))];
    let setPage;
    let setData;
    let mounted = 0;
    const Counted = React.memo(function Counted() {
      useLayoutEffect(() => {
        mounted++;
        return () => {
          mounted--;
        };
      }, []);
      return 'Counted ';
    });
    function Row({n}) {
      Scheduler.log('Row ' + n);
      return n + ' ';
    }
    function Data() {
      const [index, _setData] = useState(0);
      setData = _setData;
      return promises[index] === null ? 'old' : use(promises[index]);
    }
    const data = <Data />;
    function App() {
      const [page, _setPage] = useState(1);
      setPage = _setPage;
      return (
        <Suspense fallback="loading">
          <div>
            <Counted />
            <Row n={page} />
          </div>
          <Row n={page} />
          <Row n={page} />
          {data}
        </Suspense>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    log();
    expect(mounted).toBe(1);

    startTransition(() => setPage(2));
    await null;
    Scheduler.unstable_flushNumberOfYields(2);
    expect(log()).toEqual(['Row 2', 'Row 2']);
    // It suspends, so everything next to it is hidden.
    ReactNoop.flushSync(() => setData(1));
    expect(mounted).toBe(0);

    await act(() => resolve('new'));
    log();
    expect(root).toMatchRenderedOutput(
      <>
        <div>Counted 2 </div>
        {'2 '}
        {'2 '}
        new
      </>,
    );
    expect(mounted).toBe(1);
  });

  // @gate enableResumingInterruptedRenders
  it('content that is about to be revealed continues after an interruption', async () => {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    let setInput;
    let created = 0;
    function Input() {
      const [value, _setInput] = useState('');
      setInput = _setInput;
      return '[' + value + ']';
    }
    function Row({n}) {
      const [id] = useState(() => ++created);
      Scheduler.log('Row ' + n);
      return n + ':' + id + ' ';
    }
    function Data() {
      const data = use(promise);
      return (
        <>
          {data}
          <Row n="C" />
          <Row n="D" />
          <Row n="E" />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    root.render(
      <>
        <Input />
        <Suspense fallback="loading">
          <Row n="A" />
          <Row n="B" />
          <Data />
        </Suspense>
      </>,
    );
    for (let i = 0; i < 5; i++) {
      await null;
      Scheduler.unstable_flushAllWithoutAsserting();
    }
    log();
    created = 0;
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    resolve('data ');
    for (let i = 0; i < 5; i++) {
      await null;
    }
    const all = [];
    for (let i = 0; i < 12; i++) {
      await null;
      Scheduler.unstable_flushNumberOfYields(1);
      all.push(...log());
      ReactNoop.flushSync(() => setInput(String(i)));
      all.push(...log());
    }
    await act(() => {});
    all.push(...log());
    expect(all).toEqual(['Row C', 'Row D', 'Row E']);
    expect(root).toMatchRenderedOutput('[11]A:1 B:2 data C:1 D:2 E:3 ');
  });

  // @gate enableResumingInterruptedRenders
  it('#34408: a transition does not block after a few seconds of updates', async () => {
    let setTab;
    let setCount;
    const Post = React.memo(function Post({i}) {
      Scheduler.log('Post');
      Scheduler.unstable_advanceTime(100);
      return null;
    });
    const Posts = React.memo(function Posts() {
      return Array.from({length: 30}, (_, i) => <Post key={i} i={i} />);
    });
    function App() {
      const [tab, _setTab] = useState('about');
      const [count, _setCount] = useState(0);
      setTab = _setTab;
      setCount = _setCount;
      return (
        <>
          {count + ' ' + tab}
          {tab === 'posts' ? <Posts /> : null}
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    startTransition(() => setTab('posts'));
    let longest = 0;
    let total = 0;
    for (let i = 1; i < 100; i++) {
      await null;
      Scheduler.unstable_flushNumberOfYields(3);
      const posts = log().length;
      total += posts;
      longest = Math.max(longest, posts);
      if (root.getChildrenAsJSX() === i - 1 + ' posts') {
        break;
      }
      ReactNoop.flushSync(() => setCount(i));
      const during = log().length;
      total += during;
      longest = Math.max(longest, during);
    }
    // More than 3 in a row means that React didn't yield.
    expect({longest, total}).toEqual({longest: 3, total: 30});
  });
});
