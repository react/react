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
let ReactTestRenderer;
let Scheduler;
let waitForAll;
let waitFor;

describe('ReactTestRendererAsync', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactTestRenderer = require('react-test-renderer');
    Scheduler = require('scheduler');

    const InternalTestUtils = require('internal-test-utils');
    waitForAll = InternalTestUtils.waitForAll;
    waitFor = InternalTestUtils.waitFor;
  });

  it('flushAll flushes all work', async () => {
    function Foo(props) {
      return props.children;
    }
    const renderer = ReactTestRenderer.create(<Foo>Hi</Foo>, {
      unstable_isConcurrent: true,
    });

    // Before flushing, nothing has mounted.
    expect(renderer.toJSON()).toEqual(null);

    // Flush initial mount.
    await waitForAll([]);
    expect(renderer.toJSON()).toEqual('Hi');

    // Update
    renderer.update(<Foo>Bye</Foo>);
    // Not yet updated.
    expect(renderer.toJSON()).toEqual('Hi');
    // Flush update.
    await waitForAll([]);
    expect(renderer.toJSON()).toEqual('Bye');
  });

  it('flushAll returns array of yielded values', async () => {
    function Child(props) {
      Scheduler.log(props.children);
      return props.children;
    }
    function Parent(props) {
      return (
        <>
          <Child>{'A:' + props.step}</Child>
          <Child>{'B:' + props.step}</Child>
          <Child>{'C:' + props.step}</Child>
        </>
      );
    }
    const renderer = ReactTestRenderer.create(<Parent step={1} />, {
      unstable_isConcurrent: true,
    });

    await waitForAll(['A:1', 'B:1', 'C:1']);
    expect(renderer.toJSON()).toEqual(['A:1', 'B:1', 'C:1']);

    renderer.update(<Parent step={2} />);
    await waitForAll(['A:2', 'B:2', 'C:2']);
    expect(renderer.toJSON()).toEqual(['A:2', 'B:2', 'C:2']);
  });

  it('flushThrough flushes until the expected values is yielded', async () => {
    function Child(props) {
      Scheduler.log(props.children);
      return props.children;
    }
    function Parent(props) {
      return (
        <>
          <Child>{'A:' + props.step}</Child>
          <Child>{'B:' + props.step}</Child>
          <Child>{'C:' + props.step}</Child>
        </>
      );
    }

    let renderer;
    React.startTransition(() => {
      renderer = ReactTestRenderer.create(<Parent step={1} />, {
        unstable_isConcurrent: true,
      });
    });

    // Flush the first two siblings
    await waitFor(['A:1', 'B:1']);
    // Did not commit yet.
    expect(renderer.toJSON()).toEqual(null);

    // Flush the remaining work
    await waitForAll(['C:1']);
    expect(renderer.toJSON()).toEqual(['A:1', 'B:1', 'C:1']);
  });

  it('supports high priority interruptions', async () => {
    function Child(props) {
      Scheduler.log(props.children);
      return props.children;
    }

    class Example extends React.Component {
      componentDidMount() {
        expect(this.props.step).toEqual(2);
      }
      componentDidUpdate() {
        throw Error('Unexpected update');
      }
      render() {
        return (
          <>
            <Child>{'A:' + this.props.step}</Child>
            <Child>{'B:' + this.props.step}</Child>
          </>
        );
      }
    }

    let renderer;
    React.startTransition(() => {
      renderer = ReactTestRenderer.create(<Example step={1} />, {
        unstable_isConcurrent: true,
      });
    });

    // Flush the some of the changes, but don't commit
    await waitFor(['A:1']);
    expect(renderer.toJSON()).toEqual(null);

    // Interrupt with higher priority properties
    renderer.unstable_flushSync(() => {
      renderer.update(<Example step={2} />);
    });

    // Only the higher priority properties have been committed
    expect(renderer.toJSON()).toEqual(['A:2', 'B:2']);
  });

  it('does not move what was in an unfinished parent after an interruption', async () => {
    // This renderer doesn't set canMoveInitialChildren, so when a parent is
    // created again, everything in it is too.
    const Row = React.memo(function Row({text}) {
      Scheduler.log(text);
      return text;
    });
    let setApp;
    function App() {
      const [app, _setApp] = React.useState({input: '', page: 0});
      setApp = _setApp;
      return (
        <>
          {`[${app.input}]`}
          {app.page === 1 && (
            <>
              <div>
                <Row text="A" />
              </div>
              <div>
                <Row text="B" />
                <Row text="C" />
              </div>
            </>
          )}
        </>
      );
    }
    const root = ReactTestRenderer.create(<App />, {
      unstable_isConcurrent: true,
    });
    await waitForAll([]);
    React.startTransition(() => setApp(app => ({...app, page: 1})));
    await waitFor(['A', 'B']);
    root.unstable_flushSync(() => setApp(app => ({...app, input: 'x'})));
    await waitForAll(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['A', 'C']
        : ['A', 'B', 'C'],
    );
    const [input, first, second] = root.toJSON();
    expect(input).toBe('[x]');
    expect(first.children).toEqual(['A']);
    expect(second.children).toEqual(['B', 'C']);
  });

  it('updates text that is the only child of an element', async () => {
    // In this renderer, it isn't a property of the element.
    let setCount;
    function App() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <div>
          <b>{'count ' + count}</b>
          <i>{count}</i>
        </div>
      );
    }
    const root = ReactTestRenderer.create(<App />, {
      unstable_isConcurrent: true,
    });
    await waitForAll([]);
    setCount(1);
    await waitForAll([]);
    const [b, i] = root.toJSON().children;
    expect(b.children).toEqual(['count 1']);
    expect(i.children).toEqual(['1']);
  });

  it('finds everything on the screen while effects run', async () => {
    let root = null;
    let setCount;
    const seen = [];
    const texts = tree =>
      typeof tree === 'string'
        ? [tree]
        : (Array.isArray(tree) ? tree : [tree.rendered]).flatMap(texts);
    function Counter() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      React.useLayoutEffect(() => {
        if (root !== null) {
          seen.push({
            elements: root.root.findAllByType('i').map(i => i.children),
            tree: texts(root.toTree()),
          });
        }
      });
      return <i>{'count ' + count}</i>;
    }
    function App() {
      return (
        <div>
          <i>before</i>
          <Counter />
          <i>after</i>
        </div>
      );
    }
    root = ReactTestRenderer.create(<App />, {unstable_isConcurrent: true});
    await waitForAll([]);
    const before = root.root.findAllByType('i');
    seen.length = 0;
    setCount(1);
    await waitForAll([]);
    expect(seen).toEqual([
      {
        elements: [['before'], ['count 1'], ['after']],
        tree: ['before', 'count 1', 'after'],
      },
    ]);
    const after = root.root.findAllByType('i');
    expect(after.length).toBe(3);
    after.forEach((instance, i) => expect(instance).toBe(before[i]));
  });
});
