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
let act;
let useGlobalState;
let useGlobalSelector;

describe('useGlobalState and useGlobalSelector', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    ({act} = require('internal-test-utils'));
    useGlobalState = React.useGlobalState;
    useGlobalSelector = React.useGlobalSelector;
  });

  it('merges root state updates and notifies subscribers', async () => {
    let setRoot;
    let observed;

    function Writer() {
      const [root, set] = useGlobalState('state');
      setRoot = set;
      return root.count !== undefined ? String(root.count) : 'empty';
    }

    function Reader() {
      observed = useGlobalSelector('state.count');
      return observed !== undefined ? String(observed) : 'none';
    }

    await act(() => {
      ReactNoop.render(
        <>
          <Writer />
          <Reader />
        </>,
      );
    });
    expect(observed).toBeUndefined();

    await act(() => {
      setRoot({count: 1, name: 'alice'});
      return Promise.resolve();
    });
    expect(observed).toBe(1);
  });

  it('initializes slice value once via useGlobalState second argument', async () => {
    let value;
    let setValue;

    function App() {
      const [v, set] = useGlobalState('state.greeting', 'hello');
      value = v;
      setValue = set;
      return null;
    }

    await act(() => {
      ReactNoop.render(<App />);
      return Promise.resolve();
    });
    expect(value).toBe('hello');

    await act(() => {
      setValue('updated');
      return Promise.resolve();
    });
    expect(value).toBe('updated');
  });

  it('updates nested dot and bracket paths immutably without notifying siblings', async () => {
    let setRoot;
    let setCity;
    let setFirstTitle;
    let userSnapshot;
    let siblingRenders = 0;

    function Setup() {
      setRoot = useGlobalState('state')[1];
      setCity = useGlobalState('state.user.address.city')[1];
      setFirstTitle = useGlobalState('state.items[0].title')[1];
      return null;
    }

    function UserReader() {
      userSnapshot = useGlobalSelector('state.user');
      return null;
    }

    function SiblingReader() {
      siblingRenders++;
      useGlobalSelector('state.other');
      return null;
    }

    await act(() => {
      ReactNoop.render(
        <>
          <Setup />
          <UserReader />
          <SiblingReader />
        </>,
      );
    });

    await act(() => {
      setRoot({
        user: {address: {city: 'NYC'}},
        items: [{title: 'first'}],
        other: 'untouched',
      });
      return Promise.resolve();
    });

    const prevUser = userSnapshot;
    const prevAddress = userSnapshot.address;
    const rendersAfterInit = siblingRenders;

    await act(() => {
      setCity('SF');
      return Promise.resolve();
    });

    expect(userSnapshot).not.toBe(prevUser);
    expect(userSnapshot.address).not.toBe(prevAddress);
    expect(userSnapshot.address.city).toBe('SF');
    expect(prevAddress.city).toBe('NYC');
    expect(siblingRenders).toBe(rendersAfterInit);

    let firstTitle;
    function ItemReader() {
      firstTitle = useGlobalSelector('state.items[0].title');
      return null;
    }

    await act(() => {
      ReactNoop.render(
        <>
          <Setup />
          <ItemReader />
        </>,
      );
    });
    expect(firstTitle).toBe('first');

    await act(() => {
      setFirstTitle('renamed');
      return Promise.resolve();
    });
    expect(firstTitle).toBe('renamed');
  });

  it('supports function selectors and returns undefined when selector throws', async () => {
    let setRoot;
    let total;
    let broken;

    function App() {
      setRoot = useGlobalState('state')[1];
      total = useGlobalSelector(s => (s.a || 0) + (s.b || 0));
      broken = useGlobalSelector(s => s.doesNotExist.deep);
      return null;
    }

    await act(() => {
      ReactNoop.render(<App />);
    });
    expect(total).toBe(0);
    expect(broken).toBeUndefined();

    await act(() => {
      setRoot({a: 2, b: 3});
      return Promise.resolve();
    });
    expect(total).toBe(5);
    expect(broken).toBeUndefined();
  });

  it('throws when updating a nested path whose parent does not exist', async () => {
    let setMissing;

    function App() {
      setMissing = useGlobalState('state.missing.leaf')[1];
      return null;
    }

    await act(() => {
      ReactNoop.render(<App />);
    });

    expect(() => setMissing('x')).toThrow('state.missing not found');
  });
});
