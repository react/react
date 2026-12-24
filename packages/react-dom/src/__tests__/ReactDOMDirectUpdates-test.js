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
let ReactDOM;
let Scheduler;
let act;
let waitFor;
let waitForAll;

// Elements whose props or text change are updated without fibers. See
// ReactFiberDirectUpdates.
describe('ReactDOMDirectUpdates', () => {
  jest.setTimeout(600000);

  let container;
  let root;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    ({act, waitFor, waitForAll} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = ReactDOMClient.createRoot(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  const render = element => act(() => root.render(element));

  it('keeps the elements and state inside of fragments and nested lists', async () => {
    const Counter = () => {
      const [count, setCount] = React.useState(0);
      return <button onClick={() => setCount(count + 1)}>{count}</button>;
    };
    const App = ({value, items}) => (
      <div>
        <h1>{value}</h1>
        {items.map(item => (
          <p key={item} title={value}>
            {item}
          </p>
        ))}
        <>
          <b>{value}</b>
          <React.Fragment key="a">
            <i>{value}</i>
            <Counter />
          </React.Fragment>
        </>
        <>{0}</>
      </div>
    );
    await render(<App value="a" items={[1, 2]} />);
    const nodes = Array.from(container.querySelectorAll('*'));
    await act(() => container.querySelector('button').click());
    await render(<App value="b" items={[1, 2]} />);
    await render(<App value="c" items={[1, 2]} />);
    expect(container.innerHTML).toBe(
      '<div><h1>c</h1><p title="c">1</p><p title="c">2</p>' +
        '<b>c</b><i>c</i><button>1</button>0</div>',
    );
    expect(Array.from(container.querySelectorAll('*'))).toEqual(nodes);
    await render(<App value="d" items={[2, 3]} />);
    expect(container.innerHTML).toBe(
      '<div><h1>d</h1><p title="d">2</p><p title="d">3</p>' +
        '<b>d</b><i>d</i><button>1</button>0</div>',
    );
  });

  it('finds what reads a context that changed, also below what did not', async () => {
    const Context = React.createContext(null);
    let renders = 0;
    const Reader = () => {
      renders++;
      return <i>{React.useContext(Context).value}</i>;
    };
    const Wrapper = ({children}) => <article>{children}</article>;
    const Memo = React.memo(() => (
      <u>
        <Reader />
      </u>
    ));
    // The same objects in every render.
    const same = (
      <section>
        <b>
          <Reader />
        </b>
      </section>
    );
    const sameWithoutReader = <em>nothing</em>;
    const App = ({value}) => (
      <Context value={{value}}>
        <div title={value}>
          <Wrapper>{same}</Wrapper>
          <span>{same}</span>
          <Memo />
          {sameWithoutReader}
          <Wrapper>
            <Reader />
            {value}
          </Wrapper>
        </div>
      </Context>
    );
    for (let i = 0; i < 4; i++) {
      renders = 0;
      await render(<App value={i} />);
      expect(container.textContent).toBe(`${i}${i}${i}nothing${i}${i}`);
      expect(container.firstChild.title).toBe(String(i));
      expect(renders).toBe(4);
    }
  });

  it('adds and removes elements inside of elements', async () => {
    const App = ({value, show}) => (
      <div title={value}>
        {show.a ? <a>a{value}</a> : null}
        <p>{value}</p>
        {show.b ? (
          <section title={value}>
            <>
              <b>b</b>
              {value}
            </>
            {[1, 2].map(n => (
              <i key={n}>{n}</i>
            ))}
          </section>
        ) : (
          'text'
        )}
        {show.c && <u />}
        <svg>{show.a && <circle r={value} />}</svg>
        {show.list.map(n => (
          <em key={n}>{n}</em>
        ))}
      </div>
    );
    let node = null;
    let paragraph = null;
    for (let i = 0; i < 40; i++) {
      const show = {
        a: i % 2 === 0,
        b: i % 3 === 0,
        c: i % 5 < 2,
        list: [1, 2, 3, 4].slice(0, i % 4),
      };
      await render(<App value={i} show={show} />);
      const fresh = document.createElement('div');
      const freshRoot = ReactDOMClient.createRoot(fresh);
      await act(() => freshRoot.render(<App value={i} show={show} />));
      expect(container.innerHTML).toBe(fresh.innerHTML);
      if (node === null) {
        node = container.firstChild;
        paragraph = container.querySelector('p');
      }
      expect(container.firstChild).toBe(node);
      expect(container.querySelector('p')).toBe(paragraph);
      const circle = container.querySelector('circle');
      if (circle !== null) {
        expect(circle.namespaceURI).toBe('http://www.w3.org/2000/svg');
      }
    }
  });

  it('hoists what is added to HTML inside of an SVG', async () => {
    // The ref needs a fiber when it changes from nothing to something. So the closest
    // parent with one is the svg, but what's added is in HTML.
    const App = ({value, isOpen, nested}) => (
      <svg ref={value > 0 ? () => {} : null}>
        <foreignObject>
          <div title={value}>
            {isOpen && !nested ? <title>{'Title ' + value}</title> : null}
            {isOpen && nested ? (
              <p>
                <title>{'Title ' + value}</title>
              </p>
            ) : null}
          </div>
        </foreignObject>
        <g>{isOpen ? <title>in the svg</title> : null}</g>
      </svg>
    );
    for (let i = 0; i < 2; i++) {
      const nested = i === 1;
      await render(<App value={0} isOpen={false} nested={nested} />);
      await render(<App value={1} isOpen={true} nested={nested} />);
      expect(container.querySelector('[title] title')).toBe(null);
      expect(document.head.querySelector('title').textContent).toBe('Title 1');
      const inSVG = container.querySelector('g title');
      expect(inSVG.namespaceURI).toBe('http://www.w3.org/2000/svg');
      await render(<App value={2} isOpen={false} nested={nested} />);
      expect(document.head.querySelector('title')).toBe(null);
      expect(container.querySelector('title')).toBe(null);
      await render(null);
    }
  });

  it('warns about the keys of elements that an update adds', async () => {
    const {assertConsoleErrorDev} = require('internal-test-utils');
    const App = ({children}) => (
      <div>
        <p>{children}</p>
      </div>
    );
    const create = keys => keys.map(key => <b key={key} />);
    await render(<App>{create(['a'])}</App>);
    await render(<App>{create(['a', 'a'])}</App>);
    assertConsoleErrorDev([
      'Encountered two children with the same key, `a`. ' +
        'Keys should be unique so that components maintain their identity across updates. ' +
        'Non-unique keys may cause children to be duplicated and/or omitted — ' +
        'the behavior is unsupported and could change in a future version.\n' +
        '    in b (at **)',
    ]);
    const List = ({count}) => (
      <div>
        <p>
          {Array.from({length: count}, () => (
            <i />
          ))}
        </p>
      </div>
    );
    await render(<List count={0} />);
    await render(<List count={1} />);
    assertConsoleErrorDev([
      'Each child in a list should have a unique "key" prop.\n\n' +
        'Check the render method of `List`. ' +
        'See https://react.dev/link/warning-keys for more information.\n' +
        '    in i (at **)\n' +
        '    in **/ReactDOMDirectUpdates-test.js:**:** (at **)\n' +
        '    in Array.from (at **)\n' +
        '    in List (at **)',
    ]);
  });

  it('runs the cleanup of something that was updated while it is removed', async () => {
    const log = [];
    let setSecond;
    const First = () => {
      React.useLayoutEffect(
        () => () => {
          log.push('first');
          setSecond(1);
        },
        [],
      );
      return <i />;
    };
    const Second = () => {
      const [state, setState] = React.useState(0);
      setSecond = setState;
      React.useLayoutEffect(() => () => log.push('second'), []);
      React.useEffect(() => () => log.push('second passive'), []);
      return <b ref={node => log.push(node ? 'attach' : 'detach')}>{state}</b>;
    };
    const App = ({isOpen}) => (
      <div>
        <p>
          {isOpen ? <First /> : null}
          {isOpen ? <Second /> : null}
        </p>
      </div>
    );
    await render(<App isOpen={true} />);
    log.length = 0;
    await render(<App isOpen={false} />);
    expect(container.innerHTML).toBe('<div><p></p></div>');
    expect(log).toEqual(['first', 'second', 'detach', 'second passive']);
  });

  it('ignores functions and symbols that an update adds', async () => {
    const {assertConsoleErrorDev} = require('internal-test-utils');
    const App = ({replaced, added}) => (
      <div>
        <p>{replaced}</p>
        <section>
          <i />
          {added}
        </section>
      </div>
    );
    function fn() {}
    await render(<App replaced={<b />} added={null} />);
    await render(<App replaced={fn} added={fn} />);
    assertConsoleErrorDev([
      'Functions are not valid as a React child. This may happen if you return fn ' +
        'instead of <fn /> from render. Or maybe you meant to call this function ' +
        'rather than return it.\n' +
        '  <p>{fn}</p>\n' +
        '    in p (at **)\n' +
        '    in App (at **)',
      'Functions are not valid as a React child. This may happen if you return fn ' +
        'instead of <fn /> from render. Or maybe you meant to call this function ' +
        'rather than return it.\n' +
        '  <section>{fn}</section>\n' +
        '    in section (at **)\n' +
        '    in App (at **)',
    ]);
    const expected = '<div><p></p><section><i></i></section></div>';
    expect(container.innerHTML).toBe(expected);

    await render(<App replaced={<b />} added={null} />);
    await render(<App replaced={Symbol('a')} added={Symbol('b')} />);
    assertConsoleErrorDev([
      'Symbols are not valid as a React child.\n' +
        '  <p>Symbol(a)</p>\n' +
        '    in p (at **)\n' +
        '    in App (at **)',
      'Symbols are not valid as a React child.\n' +
        '  <section>Symbol(b)</section>\n' +
        '    in section (at **)\n' +
        '    in App (at **)',
    ]);
    expect(container.innerHTML).toBe(expected);

    await render(<App replaced={<b />} added={null} />);
    await render(<App replaced={0} added={BigInt(1)} />);
    expect(container.innerHTML).toBe(
      '<div><p>0</p><section><i></i>1</section></div>',
    );
  });

  describe('if a promise is next to something that an update adds', () => {
    const createResolved = value => {
      const promise = Promise.resolve(value);
      promise.status = 'fulfilled';
      promise.value = value;
      return promise;
    };

    async function expectSecond(Added, expected) {
      const second = createResolved('second');
      class ErrorBoundary extends React.Component {
        state = {didCatch: false};
        static getDerivedStateFromError() {
          return {didCatch: true};
        }
        render() {
          return this.state.didCatch ? 'caught' : this.props.children;
        }
      }
      let setShow;
      function App() {
        const [show, _setShow] = React.useState(false);
        setShow = _setShow;
        return (
          <section>
            <div>
              <ErrorBoundary>
                <React.Suspense fallback="inner">
                  <p>{show ? <Added /> : null}</p>
                </React.Suspense>
              </ErrorBoundary>
            </div>
            {second}
          </section>
        );
      }
      await render(
        <React.Suspense fallback="outer">
          <App />
        </React.Suspense>,
      );
      await act(() => ReactDOM.flushSync(() => setShow(true)));
      expect(container.innerHTML).toBe(expected);
    }

    it('does not wait for the one that suspended', async () => {
      const pending = new Promise(() => {});
      await expectSecond(
        () => pending,
        '<section><div><p style="display: none;"></p>inner</div>second</section>',
      );
    });

    it('does not show the value of the one before', async () => {
      const first = createResolved('first');
      const pending = new Promise(() => {});
      await expectSecond(
        () => [first, pending],
        '<section><div><p style="display: none;"></p>inner</div>second</section>',
      );
    });

    it('does not mix them up if there was an error', async () => {
      const first = createResolved('first');
      await expectSecond(
        () => [first, {invalid: true}],
        '<section><div>caught</div>second</section>',
      );
    });
  });

  it('handles events on elements that an update added', async () => {
    const log = [];
    const App = ({isOpen, value}) => (
      <div onClick={() => log.push('parent ' + value)}>
        <p>
          {isOpen ? (
            <button onClick={() => log.push('button ' + value)}>click</button>
          ) : null}
        </p>
      </div>
    );
    await render(<App isOpen={false} value={1} />);
    await render(<App isOpen={true} value={2} />);
    await act(() => container.querySelector('button').click());
    expect(log.splice(0)).toEqual(['button 2', 'parent 2']);
    await render(<App isOpen={true} value={3} />);
    await act(() => container.querySelector('button').click());
    expect(log.splice(0)).toEqual(['button 3', 'parent 3']);
    const button = container.querySelector('button');
    await render(<App isOpen={false} value={4} />);
    expect(container.innerHTML).toBe('<div><p></p></div>');
    await act(() => button.click());
    expect(log).toEqual([]);
  });

  it('unmounts what has effects or refs when an element is removed', async () => {
    const log = [];
    const Effect = ({name}) => {
      React.useEffect(() => {
        log.push('mount ' + name);
        return () => log.push('unmount ' + name);
      }, [name]);
      return name;
    };
    class Class extends React.Component {
      componentWillUnmount() {
        log.push('unmount class');
      }
      render() {
        return 'class';
      }
    }
    const ref = node => {
      log.push(node === null ? 'detach' : 'attach');
    };
    const kinds = {
      effect: <Effect name="effect" />,
      class: <Class />,
      ref: <i ref={ref} />,
      nothing: null,
    };
    const App = ({kind, isOpen}) => (
      <div>
        <p>{isOpen ? <b>{kinds[kind]}</b> : null}</p>
      </div>
    );
    const expected = {
      effect: ['mount effect', 'unmount effect'],
      class: ['unmount class'],
      ref: ['attach', 'detach'],
      nothing: [],
    };
    const names = Object.keys(kinds);
    for (let i = 0; i < names.length; i++) {
      const kind = names[i];
      await render(<App kind={kind} isOpen={false} />);
      await render(<App kind={kind} isOpen={true} />);
      await render(<App kind={kind} isOpen={false} />);
      expect(log.splice(0)).toEqual(expected[kind]);
      expect(container.innerHTML).toBe('<div><p></p></div>');
    }
  });

  // @gate enablePermanentTree
  it('does not compare first if the structure changed the last time', async () => {
    const {jsx} = require('react/jsx-runtime');
    let reads = 0;
    const App = ({isOpen, text}) => {
      const counted = jsx('i', {
        get title() {
          reads++;
          return 'same';
        },
      });
      return (
        <div>
          <section>
            {counted}
            {/* With a key, it needs a fiber. */}
            {isOpen ? <b key="open">open</b> : null}
            {text}
          </section>
        </div>
      );
    };
    const update = async props => {
      reads = 0;
      await render(<App {...props} />);
      return reads;
    };
    await update({isOpen: false, text: 'a'});
    // The first time, it only finds out after comparing it.
    const first = await update({isOpen: true, text: 'a'});
    const second = await update({isOpen: false, text: 'a'});
    expect(second).toBeLessThan(first);
    expect(await update({isOpen: true, text: 'a'})).toBe(second);
    expect(container.textContent).toBe('opena');
    // If only the text changes, it goes back to updating it without fibers.
    await update({isOpen: true, text: 'b'});
    const section = container.querySelector('section');
    await update({isOpen: true, text: 'c'});
    expect(container.textContent).toBe('openc');
    expect(container.querySelector('section')).toBe(section);
  });

  it('does not compare nested elements again at every level', async () => {
    const {jsx} = require('react/jsx-runtime');
    let reads = 0;
    const App = ({isOpen}) => {
      const counted = jsx('i', {
        get title() {
          reads++;
          return 'same';
        },
      });
      let element = (
        <section>
          {counted}
          {isOpen ? <b>open</b> : null}
        </section>
      );
      for (let i = 0; i < 20; i++) {
        element = <div>{element}</div>;
      }
      return element;
    };
    await render(<App isOpen={false} />);
    for (let i = 0; i < 4; i++) {
      reads = 0;
      await render(<App isOpen={i % 2 === 0} />);
      expect(container.textContent).toBe(i % 2 === 0 ? 'open' : '');
      expect(reads).toBeLessThan(10);
    }
  });

  it('updates elements in the same order as components next to them', async () => {
    // A custom element runs code as soon as an attribute changes, and can look at
    // what's next to it.
    const log = [];
    class LogChange extends HTMLElement {
      static get observedAttributes() {
        return ['value'];
      }
      attributeChangedCallback(name, previous, value) {
        const sibling = this.previousElementSibling;
        log.push(this.id + (sibling === null ? '' : ' after ' + sibling.title));
      }
    }
    customElements.define('log-change', LogChange);
    const Component = ({children, ...props}) => (
      <log-change {...props}>{children}</log-change>
    );
    const App = ({value}) => (
      <section>
        <log-change id="a" title={value} value={value} />
        <Component id="b" title={value} value={value} />
        <p title={value}>
          <log-change id="c" title={value} value={value} />
          <log-change id="d" title={value} value={value}>
            <log-change id="e" title={value} value={value} />
          </log-change>
        </p>
        <Component id="f" title={value} value={value}>
          <log-change id="g" title={value} value={value} />
        </Component>
        <p title={value}>
          <log-change id="h" title={value} value={value} />
          <Component id="i" title={value} value={value} />
          <log-change id="j" title={value} value={value} />
        </p>
        <log-change id="k" title={value} value={value} />
      </section>
    );
    await render(<App value="old" />);
    log.length = 0;
    await render(<App value="new" />);
    expect(log).toEqual([
      'a',
      'b after new',
      'c',
      'e',
      'd after new',
      'g',
      'f after new',
      'h',
      'i after new',
      'j after new',
      'k after new',
    ]);
  });

  it('updates back to elements that were rendered before', async () => {
    const Page = ({element}) => element;
    const elements = [0, 1].map(value => (
      <div>
        <p title={'title ' + value}>
          <b>{value}</b>
          {'text ' + value}
        </p>
        <i>same</i>
      </div>
    ));
    const order = [0, 1, 0, 1, 1, 0];
    for (let i = 0; i < order.length; i++) {
      const index = order[i];
      await render(<Page element={elements[index]} />);
      expect(container.innerHTML).toBe(
        `<div><p title="title ${index}"><b>${index}</b>text ${index}</p>` +
          '<i>same</i></div>',
      );
    }
  });

  it('updates components inside of elements that are the same', async () => {
    const Context = React.createContext('');
    let setCount;
    function Count() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return <b>{count + React.useContext(Context)}</b>;
    }
    const same = (
      <p>
        <Count />
      </p>
    );
    let setTitle;
    function Page() {
      const [title, _setTitle] = React.useState('a');
      setTitle = _setTitle;
      return (
        <div title={title}>
          <section>{same}</section>
        </div>
      );
    }
    const page = <Page />;
    const text = () => container.querySelector('b').textContent;
    await render(<Context value="x">{page}</Context>);
    expect(text()).toBe('0x');
    await act(() => setTitle('b'));
    await act(() => {
      setTitle('c');
      setCount(1);
    });
    expect(text()).toBe('1x');
    await act(() => {
      root.render(<Context value="y">{page}</Context>);
      setTitle('d');
    });
    expect(text()).toBe('1y');
    expect(container.firstChild.title).toBe('d');
  });

  it('calls the event handler of the last render', async () => {
    const log = [];
    const Button = ({value}) => (
      <div>
        <button onClick={() => log.push(value)}>Same text</button>
      </div>
    );
    for (let value = 0; value < 3; value++) {
      await render(<Button value={value} />);
      container.querySelector('button').click();
    }
    expect(log).toEqual([0, 1, 2]);
  });

  it('attaches a ref that changes', async () => {
    const log = [];
    const Page = ({value}) => (
      <div>
        <p ref={element => log.push(element === null ? 'detach' : value)}>
          {value}
        </p>
      </div>
    );
    await render(<Page value={0} />);
    await render(<Page value={1} />);
    expect(log).toEqual([0, 'detach', 1]);
  });

  it('continues a paused render after an element that it changes was updated', async () => {
    let setA;
    let setB;
    function Later() {
      Scheduler.log('Later');
      return null;
    }
    const Cell = React.memo(({a, b}) => (
      <div title={a}>
        <p>{a}</p>
        <p>{b}</p>
      </div>
    ));
    function Page() {
      const [a, _setA] = React.useState(0);
      const [b, _setB] = React.useState(0);
      setA = _setA;
      setB = _setB;
      return (
        <>
          <Cell a={a} b={b} />
          <Later />
          <Later />
        </>
      );
    }
    await render(<Page />);
    Scheduler.unstable_clearLog();
    React.startTransition(() => setA(1));
    await waitFor(['Later']);
    ReactDOM.flushSync(() => setB(1));
    Scheduler.unstable_clearLog();
    expect(container.innerHTML).toBe('<div title="0"><p>0</p><p>1</p></div>');
    await waitForAll(['Later', 'Later']);
    expect(container.innerHTML).toBe('<div title="1"><p>1</p><p>1</p></div>');
  });

  it('keeps hidden content hidden if it updates', async () => {
    let setText;
    function Content() {
      const [text, _setText] = React.useState('a');
      setText = _setText;
      return (
        <p style={{color: text === 'a' ? 'red' : 'blue'}}>
          <b>{text}</b>
        </p>
      );
    }
    await render(
      <React.Activity mode="hidden">
        <Content />
      </React.Activity>,
    );
    const element = container.querySelector('p');
    expect(element.style.display).toBe('none');
    await act(() => setText('b'));
    expect(element.textContent).toBe('b');
    expect(element.style.color).toBe('blue');
    expect(element.style.display).toBe('none');
  });

  // DIRECT_UPDATES_TREES=5000 runs more.
  it('has the same result as rendering from scratch', async () => {
    const Context = React.createContext(0);
    let seed = 1;
    const random = max => {
      seed = (seed * 48271) % 2147483647;
      return seed % max;
    };
    let nextKey = 0;
    const tags = ['div', 'p', 'b', 'i', 'section', 'input', 'select', 'svg'];
    const kinds = {
      Plain: props => props.children,
      Memo: React.memo(props => props.children),
      Reads: ({children}) => (
        <u>
          {React.useContext(Context)}
          {children}
        </u>
      ),
      Provides: ({value, children}) => (
        <Context value={value}>{children}</Context>
      ),
    };
    // Describes an element, so that it can be changed.
    const create = depth => {
      const roll = random(depth > 3 ? 4 : 12);
      if (roll < 2) {
        return {text: random(5)};
      }
      if (roll === 2) {
        return {nothing: [null, false, undefined][random(3)]};
      }
      const node = {
        type: tags[random(depth > 3 ? 4 : tags.length)],
        props: {title: 't' + random(3), 'data-x': random(2)},
        key: random(4) === 0 ? 'k' + nextKey++ : null,
        isStatic: random(5) === 0,
        children: [],
      };
      if (roll > 8) {
        node.type = Object.keys(kinds)[random(4)];
        node.props = {value: random(3)};
      } else if (roll === 8) {
        node.type = random(2) === 0 ? 'fragment' : 'array';
        node.props = {};
      }
      if (node.type !== 'input') {
        const count = random(4);
        for (let i = 0; i < count; i++) {
          node.children.push(create(depth + 1));
        }
      }
      if (node.type === 'select') {
        node.children = [
          {type: 'option', props: {}, key: null, children: [{text: 1}]},
        ];
      }
      return node;
    };
    const change = (node, depth) => {
      if (!node.children) {
        return random(3) === 0 ? create(depth) : node;
      }
      if (random(14) === 0) {
        return create(depth);
      }
      if (random(3) === 0) {
        // Nothing in it changes.
        return node;
      }
      const next = {...node, props: {...node.props}, element: undefined};
      if (random(3) === 0) {
        if ('title' in next.props && random(3) === 0) {
          delete next.props.title;
        } else {
          next.props.title = 't' + random(3);
        }
        next.props.value = 'value' in node.props ? random(3) : next.props.value;
        if (next.props.value === undefined) {
          delete next.props.value;
        }
      }
      next.children = node.children.map(child => change(child, depth + 1));
      if (random(12) === 0 && node.type !== 'input') {
        next.children.splice(random(4), random(2), create(depth + 1));
      }
      return next;
    };
    const toElement = node => {
      if (node.text !== undefined) {
        return node.text;
      }
      if (!node.children) {
        return node.nothing;
      }
      if (node.isStatic && node.element) {
        return node.element;
      }
      if (node.type === 'array') {
        return node.children.map(toElement);
      }
      const type =
        node.type === 'fragment'
          ? React.Fragment
          : kinds[node.type] || node.type;
      const props = node.type === 'fragment' ? {} : {...node.props};
      if (node.key !== null) {
        props.key = node.key;
      }
      if (type === 'input') {
        delete props.children;
        node.element = React.createElement(type, props);
      } else {
        node.element = React.createElement(
          type,
          props,
          ...node.children.map(toElement),
        );
      }
      return node.element;
    };
    const App = ({element}) => <main>{element}</main>;
    const error = console.error;
    // Some of it is nested in ways that aren't valid.
    console.error = () => {};
    try {
      const trees = +process.env.DIRECT_UPDATES_TREES || 60;
      for (let i = 0; i < trees; i++) {
        root = ReactDOMClient.createRoot(document.createElement('div'));
        let node = create(0);
        for (let step = 0; step < 12; step++) {
          const current = node;
          const element = toElement(current);
          ReactDOM.flushSync(() => root.render(<App element={element} />));
          const fresh = document.createElement('div');
          const freshRoot = ReactDOMClient.createRoot(fresh);
          ReactDOM.flushSync(() => freshRoot.render(<App element={element} />));
          const updated = root._internalRoot.containerInfo;
          if (!updated.isEqualNode(fresh)) {
            throw new Error(
              `Tree ${i}, step ${step}\nExpected: ${fresh.innerHTML}\n` +
                `Received: ${updated.innerHTML}`,
            );
          }
          freshRoot.unmount();
          // React cleans up its roots in a microtask.
          await null;
          Scheduler.unstable_flushAllWithoutAsserting();
          node = change(node, 0);
        }
      }
    } finally {
      console.error = error;
    }
  });

  it('removes a bigint that was the only child of an element', async () => {
    function App({count}) {
      return (
        <div>
          <p>{count}</p>
        </div>
      );
    }
    await act(() => root.render(<App count={BigInt(1)} />));
    expect(container.innerHTML).toBe('<div><p>1</p></div>');
    await act(() => root.render(<App count={BigInt(2)} />));
    expect(container.innerHTML).toBe('<div><p>2</p></div>');
    await act(() => root.render(<App count={null} />));
    expect(container.innerHTML).toBe('<div><p></p></div>');
  });
});
