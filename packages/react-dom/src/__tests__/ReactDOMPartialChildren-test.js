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
let ReactDOM;
let ReactDOMClient;
let act;

// While a commit runs its layout effects, only the children that changed are in
// the tree it committed. What looks at the children has to find the others too.
describe('ReactDOMPartialChildren', () => {
  let container;
  let setText;
  let setShown;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ({act} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  function Changes({name}) {
    const [text, _setText] = React.useState(name);
    const [shown, _setShown] = React.useState(false);
    setText = _setText;
    setShown = _setShown;
    return (
      <>
        <b>{text}</b>
        {shown ? <u>new</u> : null}
      </>
    );
  }

  it('finds the first DOM node in a layout effect if that did not change', async () => {
    const {findDOMNode} =
      ReactDOM.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const found = [];
    class Parent extends React.Component {
      componentDidMount() {
        this.componentDidUpdate();
      }
      componentDidUpdate() {
        found.push(findDOMNode(this).outerHTML);
      }
      render() {
        return (
          <>
            <i>first</i>
            <Changes name="second" key="changes" />
          </>
        );
      }
    }
    function EffectOfChild() {
      const [count, setCount] = React.useState(0);
      setText = setCount;
      React.useLayoutEffect(() => {
        if (count > 0) {
          found.push(findDOMNode(parentRef.current).outerHTML);
        }
      });
      return <b>{count}</b>;
    }
    const parentRef = React.createRef();
    class ParentOfEffect extends React.Component {
      render() {
        return (
          <>
            <i>first</i>
            <EffectOfChild />
          </>
        );
      }
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<Parent />));
    await act(() => root.render(<Parent again={true} />));
    await act(() => root.render(<ParentOfEffect ref={parentRef} />));
    await act(() => setText(1));
    expect(found).toEqual(['<i>first</i>', '<i>first</i>', '<i>first</i>']);
  });

  it('includes everything in a fragment ref that a layout effect uses', async () => {
    const seen = [];
    const fragmentRef = React.createRef();
    Element.prototype.getClientRects = function () {
      return [this.textContent];
    };
    function Observer() {
      React.useLayoutEffect(() => {
        seen.push(fragmentRef.current.getClientRects().join());
      });
      return null;
    }
    let setCount;
    function Count() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <>
          <b>{count}</b>
          <Observer />
        </>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <React.Fragment ref={fragmentRef}>
            <i>before</i>
            <Count />
            <Changes name="text" />
            <i>after</i>
          </React.Fragment>
        </div>,
      ),
    );
    await act(() => setCount(1));
    await act(() => {
      setCount(2);
      setText('changed');
      setShown(true);
    });
    expect(seen).toEqual([
      'before,0,text,after',
      'before,1,text,after',
      'before,2,changed,new,after',
    ]);
  });

  it('shows a suspended tree again that is in a portal', async () => {
    const pending = new Map();
    const resolved = new Set();
    const steps = [];
    function AsyncStep({text}) {
      if (!resolved.has(text)) {
        if (!pending.has(text)) {
          let resolve;
          const promise = new Promise(r => (resolve = r));
          promise.resolve = () => {
            resolved.add(text);
            resolve();
          };
          pending.set(text, promise);
        }
        throw pending.get(text);
      }
      return null;
    }
    class Child extends React.Component {
      state = {step: 1};
      componentDidMount() {
        steps[this.props.id] = () => this.setState(s => ({step: s.step + 1}));
      }
      render() {
        return (
          <>
            <React.Suspense fallback={<div>fallback</div>}>
              <div>
                <AsyncStep text={this.state.step + '+' + this.props.id} />
                {this.props.children}
              </div>
            </React.Suspense>
            <button>Hide</button>
          </>
        );
      }
    }
    class Tree extends React.Component {
      container = React.createRef(null);
      componentDidMount() {
        this.setState({});
      }
      render() {
        return (
          <>
            <div ref={this.container} />
            <div>
              {this.container.current !== null
                ? ReactDOM.createPortal(
                    <>
                      <Child id={this.props.id}>{this.props.children}</Child>
                      <button>Remove</button>
                    </>,
                    this.container.current,
                  )
                : null}
            </div>
          </>
        );
      }
    }
    async function resolveAll() {
      await act(async () => {
        pending.forEach(promise => promise.resolve());
        await null;
      });
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <>
          <Tree id={0}>one</Tree>
          <Tree id={1}>two</Tree>
        </>,
      ),
    );
    await resolveAll();
    const text = 'oneHideRemovetwoHideRemove';
    expect(container.textContent).toBe(text);
    for (let i = 0; i < 3; i++) {
      await act(() => ReactDOM.flushSync(() => steps[0]()));
      await act(() => ReactDOM.flushSync(() => steps[1]()));
      await resolveAll();
      expect(container.textContent).toBe(text);
    }
  });

  it('does not find what was rendered before a boundary suspended', async () => {
    const {findDOMNode} =
      ReactDOM.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const found = [];
    let instance;
    let setPage;
    const never = new Promise(() => {});
    class Content extends React.Component {
      render() {
        instance = this;
        return this.props.page === 0 ? <i>shown</i> : <b>abandoned</b>;
      }
    }
    function Suspends({page}) {
      if (page === 1) {
        React.use(never);
      }
      return null;
    }
    function App() {
      const [page, _setPage] = React.useState(0);
      setPage = _setPage;
      React.useLayoutEffect(() => {
        found.push(findDOMNode(instance).outerHTML);
      });
      return (
        <React.Suspense fallback="Loading">
          <Content page={page} />
          <Suspends page={page} />
        </React.Suspense>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    await act(() => setPage(1));
    expect(container.textContent).toBe('shownLoading');
    expect(found).toEqual([
      '<i>shown</i>',
      '<i style="display: none;">shown</i>',
    ]);
  });
});
