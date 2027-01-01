/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type Store from 'react-devtools-shared/src/devtools/store';

import {getVersionedRenderImplementation} from './utils';

describe('profiling charts', () => {
  let React;
  let Scheduler;
  let store: Store;
  let utils;

  beforeEach(() => {
    utils = require('./utils');
    utils.beforeEachProfiling();

    store = global.store;
    store.collapseNodesByDefault = false;
    store.recordChangeDescriptions = true;

    React = require('react');
    Scheduler = require('scheduler');
  });

  const {render} = getVersionedRenderImplementation();

  function getFlamegraphChartData(rootID, commitIndex) {
    const commitTree = store.profilerStore.profilingCache.getCommitTree({
      commitIndex,
      rootID,
    });
    const chartData = store.profilerStore.profilingCache.getFlamegraphChartData(
      {
        commitIndex,
        commitTree,
        rootID,
      },
    );
    return {commitTree, chartData};
  }

  function getRankedChartData(rootID, commitIndex) {
    const commitTree = store.profilerStore.profilingCache.getCommitTree({
      commitIndex,
      rootID,
    });
    const chartData = store.profilerStore.profilingCache.getRankedChartData({
      commitIndex,
      commitTree,
      rootID,
    });
    return {commitTree, chartData};
  }

  describe('flamegraph chart', () => {
    // @reactVersion >= 16.9
    it('should contain valid data', () => {
      const Parent = (_: {}) => {
        Scheduler.unstable_advanceTime(10);
        return (
          <React.Fragment>
            <Child key="first" duration={3} />
            <Child key="second" duration={2} />
            <Child key="third" duration={0} />
          </React.Fragment>
        );
      };

      // Memoize children to verify that chart doesn't include in the update.
      const Child = React.memo(function Child({duration}) {
        Scheduler.unstable_advanceTime(duration);
        return null;
      });

      utils.act(() => store.profilerStore.startProfiling());

      utils.act(() => render(<Parent />));
      expect(store).toMatchInlineSnapshot(`
        [root]
          ▾ <Parent>
              <Child key="first"> [Memo]
              <Child key="second"> [Memo]
              <Child key="third"> [Memo]
      `);

      utils.act(() => render(<Parent />));
      expect(store).toMatchInlineSnapshot(`
        [root]
          ▾ <Parent>
              <Child key="first"> [Memo]
              <Child key="second"> [Memo]
              <Child key="third"> [Memo]
      `);

      utils.act(() => store.profilerStore.stopProfiling());

      const rootID = store.roots[0];

      const firstCommitData = getFlamegraphChartData(rootID, 0);
      expect(firstCommitData.commitTree.nodes.size).toBe(5);
      expect(firstCommitData.chartData.rows).toMatchInlineSnapshot(`
        [
          [
            {
              "actualDuration": 15,
              "didRender": true,
              "id": 2,
              "label": "Parent (10ms of 15ms)",
              "layoutDuration": 15,
              "name": "Parent",
              "offset": 0,
              "selfDuration": 10,
            },
          ],
          [
            {
              "actualDuration": 0,
              "didRender": true,
              "id": 5,
              "label": "Child (Memo) key="third" (<0.1ms of <0.1ms)",
              "layoutDuration": 0,
              "name": "Child",
              "offset": 15,
              "selfDuration": 0,
            },
            {
              "actualDuration": 2,
              "didRender": true,
              "id": 4,
              "label": "Child (Memo) key="second" (2ms of 2ms)",
              "layoutDuration": 2,
              "name": "Child",
              "offset": 13,
              "selfDuration": 2,
            },
            {
              "actualDuration": 3,
              "didRender": true,
              "id": 3,
              "label": "Child (Memo) key="first" (3ms of 3ms)",
              "layoutDuration": 3,
              "name": "Child",
              "offset": 10,
              "selfDuration": 3,
            },
          ],
        ]
      `);

      const secondCommitData = getFlamegraphChartData(rootID, 1);
      expect(secondCommitData.commitTree.nodes.size).toBe(5);
      expect(secondCommitData.chartData.rows).toMatchInlineSnapshot(`
        [
          [
            {
              "actualDuration": 10,
              "didRender": true,
              "id": 2,
              "label": "Parent (10ms of 10ms)",
              "layoutDuration": 15,
              "name": "Parent",
              "offset": 0,
              "selfDuration": 10,
            },
          ],
          [
            {
              "actualDuration": 0,
              "didRender": false,
              "id": 5,
              "label": "Child (Memo) key="third"",
              "layoutDuration": 0,
              "name": "Child",
              "offset": 15,
              "selfDuration": 0,
            },
            {
              "actualDuration": 0,
              "didRender": false,
              "id": 4,
              "label": "Child (Memo) key="second"",
              "layoutDuration": 2,
              "name": "Child",
              "offset": 13,
              "selfDuration": 0,
            },
            {
              "actualDuration": 0,
              "didRender": false,
              "id": 3,
              "label": "Child (Memo) key="first"",
              "layoutDuration": 3,
              "name": "Child",
              "offset": 10,
              "selfDuration": 0,
            },
          ],
        ]
      `);
    });

    // @reactVersion >= 16.9
    it('should contain descendants within their ancestor bars even when base durations are inconsistent', () => {
      function Leaf({duration}) {
        Scheduler.unstable_advanceTime(duration);
        return null;
      }

      function Inner() {
        return (
          <>
            <Leaf duration={2} />
            <Leaf duration={4} />
          </>
        );
      }

      function Outer() {
        return <Inner />;
      }

      function Sibling() {
        Scheduler.unstable_advanceTime(5);
        return null;
      }

      utils.act(() => store.profilerStore.startProfiling());
      utils.act(() =>
        render(
          <>
            <Outer />
            <Sibling />
          </>,
        ),
      );
      utils.act(() => store.profilerStore.stopProfiling());

      const rootID = store.roots[0];
      const profilingCache = store.profilerStore.profilingCache;
      const commitTree = profilingCache.getCommitTree({commitIndex: 0, rootID});

      // Model the inconsistent base durations reported for hydrated Suspense
      // boundaries: a zero (or too small) parent with timed descendants.
      const nodes = new Map(commitTree.nodes);
      nodes.forEach((node, id) => {
        if (node.displayName === 'Outer') {
          nodes.set(id, {...node, treeBaseDuration: 2});
        } else if (node.displayName === 'Inner') {
          nodes.set(id, {...node, treeBaseDuration: 0});
        }
      });

      const chartData = profilingCache.getFlamegraphChartData({
        commitIndex: 0,
        commitTree: {...commitTree, nodes},
        rootID,
      });

      expect(chartData.baseDuration).toBe(11);
      expect(
        chartData.rows.map(row =>
          row.map(node => [node.name, node.offset, node.layoutDuration]),
        ),
      ).toEqual([
        [
          ['Sibling', 0, 5],
          ['Outer', 5, 6],
        ],
        [['Inner', 5, 6]],
        [
          ['Leaf', 7, 4],
          ['Leaf', 5, 2],
        ],
      ]);
      expect(chartData.rows[1][0].actualDuration).toBe(6);
      expect(nodes.get(chartData.rows[1][0].id)).toMatchObject({
        treeBaseDuration: 0,
      });
    });
  });

  describe('ranked chart', () => {
    // @reactVersion >= 16.9
    it('should contain valid data', () => {
      const Parent = (_: {}) => {
        Scheduler.unstable_advanceTime(10);
        return (
          <React.Fragment>
            <Child key="first" duration={3} />
            <Child key="second" duration={2} />
            <Child key="third" duration={0} />
          </React.Fragment>
        );
      };

      // Memoize children to verify that chart doesn't include in the update.
      const Child = React.memo(function Child({duration}) {
        Scheduler.unstable_advanceTime(duration);
        return null;
      });

      utils.act(() => store.profilerStore.startProfiling());

      utils.act(() => render(<Parent />));
      expect(store).toMatchInlineSnapshot(`
        [root]
          ▾ <Parent>
              <Child key="first"> [Memo]
              <Child key="second"> [Memo]
              <Child key="third"> [Memo]
      `);

      utils.act(() => render(<Parent />));
      expect(store).toMatchInlineSnapshot(`
        [root]
          ▾ <Parent>
              <Child key="first"> [Memo]
              <Child key="second"> [Memo]
              <Child key="third"> [Memo]
      `);

      utils.act(() => store.profilerStore.stopProfiling());

      const rootID = store.roots[0];

      // Everything should render the first time.
      const firstCommitData = getRankedChartData(rootID, 0);
      expect(firstCommitData.commitTree.nodes.size).toBe(5);
      expect(firstCommitData.chartData.nodes).toMatchInlineSnapshot(`
        [
          {
            "id": 2,
            "label": "Parent (10ms)",
            "name": "Parent",
            "value": 10,
          },
          {
            "id": 3,
            "label": "Child (Memo) key="first" (3ms)",
            "name": "Child",
            "value": 3,
          },
          {
            "id": 4,
            "label": "Child (Memo) key="second" (2ms)",
            "name": "Child",
            "value": 2,
          },
          {
            "id": 5,
            "label": "Child (Memo) key="third" (<0.1ms)",
            "name": "Child",
            "value": 0,
          },
        ]
      `);

      // Only parent should render the second time, since child props have not changed.
      const secondCommitData = getRankedChartData(rootID, 1);
      expect(secondCommitData.commitTree.nodes.size).toBe(5);
      expect(secondCommitData.chartData.nodes).toMatchInlineSnapshot(`
        [
          {
            "id": 2,
            "label": "Parent (10ms)",
            "name": "Parent",
            "value": 10,
          },
        ]
      `);
    });
  });

  describe('components behind filtered fibers should not report false re-renders', () => {
    it('should not report a component as re-rendered when its filtered parent bailed out', () => {
      let triggerUpdate;

      function Count() {
        const [count, setCount] = React.useState(0);
        triggerUpdate = () => setCount(c => c + 1);
        Scheduler.unstable_advanceTime(5);
        return count;
      }

      function Greeting() {
        Scheduler.unstable_advanceTime(3);
        return 'Hello';
      }

      function App() {
        Scheduler.unstable_advanceTime(1);
        return (
          <React.Fragment>
            <Count />
            <div>
              <Greeting />
            </div>
          </React.Fragment>
        );
      }

      utils.act(() => store.profilerStore.startProfiling());
      utils.act(() => render(<App />));

      // Verify tree structure: div is filtered, so Greeting appears as child of App
      expect(store).toMatchInlineSnapshot(`
        [root]
          ▾ <App>
              <Count>
              <Greeting>
      `);

      // Trigger a state update in Count. Should not cause Greeting to re-render.
      utils.act(() => triggerUpdate());

      utils.act(() => store.profilerStore.stopProfiling());

      const rootID = store.roots[0];
      const {chartData} = getFlamegraphChartData(rootID, 1);
      const allNodes = chartData.rows.flat();

      expect(allNodes).toEqual([
        expect.objectContaining({name: 'App', didRender: false}),
        expect.objectContaining({name: 'Greeting', didRender: false}),
        expect.objectContaining({name: 'Count', didRender: true}),
      ]);
    });

    it('should not report a component as re-rendered when behind a filtered fragment', () => {
      let triggerUpdate;

      function Count() {
        const [count, setCount] = React.useState(0);
        triggerUpdate = () => setCount(c => c + 1);
        Scheduler.unstable_advanceTime(5);
        return count;
      }

      function Greeting() {
        Scheduler.unstable_advanceTime(3);
        return 'Hello';
      }

      function App() {
        Scheduler.unstable_advanceTime(1);
        return (
          <React.Fragment>
            <Count />
            <React.Fragment>
              <Greeting />
            </React.Fragment>
          </React.Fragment>
        );
      }

      utils.act(() => store.profilerStore.startProfiling());
      utils.act(() => render(<App />));

      // Fragment with null key is filtered, so Greeting appears as child of App
      expect(store).toMatchInlineSnapshot(`
        [root]
          ▾ <App>
              <Count>
              <Greeting>
      `);

      // Trigger a state update in Count
      utils.act(() => triggerUpdate());

      utils.act(() => store.profilerStore.stopProfiling());

      const rootID = store.roots[0];
      const {chartData} = getFlamegraphChartData(rootID, 1);
      const allNodes = chartData.rows.flat();

      expect(allNodes).toEqual([
        expect.objectContaining({name: 'App', didRender: false}),
        expect.objectContaining({name: 'Greeting', didRender: false}),
        expect.objectContaining({name: 'Count', didRender: true}),
      ]);
    });

    it('should correctly report sibling components that did not re-render', () => {
      let triggerUpdate;

      function Count() {
        const [count, setCount] = React.useState(0);
        triggerUpdate = () => setCount(c => c + 1);
        Scheduler.unstable_advanceTime(5);
        return count;
      }

      function Greeting() {
        Scheduler.unstable_advanceTime(3);
        return 'Hello';
      }

      function App() {
        Scheduler.unstable_advanceTime(1);
        return (
          <React.Fragment>
            <Count />
            <Greeting />
          </React.Fragment>
        );
      }

      utils.act(() => store.profilerStore.startProfiling());
      utils.act(() => render(<App />));

      expect(store).toMatchInlineSnapshot(`
        [root]
          ▾ <App>
              <Count>
              <Greeting>
      `);

      utils.act(() => triggerUpdate());

      utils.act(() => store.profilerStore.stopProfiling());

      const rootID = store.roots[0];
      const {chartData} = getFlamegraphChartData(rootID, 1);
      const allNodes = chartData.rows.flat();

      expect(allNodes).toEqual([
        expect.objectContaining({name: 'App', didRender: false}),
        expect.objectContaining({name: 'Greeting', didRender: false}),
        expect.objectContaining({name: 'Count', didRender: true}),
      ]);
    });
  });
});
