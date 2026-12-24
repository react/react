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
let ReactDOMClient;
let act;
let Fragment;
let container;

// With two fibers per node, a reference to a fiber can be to the one that isn't
// current. These cases used to read the wrong one after every other render.
describe('ReactDOMPermanentTree', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    ({act} = require('internal-test-utils'));
    Fragment = React.Fragment;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  function isContained(fragment, node) {
    return (
      (fragment.compareDocumentPosition(node) &
        Node.DOCUMENT_POSITION_CONTAINED_BY) !==
      0
    );
  }

  // https://github.com/react/react/issues/37610
  it('compares a fragment with its siblings the same way after every render', async () => {
    const fragmentRef = React.createRef();
    function App({count}) {
      return (
        <div>
          <p id="before" />
          <Fragment ref={fragmentRef}>
            <p>child</p>
          </Fragment>
          <p id="after" />
          <pre>{count}</pre>
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    const positions = [];
    for (let count = 0; count < 4; count++) {
      await act(() => root.render(<App count={count} />));
      positions.push([
        fragmentRef.current.compareDocumentPosition(
          document.getElementById('before'),
        ),
        fragmentRef.current.compareDocumentPosition(
          document.getElementById('after'),
        ),
      ]);
    }
    const expected = [
      Node.DOCUMENT_POSITION_PRECEDING,
      Node.DOCUMENT_POSITION_FOLLOWING,
    ];
    expect(positions).toEqual([expected, expected, expected, expected]);
  });

  // https://github.com/react/react/issues/38252
  describe('when a commit did not change anything in a fragment', () => {
    const never = new Promise(() => {});
    function Suspends() {
      return React.use(never);
    }

    async function suspendAfterQuietCommit(Content) {
      const fragmentRef = React.createRef();
      let setCount;
      let setChanged;
      function App() {
        const [count, _setCount] = React.useState(0);
        const [changed, _setChanged] = React.useState(false);
        setCount = _setCount;
        setChanged = _setChanged;
        return (
          <main data-count={count}>
            <Fragment ref={fragmentRef}>
              <Content changed={changed} />
            </Fragment>
          </main>
        );
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      await act(() => setCount(1));
      const html = container.innerHTML;
      await act(() => React.startTransition(() => setChanged(true)));
      // Nothing was committed.
      expect(container.innerHTML).toBe(html);
      return fragmentRef.current;
    }

    // @gate enablePermanentTree
    it('does not find what a suspended transition would add', async () => {
      const fragment = await suspendAfterQuietCommit(
        React.memo(({changed}) =>
          changed ? (
            <>
              <div>
                <Suspends />
              </div>
              <p id="kept" />
            </>
          ) : (
            <p id="kept" />
          ),
        ),
      );
      const kept = document.getElementById('kept');
      expect(isContained(fragment, kept)).toBe(true);
      const onClick = jest.fn();
      fragment.addEventListener('click', onClick);
      kept.click();
      expect(onClick).toHaveBeenCalledTimes(1);
      fragment.removeEventListener('click', onClick);
      kept.click();
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    // @gate enablePermanentTree
    it('still finds what a suspended transition would remove', async () => {
      const fragment = await suspendAfterQuietCommit(
        React.memo(({changed}) =>
          changed ? (
            <>
              <p key="last" />
              <Suspends />
            </>
          ) : (
            <>
              <p key="first" id="first" />
              <p key="last" />
            </>
          ),
        ),
      );
      expect(isContained(fragment, document.getElementById('first'))).toBe(
        true,
      );
    });

    // @gate enablePermanentTree
    it('reads what is on the screen in getSnapshotBeforeUpdate', async () => {
      function Throws() {
        throw new Error('Oops');
      }
      const Content = React.memo(({failing}) =>
        failing ? (
          <>
            <div>
              <Throws />
            </div>
            <p id="kept" />
          </>
        ) : (
          <p id="kept" />
        ),
      );
      let fragment;
      const snapshots = [];
      class Boundary extends React.Component {
        state = {failed: false};
        static getDerivedStateFromError() {
          return {failed: true};
        }
        attach = instance => {
          if (instance !== null) {
            fragment = instance;
          }
        };
        getSnapshotBeforeUpdate(prevProps, prevState) {
          if (!prevState.failed && this.state.failed) {
            snapshots.push(
              isContained(fragment, document.getElementById('kept')),
            );
          }
          return null;
        }
        componentDidUpdate() {}
        render() {
          return this.state.failed ? (
            <p>failed</p>
          ) : (
            <Fragment ref={this.attach}>{this.props.children}</Fragment>
          );
        }
      }
      function App({count, failing}) {
        return (
          <main data-count={count}>
            <Boundary>
              <Content failing={failing} />
            </Boundary>
          </main>
        );
      }
      const root = ReactDOMClient.createRoot(container, {
        onCaughtError() {},
      });
      await act(() => root.render(<App count={0} failing={false} />));
      await act(() => root.render(<App count={1} failing={false} />));
      await act(() => root.render(<App count={1} failing={true} />));
      expect(container.textContent).toBe('failed');
      expect(snapshots).toEqual([true]);
    });
  });
});
