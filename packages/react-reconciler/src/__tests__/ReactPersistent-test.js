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
let ReactNoopPersistent;

let act;
let waitForAll;
let waitFor;
let Scheduler;
let assertLog;

describe('ReactPersistent', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoopPersistent = require('react-noop-renderer/persistent');
    Scheduler = require('scheduler');
    ({act, waitForAll, waitFor, assertLog} = require('internal-test-utils'));
  });

  // Inlined from shared folder so we can run this test on a bundle.
  function createPortal(children, containerInfo, implementation, key) {
    return {
      $$typeof: Symbol.for('react.portal'),
      key: key == null ? null : String(key),
      children,
      containerInfo,
      implementation,
    };
  }

  function render(element) {
    ReactNoopPersistent.render(element);
  }

  function div(...children) {
    children = children.map(c =>
      typeof c === 'string' ? {text: c, hidden: false} : c,
    );
    return {type: 'div', children, prop: undefined, hidden: false};
  }

  function span(prop) {
    return {type: 'span', children: [], prop, hidden: false};
  }

  // For persistent renderers we have to mix deep equality and reference equality checks
  //  for which we need the actual children.
  //  None of the tests are gated and the underlying implementation is rarely touch
  //  so it's unlikely we deal with failing `toEqual` checks which cause bad performance.
  function dangerouslyGetChildren() {
    return ReactNoopPersistent.dangerouslyGetChildren();
  }

  it('can update child nodes of a host instance', async () => {
    function Bar(props) {
      return <span>{props.text}</span>;
    }

    function Foo(props) {
      return (
        <div>
          <Bar text={props.text} />
          {props.text === 'World' ? <Bar text={props.text} /> : null}
        </div>
      );
    }

    render(<Foo text="Hello" />);
    await waitForAll([]);
    const originalChildren = dangerouslyGetChildren();
    expect(originalChildren).toEqual([div(span())]);

    render(<Foo text="World" />);
    await waitForAll([]);
    const newChildren = dangerouslyGetChildren();
    expect(newChildren).toEqual([div(span(), span())]);

    expect(originalChildren).toEqual([div(span())]);
  });

  it('can reuse child nodes between updates', async () => {
    function Baz(props) {
      return <span prop={props.text} />;
    }
    class Bar extends React.Component {
      shouldComponentUpdate(newProps) {
        return false;
      }
      render() {
        return <Baz text={this.props.text} />;
      }
    }
    function Foo(props) {
      return (
        <div>
          <Bar text={props.text} />
          {props.text === 'World' ? <Bar text={props.text} /> : null}
        </div>
      );
    }

    render(<Foo text="Hello" />);
    await waitForAll([]);
    const originalChildren = dangerouslyGetChildren();
    expect(originalChildren).toEqual([div(span('Hello'))]);

    render(<Foo text="World" />);
    await waitForAll([]);
    const newChildren = dangerouslyGetChildren();
    expect(newChildren).toEqual([div(span('Hello'), span('World'))]);

    expect(originalChildren).toEqual([div(span('Hello'))]);

    // Reused node should have reference equality
    expect(newChildren[0].children[0]).toBe(originalChildren[0].children[0]);
  });

  it('can update child text nodes', async () => {
    function Foo(props) {
      return (
        <div>
          {props.text}
          <span />
        </div>
      );
    }

    render(<Foo text="Hello" />);
    await waitForAll([]);
    const originalChildren = dangerouslyGetChildren();
    expect(originalChildren).toEqual([div('Hello', span())]);

    render(<Foo text="World" />);
    await waitForAll([]);
    const newChildren = dangerouslyGetChildren();
    expect(newChildren).toEqual([div('World', span())]);

    expect(originalChildren).toEqual([div('Hello', span())]);
  });

  it('clones text instances when their text changes', async () => {
    function Foo(props) {
      return (
        <div>
          {props.text}
          <span />
        </div>
      );
    }

    render(<Foo text="Hello" />);
    await waitForAll([]);
    const originalChildren = dangerouslyGetChildren();
    const originalText = originalChildren[0].children[0];

    render(<Foo text="World" />);
    await waitForAll([]);
    const newChildren = dangerouslyGetChildren();
    const newText = newChildren[0].children[0];
    expect(newChildren).toEqual([div('World', span())]);

    // A new text instance that keeps the identity of the original one.
    expect(newText).not.toBe(originalText);
    expect(newText.id).toBe(originalText.id);
    expect(originalText.text).toBe('Hello');
  });

  it('keeps the host context when cloning text instances', async () => {
    const root = ReactNoopPersistent.createRoot();
    await act(() => {
      root.render(
        <uppercase>
          {'hello'}
          {'!'}
        </uppercase>,
      );
    });
    expect(root.getChildrenAsJSX()).toEqual(<uppercase>HELLO!</uppercase>);

    await act(() => {
      root.render(
        <uppercase>
          {'world'}
          {'!'}
        </uppercase>,
      );
    });
    expect(root.getChildrenAsJSX()).toEqual(<uppercase>WORLD!</uppercase>);
  });

  it('only clones the text instance whose text changes', async () => {
    const root = ReactNoopPersistent.createRoot();
    await act(() => {
      root.render(
        <div>
          {'A'}
          {'B'}
        </div>,
      );
    });
    const [originalA, originalB] = root.getChildren()[0].children;

    await act(() => {
      root.render(
        <div>
          {'A'}
          {'C'}
        </div>,
      );
    });
    const [newA, newC] = root.getChildren()[0].children;
    expect(newA).toBe(originalA);
    expect(newC).not.toBe(originalB);
    expect(newC.id).toBe(originalB.id);
    expect(newC.text).toBe('C');
  });

  it('updates text that is hidden by an Activity', async () => {
    const {Activity} = React;
    const root = ReactNoopPersistent.createRoot();
    function App({mode, text}) {
      return (
        <div>
          <Activity mode={mode}>{text}</Activity>
        </div>
      );
    }
    function getText() {
      const {text, hidden} = root.getChildren()[0].children[0];
      return {text, hidden};
    }

    await act(() => {
      root.render(<App mode="visible" text="A" />);
    });
    expect(getText()).toEqual({text: 'A', hidden: false});
    const {id} = root.getChildren()[0].children[0];

    await act(() => {
      root.render(<App mode="hidden" text="A" />);
    });
    expect(getText()).toEqual({text: 'A', hidden: true});

    await act(() => {
      root.render(<App mode="hidden" text="B" />);
    });
    expect(getText()).toEqual({text: 'B', hidden: true});

    await act(() => {
      root.render(<App mode="visible" text="C" />);
    });
    expect(getText()).toEqual({text: 'C', hidden: false});
    expect(root.getChildren()[0].children[0].id).toBe(id);
  });

  it('leaves the committed text instance alone when a render is interrupted', async () => {
    const root = ReactNoopPersistent.createRoot();
    function Text({text}) {
      Scheduler.log(text);
      return text;
    }
    function App({text}) {
      return (
        <div>
          <Text text={text} />
          <Text text={'(' + text + ')'} />
        </div>
      );
    }

    await act(() => {
      root.render(<App text="A" />);
    });
    assertLog(['A', '(A)']);
    const committedText = root.getChildren()[0].children[0];

    ReactNoopPersistent.startTrackingHostCounters();
    React.startTransition(() => {
      root.render(<App text="B" />);
    });
    await waitFor(['B', '(B)']);
    // The first text instance was cloned, but the render hasn't committed.
    expect(ReactNoopPersistent.stopTrackingHostCounters()).toEqual({
      hostCloneCounter: 1,
    });
    expect(root.getChildrenAsJSX()).toEqual(<div>A(A)</div>);
    expect(committedText.text).toBe('A');

    await act(() => {
      ReactNoopPersistent.flushSync(() => {
        root.render(<App text="C" />);
      });
    });
    assertLog(['C', '(C)']);
    expect(root.getChildrenAsJSX()).toEqual(<div>C(C)</div>);
    expect(committedText.text).toBe('A');
  });

  it('supports portals', async () => {
    function Parent(props) {
      return <div>{props.children}</div>;
    }

    function BailoutSpan() {
      return <span />;
    }

    class BailoutTest extends React.Component {
      shouldComponentUpdate() {
        return false;
      }
      render() {
        return <BailoutSpan />;
      }
    }

    function Child(props) {
      return (
        <div>
          <BailoutTest />
          {props.children}
        </div>
      );
    }
    const portalContainer = {rootID: 'persistent-portal-test', children: []};
    const emptyPortalChildSet = portalContainer.children;
    render(<Parent>{createPortal(<Child />, portalContainer, null)}</Parent>);
    await waitForAll([]);

    expect(emptyPortalChildSet).toEqual([]);

    const originalChildren = dangerouslyGetChildren();
    expect(originalChildren).toEqual([div()]);
    const originalPortalChildren = portalContainer.children;
    expect(originalPortalChildren).toEqual([div(span())]);

    render(
      <Parent>
        {createPortal(<Child>Hello {'World'}</Child>, portalContainer, null)}
      </Parent>,
    );
    await waitForAll([]);

    const newChildren = dangerouslyGetChildren();
    expect(newChildren).toEqual([div()]);
    const newPortalChildren = portalContainer.children;
    expect(newPortalChildren).toEqual([div(span(), 'Hello ', 'World')]);

    expect(originalChildren).toEqual([div()]);
    expect(originalPortalChildren).toEqual([div(span())]);

    // Reused portal children should have reference equality
    expect(newPortalChildren[0].children[0]).toBe(
      originalPortalChildren[0].children[0],
    );

    // Deleting the Portal, should clear its children
    render(<Parent />);
    await waitForAll([]);

    const clearedPortalChildren = portalContainer.children;
    expect(clearedPortalChildren).toEqual([]);

    // The original is unchanged.
    expect(newPortalChildren).toEqual([div(span(), 'Hello ', 'World')]);
  });

  it('remove children', async () => {
    function Wrapper({children}) {
      return children;
    }

    const root = ReactNoopPersistent.createRoot();
    await act(() => {
      root.render(
        <Wrapper>
          <inner />
        </Wrapper>,
      );
    });
    expect(root.getChildrenAsJSX()).toEqual(<inner />);

    await act(() => {
      root.render(<Wrapper />);
    });
    expect(root.getChildrenAsJSX()).toEqual(null);
  });
});
