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

// With one permanent tree, React updates most things without creating a fiber for them.
// DevTools still has to know about everything that rendered.
describe('updates without fibers', () => {
  let React;
  let printStore;
  let Scheduler;
  let store: Store;
  let utils;
  let set;

  beforeEach(() => {
    utils = require('./utils');
    utils.beforeEachProfiling();
    store = global.store;
    store.collapseNodesByDefault = false;
    store.recordChangeDescriptions = true;
    React = require('react');
    printStore = require('react-devtools-shared/src/devtools/utils').printStore;
    Scheduler = require('scheduler');
  });

  const {render} = getVersionedRenderImplementation();

  function mount(create) {
    set = null;
    function App() {
      const [value, setValue] = React.useState(0);
      // DevTools calls this again to look at its hooks, and those don't update it.
      set = set || setValue;
      return create(value);
    }
    utils.act(() => render(<App />));
  }

  // The name of each component that rendered in the last commit, with what's recorded.
  function profile(callback) {
    utils.act(() => store.profilerStore.startProfiling());
    utils.act(callback);
    utils.act(() => store.profilerStore.stopProfiling());
    const root = store.profilerStore.getDataForRoot(store.roots[0]);
    expect(root.commitData).toHaveLength(1);
    const commit = root.commitData[0];
    const result = {};
    commit.fiberActualDurations.forEach((duration, id) => {
      const change = commit.changeDescriptions.get(id);
      result[store.getElementByID(id).displayName] = {
        actual: duration,
        self: commit.fiberSelfDurations.get(id),
        props: change.props,
        state: change.state,
        didHooksChange: change.didHooksChange,
      };
    });
    return result;
  }

  // @reactVersion >= 18.0
  it('records which components rendered, how long that took, and why', () => {
    const Leaf = ({value}) => {
      Scheduler.unstable_advanceTime(1);
      return <i>{value}</i>;
    };
    const Wrapper = ({value}) => {
      Scheduler.unstable_advanceTime(10);
      const memoized = React.useMemo(() => ({value}), [value]);
      return (
        <p>
          <b title={memoized.value}>
            <Leaf value={value} />
          </b>
        </p>
      );
    };
    class Class extends React.Component<any, any> {
      state: any = {derived: null};
      static getDerivedStateFromProps(props) {
        return {derived: props.value};
      }
      render() {
        Scheduler.unstable_advanceTime(100);
        return <u>{this.state.derived}</u>;
      }
    }
    const Same = React.memo(() => {
      Scheduler.unstable_advanceTime(1000);
      return <s>same</s>;
    });
    mount(value => (
      <div>
        <Wrapper value={value} />
        <Class value={value} />
        <Same />
      </div>
    ));
    const rendered = profile(() => set(1));
    expect(Object.keys(rendered).sort()).toEqual([
      'App',
      'Class',
      'Leaf',
      'Wrapper',
    ]);
    expect(rendered.Leaf).toEqual({
      actual: 1,
      self: 1,
      props: ['value'],
      state: null,
      didHooksChange: false,
    });
    expect(rendered.Wrapper.actual).toBe(11);
    expect(rendered.Wrapper.self).toBe(10);
    expect(rendered.Wrapper.props).toEqual(['value']);
    expect(rendered.Class.actual).toBe(100);
    expect(rendered.Class.props).toEqual(['value']);
    expect(rendered.Class.state).toEqual(['derived']);
    expect(rendered.App.actual).toBe(111);
    expect(rendered.App.self).toBe(0);
  });

  // @reactVersion >= 18.0
  it('shows components that were added and how long they took', () => {
    const Leaf = () => {
      Scheduler.unstable_advanceTime(1);
      return <i>leaf</i>;
    };
    const Added = () => {
      Scheduler.unstable_advanceTime(10);
      return (
        <b>
          <Leaf />
        </b>
      );
    };
    const Row = ({value}) => {
      Scheduler.unstable_advanceTime(100);
      return <p>{value % 2 === 1 ? <Added /> : null}</p>;
    };
    mount(value => <Row value={value} />);
    const before = printStore(store);
    expect(before).not.toContain('<Added>');
    const rendered = profile(() => set(1));
    expect(printStore(store)).toContain('<Added>');
    expect(printStore(store)).toContain('<Leaf>');
    expect(rendered.Row.actual).toBe(111);
    expect(rendered.Row.self).toBe(100);
    expect(rendered.Added.actual).toBe(11);
    expect(rendered.Added.self).toBe(10);
    expect(rendered.Leaf.actual).toBe(1);
    utils.act(() => set(2));
    expect(printStore(store)).toBe(before);
  });

  // @reactVersion >= 18.0
  it('shows elements that were added and removed', () => {
    const Leaf = () => 'leaf';
    // Elements are only shown without the filter for them.
    store.componentFilters = [];
    mount(value => (
      <section>
        <div title={value}>
          {value % 2 === 1 ? <b>added</b> : null}
          <Leaf />
        </div>
      </section>
    ));
    const before = printStore(store);
    expect(before).not.toContain('<b>');
    for (let i = 1; i < 5; i++) {
      utils.act(() => set(i));
      const after = printStore(store);
      if (i % 2 === 1) {
        expect(after).toContain('<b>');
        expect(after.indexOf('<b>')).toBeLessThan(after.indexOf('<Leaf>'));
      } else {
        expect(after).toBe(before);
      }
    }
  });
});
