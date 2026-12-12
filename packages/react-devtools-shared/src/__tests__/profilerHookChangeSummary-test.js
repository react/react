/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Historical store changes have no stable Hook index. Only numbered
// Hooks can be matched against the tree inspected after profiling.

import typeof ReactTestRenderer from 'react-test-renderer';
import type {FrontendBridge} from 'react-devtools-shared/src/bridge';
import type Store from 'react-devtools-shared/src/devtools/store';

import {getVersionedRenderImplementation} from './utils';

describe('HookChangeSummary', () => {
  let React;
  let TestRenderer: ReactTestRenderer;
  let bridge: FrontendBridge;
  let store: Store;
  let utils;

  let BridgeContext;
  let HookChangeSummary;
  let InspectedElementContextController;
  let SettingsContextController;
  let StoreContext;
  let TreeContextController;

  let testRendererInstance;

  global.IS_REACT_ACT_ENVIRONMENT = true;

  beforeEach(() => {
    utils = require('./utils');
    utils.beforeEachProfiling();

    bridge = global.bridge;
    store = global.store;
    store.collapseNodesByDefault = false;
    store.recordChangeDescriptions = true;

    React = require('react');
    TestRenderer = utils.requireTestRenderer();

    BridgeContext =
      require('react-devtools-shared/src/devtools/views/context').BridgeContext;
    HookChangeSummary =
      require('react-devtools-shared/src/devtools/views/Profiler/HookChangeSummary').default;
    InspectedElementContextController =
      require('react-devtools-shared/src/devtools/views/Components/InspectedElementContext').InspectedElementContextController;
    SettingsContextController =
      require('react-devtools-shared/src/devtools/views/Settings/SettingsContext').SettingsContextController;
    StoreContext =
      require('react-devtools-shared/src/devtools/views/context').StoreContext;
    TreeContextController =
      require('react-devtools-shared/src/devtools/views/Components/TreeContext').TreeContextController;

    // The toggle that parses hook names has a tooltip, which warns when its
    // styles aren't loaded.
    document.body.style.setProperty('--reach-tooltip', '1');

    utils.act(() => {
      testRendererInstance = TestRenderer.create(null, {
        unstable_isConcurrent: true,
      });
    });
  });

  const {render} = getVersionedRenderImplementation();

  // Returns the change description of the only component that rendered in
  // each commit, and the component's id.
  function getChangeDescriptions() {
    const rootID = store.roots[0];
    return store.profilerStore
      .getDataForRoot(rootID)
      .commitData.map(commitData => {
        const entries = Array.from(commitData.changeDescriptions.entries());
        expect(entries).toHaveLength(1);
        return entries[0];
      });
  }

  function getText(node): string {
    if (node == null || typeof node === 'boolean') {
      return '';
    }
    if (typeof node === 'string') {
      return node;
    }
    if (Array.isArray(node)) {
      return node.map(getText).join('');
    }
    return getText(node.children);
  }

  // The summary as lines: the heading, then one line per hook in the list,
  // indented by depth.
  function getLines(node, depth: number = 0, lines: Array<string> = []) {
    if (node == null || typeof node === 'boolean') {
      return lines;
    }
    if (typeof node === 'string') {
      lines.push(node);
      return lines;
    }
    if (Array.isArray(node)) {
      node.forEach(child => getLines(child, depth, lines));
      return lines;
    }
    if (node.type === 'li') {
      const children = node.children || [];
      const text = children
        .filter(child => child.type === 'span')
        .map(getText)
        .join(' ');
      lines.push('  '.repeat(depth) + text);
      children
        .filter(child => child.type !== 'span')
        .forEach(child => getLines(child, depth + 1, lines));
      return lines;
    }
    if (node.type === 'button') {
      // The toggle that parses hook names.
      return lines;
    }
    return getLines(node.children, depth, lines);
  }

  async function renderSummary(
    [fiberID, changeDescription],
    displayMode = 'detailed',
  ) {
    await utils.actAsync(() => {
      testRendererInstance.update(
        <BridgeContext.Provider value={bridge}>
          <StoreContext.Provider value={store}>
            <SettingsContextController>
              <TreeContextController defaultInspectedElementID={fiberID}>
                <InspectedElementContextController>
                  <React.Suspense fallback={null}>
                    <HookChangeSummary
                      fiberID={fiberID}
                      hooks={changeDescription.hooks}
                      storeCount={changeDescription.storeCount}
                      state={changeDescription.state}
                      displayMode={displayMode}
                    />
                  </React.Suspense>
                </InspectedElementContextController>
              </TreeContextController>
            </SettingsContextController>
          </StoreContext.Provider>
        </BridgeContext.Provider>,
      );
    }, false);
    return testRendererInstance.toJSON();
  }

  // @reactVersion >= 19.3
  it('names the state hook that changed after a context and a store', async () => {
    const Context = React.createContext(0);
    const source = React.unstable_createStore(0);
    let setState = null;
    function Component() {
      React.useContext(Context);
      React.use(source);
      let state;
      [state, setState] = React.useState('a');
      return state;
    }

    await utils.actAsync(() => render(<Component />));
    // inspectHooks() re-runs the component with a mock dispatcher, which
    // overwrites setState, so read it before profiling starts.
    const realSetState = setState;

    utils.act(() => store.profilerStore.startProfiling());
    utils.act(() => realSetState('b'));
    utils.act(() => store.profilerStore.stopProfiling());

    const [description] = getChangeDescriptions();
    expect(getLines(await renderSummary(description))).toEqual([
      '• Hook changed:',
      '1 State',
    ]);
    expect(getText(await renderSummary(description, 'compact'))).toBe(
      '• Hook 1 changed',
    );
  });

  // @reactVersion >= 19.3
  it('distinguishes a store change from a state Hook change', async () => {
    const countStore = React.unstable_createStore(1);
    let setState = null;
    function Component() {
      const count = React.use(countStore);
      let state;
      [state, setState] = React.useState('a');
      return state + count;
    }

    await utils.actAsync(() => render(<Component />));
    const realSetState = setState;

    utils.act(() => store.profilerStore.startProfiling());
    utils.act(() => countStore.update(2));
    utils.act(() => realSetState('b'));
    utils.act(() => store.profilerStore.stopProfiling());

    const [storeChange, stateChange] = getChangeDescriptions();
    expect(getLines(await renderSummary(storeChange))).toEqual([
      '• Store changed',
    ]);
    expect(getText(await renderSummary(storeChange, 'compact'))).toBe(
      '• Store changed',
    );
    expect(getLines(await renderSummary(stateChange))).toEqual([
      '• Hook changed:',
      '1 State',
    ]);
  });

  // @reactVersion >= 19.3
  it('does not attribute a past change to a different conditional store', async () => {
    const a = React.unstable_createStore(1);
    const b = React.unstable_createStore(2);
    function useFirst() {
      return React.use(a);
    }
    function useSecond() {
      return React.use(b);
    }
    function Component({first}) {
      return first ? useFirst() : useSecond();
    }
    await utils.actAsync(() => render(<Component first={true} />));
    utils.act(() => store.profilerStore.startProfiling());
    utils.act(() => a.update(3));
    utils.act(() => store.profilerStore.stopProfiling());
    const [change] = getChangeDescriptions();
    await utils.actAsync(() => render(<Component first={false} />));
    expect(getText(await renderSummary(change))).toBe('• Store changed');
  });

  // @reactVersion >= 19.3
  it('does not attribute a past change to another Hook reading the same store', async () => {
    const source = React.unstable_createStore(0);
    function useFirst(enabled) {
      return enabled ? React.use(source) : null;
    }
    function useSecond(enabled) {
      return enabled ? React.use(source) : null;
    }
    function Component({first}) {
      const a = useFirst(first);
      const b = useSecond(!first);
      return a ?? b;
    }
    await utils.actAsync(() => render(<Component first={true} />));
    utils.act(() => store.profilerStore.startProfiling());
    utils.act(() => source.update(1));
    utils.act(() => store.profilerStore.stopProfiling());
    const [change] = getChangeDescriptions();
    await utils.actAsync(() => render(<Component first={false} />));
    expect(getText(await renderSummary(change))).toBe('• Store changed');
  });

  // @reactVersion >= 19.3
  it('reports a store change inside a custom Hook', async () => {
    const countStore = React.unstable_createStore(1);
    function useCount() {
      return React.use(countStore);
    }
    let setState = null;
    function Component() {
      let state;
      [state, setState] = React.useState('a');
      return state + useCount();
    }

    await utils.actAsync(() => render(<Component />));
    const realSetState = setState;

    utils.act(() => store.profilerStore.startProfiling());
    utils.act(() => countStore.update(2));
    utils.act(() => realSetState('b'));
    utils.act(() => store.profilerStore.stopProfiling());

    const [storeChange, stateChange] = getChangeDescriptions();
    expect(getLines(await renderSummary(storeChange))).toEqual([
      '• Store changed',
    ]);
    expect(getLines(await renderSummary(stateChange))).toEqual([
      '• Hook changed:',
      '1 State',
    ]);
  });

  // @reactVersion >= 19.3
  it('reports distinct stores alongside a numbered Hook', async () => {
    const a = React.unstable_createStore(0);
    const b = React.unstable_createStore(0);
    let update;
    function Component() {
      const sum = React.use(a) + React.use(b) + React.use(a);
      const [value, setValue] = React.useState(0);
      update = setValue;
      return sum + value;
    }
    await utils.actAsync(() => render(<Component />));
    const set = update;
    utils.act(() => store.profilerStore.startProfiling());
    utils.act(() => a.update(1));
    utils.act(() =>
      React.startTransition(() => {
        set(2);
        a.update(2);
        b.update(2);
      }),
    );
    utils.act(() => store.profilerStore.stopProfiling());

    const [one, both] = getChangeDescriptions();
    expect(getText(await renderSummary(one))).toBe('• Store changed');
    expect(getLines(await renderSummary(both))).toEqual([
      '• Hook changed:',
      '1 State',
      '• Stores changed',
    ]);
  });
});
