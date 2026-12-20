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
let container;

const SEEDS = parseInt(process.env.KEYED_LIST_SEEDS, 10) || 60;

// Renders random lists one after the other, and checks that the DOM has the
// right nodes in the right order, that nodes were kept, and that everything that
// was removed got cleaned up.
describe('ReactDOMKeyedListFuzz', () => {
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

  function createRandom(seed) {
    let state = seed * 7919 + 1;
    return max => {
      state = (state * 48271) % 2147483647;
      return state % max;
    };
  }

  const KINDS = [
    'element',
    'text',
    'two',
    'nothing',
    'effect',
    'layout',
    'insertion',
    'class',
    'ref',
    'portal',
    'nested',
  ];

  // Returns the next list. Most changes to real lists are one of these.
  function change(random, list, create) {
    const next = list.slice();
    switch (random(9)) {
      case 0:
        return [];
      case 1:
        next.splice(random(next.length + 1), 0, create());
        return next;
      case 2:
        next.splice(random(next.length + 1), random(3) + 1);
        return next;
      case 3:
        if (next.length > 1) {
          const i = random(next.length);
          const j = random(next.length);
          [next[i], next[j]] = [next[j], next[i]];
        }
        return next;
      case 4:
        return next.reverse();
      case 5:
        return Array.from({length: random(7) + 1}, create);
      case 6:
        return next.concat(Array.from({length: random(5) + 1}, create));
      case 7:
        return Array.from({length: random(4) + 1}, create).concat(next);
      default:
        return next
          .map(item => [random(1000), item])
          .sort((a, b) => a[0] - b[0])
          .map(([, item]) => item)
          .filter(() => random(4) !== 0);
    }
  }

  for (let seed = 1; seed <= SEEDS; seed++) {
    it(`renders random lists (${seed})`, async () => {
      const random = createRandom(seed);
      const mounted = new Set();
      const portal = document.createElement('section');
      const mount = id => {
        expect(mounted.has(id)).toBe(false);
        mounted.add(id);
        return () => {
          expect(mounted.delete(id)).toBe(true);
        };
      };
      function Effect({id}) {
        React.useEffect(() => mount(id), [id]);
        return <i id={id} />;
      }
      function Layout({id}) {
        React.useLayoutEffect(() => mount(id), [id]);
        return <i id={id} />;
      }
      function Insertion({id}) {
        React.useInsertionEffect(() => mount(id), [id]);
        return <i id={id} />;
      }
      class Class extends React.Component {
        componentDidMount() {
          this.unmount = mount(this.props.id);
        }
        componentWillUnmount() {
          this.unmount();
        }
        render() {
          return <i id={this.props.id} />;
        }
      }
      const refs = new Map();
      function Item({id, kind, n}) {
        switch (kind) {
          case 'element':
            return <b id={id}>{n}</b>;
          case 'text':
            return `[${id}]`;
          case 'two':
            return (
              <>
                <b id={id} />
                <u>{n}</u>
              </>
            );
          case 'nothing':
            return null;
          case 'effect':
            return <Effect id={id} />;
          case 'layout':
            return <Layout id={id} />;
          case 'insertion':
            return <Insertion id={id} />;
          case 'class':
            return <Class id={id} />;
          case 'ref': {
            if (!refs.has(id)) {
              refs.set(id, node => {
                const unmount = mount(id);
                expect(node.id).toBe(id);
                return unmount;
              });
            }
            return <b id={id} ref={refs.get(id)} />;
          }
          case 'portal':
            return ReactDOM.createPortal(<em id={id} />, portal);
          case 'nested':
            return (
              <p id={id}>
                <Effect id={id + '-in'} />
              </p>
            );
        }
      }
      const isTracked = kind =>
        ['effect', 'layout', 'insertion', 'class', 'ref'].includes(kind);
      const expectedHTML = ({id, kind}, n) => {
        switch (kind) {
          case 'element':
            return `<b id="${id}">${n}</b>`;
          case 'text':
            return `[${id}]`;
          case 'two':
            return `<b id="${id}"></b><u>${n}</u>`;
          case 'nothing':
          case 'portal':
            return '';
          case 'ref':
            return `<b id="${id}"></b>`;
          case 'nested':
            return `<p id="${id}"><i id="${id}-in"></i></p>`;
          default:
            return `<i id="${id}"></i>`;
        }
      };

      let lastId = 0;
      const kinds = Array.from({length: random(4) + 1}, () =>
        random(2) === 0 ? 'element' : KINDS[random(KINDS.length)],
      );
      const create = () => ({
        id: 'item' + ++lastId,
        kind: kinds[random(kinds.length)],
      });
      const isDirect = random(3) === 0;
      const hasNext = random(2) === 0;
      const isMemoized = random(2) === 0;
      const MemoItem = isMemoized
        ? React.memo(Item, (a, b) => a.id === b.id && a.n === b.n)
        : Item;
      function App({list, n}) {
        const items = list.map(({id, kind}) =>
          isDirect && kind === 'element' ? (
            <b key={id} id={id}>
              {n}
            </b>
          ) : (
            <MemoItem key={id} id={id} kind={kind} n={n} />
          ),
        );
        return <ul>{hasNext ? [items, <hr key="last" />] : items}</ul>;
      }

      const root = ReactDOMClient.createRoot(container);
      let list = Array.from({length: random(8)}, create);
      const nodes = new Map();
      for (let step = 0; step < 8; step++) {
        const n = step >> 1;
        await act(() => root.render(<App list={list} n={n} />));
        expect(container.innerHTML).toBe(
          `<ul>${list.map(item => expectedHTML(item, n)).join('')}${
            hasNext ? '<hr>' : ''
          }</ul>`,
        );
        const ids = list.map(item => item.id);
        expect(Array.from(portal.children, node => node.id).sort()).toEqual(
          list
            .filter(item => item.kind === 'portal')
            .map(item => item.id)
            .sort(),
        );
        expect(Array.from(mounted).sort()).toEqual(
          list
            .filter(item => isTracked(item.kind))
            .map(item => item.id)
            .concat(
              list
                .filter(item => item.kind === 'nested')
                .map(item => item.id + '-in'),
            )
            .sort(),
        );
        container.querySelectorAll('[id^=item]').forEach(node => {
          if (nodes.has(node.id)) {
            expect(nodes.get(node.id)).toBe(node);
          }
          nodes.set(node.id, node);
        });
        nodes.forEach((node, id) => {
          if (!ids.includes(id.replace('-in', ''))) {
            nodes.delete(id);
          }
        });
        list = change(random, list, create);
      }
      await act(() => root.unmount());
      expect(mounted.size).toBe(0);
      expect(portal.innerHTML).toBe('');
    });
  }

  // @gate enablePermanentTree
  it('moves as few nodes as possible', async () => {
    const App = ({items}) => (
      <ul>
        {items.map(item => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    );
    const root = ReactDOMClient.createRoot(container);
    const start = Array.from({length: 20}, (_, i) => i);
    const swapped = start.slice();
    [swapped[1], swapped[18]] = [swapped[18], swapped[1]];
    const cases = [
      ['the last one to the front', [19, ...start.slice(0, 19)], 1],
      ['the first one to the end', [...start.slice(1), 0], 1],
      ['swap two', swapped, 2],
      ['reverse', start.slice().reverse(), 19],
      ['remove one and move one', [5, 0, 1, 2, 3, ...start.slice(6)], 1],
    ];
    for (let i = 0; i < cases.length; i++) {
      const [name, next, expected] = cases[i];
      await act(() => root.render(<App items={start} />));
      const ul = container.firstChild;
      const insertBefore = jest.spyOn(ul, 'insertBefore');
      const appendChild = jest.spyOn(ul, 'appendChild');
      await act(() => root.render(<App items={next} />));
      expect(ul.textContent).toBe(next.join(''));
      expect([
        name,
        insertBefore.mock.calls.length + appendChild.mock.calls.length,
      ]).toEqual([name, expected]);
      insertBefore.mockRestore();
      appendChild.mockRestore();
    }
  });

  // Moving a node takes away its focus.
  // @gate enablePermanentTree
  it('does not move what has the focus or the selected text', async () => {
    const Row = ({id}) => (
      <li>
        <input id={id} />
        <p>{id}</p>
      </li>
    );
    const App = ({items}) => (
      <ul>
        {items.map(id => (
          <Row key={id} id={id} />
        ))}
      </ul>
    );
    const root = ReactDOMClient.createRoot(container);
    const start = ['a', 'b', 'c', 'd', 'e'];
    const orders = [
      ['e', 'a', 'b', 'c', 'd'],
      ['b', 'c', 'd', 'e', 'a'],
      ['e', 'd', 'c', 'b', 'a'],
      ['c', 'new', 'a', 'e'],
    ];
    const blurs = [];
    for (let i = 0; i < orders.length; i++) {
      for (let j = 0; j < orders[i].length; j++) {
        const id = orders[i][j];
        if (id === 'new') {
          continue;
        }
        for (let k = 0; k < 2; k++) {
          const usesFocus = k === 0;
          await act(() => root.render(<App items={start} />));
          const input = document.getElementById(id);
          const row = input.parentNode;
          if (usesFocus) {
            input.addEventListener('blur', () => blurs.push(id), {once: true});
            input.focus();
          } else {
            document.activeElement.blur();
            blurs.length = 0;
            document.getSelection().selectAllChildren(row.lastChild);
          }
          const moved = [];
          const insertBefore = row.parentNode.insertBefore;
          row.parentNode.insertBefore = function (node, before) {
            moved.push(node);
            return insertBefore.call(this, node, before);
          };
          await act(() => root.render(<App items={orders[i]} />));
          delete row.parentNode.insertBefore;
          expect(moved).not.toContain(row);
          expect(blurs).toEqual([]);
          expect(
            Array.from(row.parentNode.children, li => li.firstChild.id),
          ).toEqual(orders[i]);
          if (usesFocus) {
            expect(document.activeElement).toBe(input);
          } else {
            expect(document.getSelection().toString()).toBe(id);
          }
        }
      }
    }
  });

  // Moving these starts them over.
  // @gate enablePermanentTree
  it('only moves what it would reset if there is no way around it', async () => {
    const Row = ({id, resets}) => (
      <li id={id}>
        <p>
          {resets === 1 ? (
            <iframe />
          ) : resets === 2 ? (
            <video />
          ) : resets === 3 ? (
            <custom-element />
          ) : resets === 4 ? (
            <button is="custom-button" />
          ) : (
            id
          )}
        </p>
      </li>
    );
    const App = ({items, kinds}) => (
      <ul>
        {items.map(id => (
          <Row key={id} id={id} resets={kinds[id]} />
        ))}
      </ul>
    );
    const root = ReactDOMClient.createRoot(container);
    let fewerMoves = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const random = createRandom(seed);
      const count = 3 + random(10);
      const start = Array.from({length: count}, (_, i) => i);
      const kinds = start.map(() => random(10));
      const next = start.filter(() => random(6) !== 0);
      for (let i = random(4); i >= 0; i--) {
        next.splice(random(next.length), 0, ...next.splice(-1 - random(2), 1));
      }
      if (random(3) === 0) {
        next.splice(random(next.length), 0, 'new');
      }
      await act(() =>
        root.render(<App key={seed} items={start} kinds={kinds} />),
      );
      const ul = container.firstChild;
      const moved = [];
      const {insertBefore, appendChild} = ul;
      ul.insertBefore = function (node, before) {
        moved.push(node.id);
        return insertBefore.call(this, node, before);
      };
      ul.appendChild = function (node) {
        moved.push(node.id);
        return appendChild.call(this, node);
      };
      await act(() =>
        root.render(<App key={seed} items={next} kinds={kinds} />),
      );
      expect(Array.from(ul.children, li => li.id)).toEqual(next.map(String));

      // What placing them one by one would move.
      let lastPlaced = -1;
      const movedOneByOne = next.filter(id => {
        if (id === 'new' || id < lastPlaced) {
          return true;
        }
        lastPlaced = id;
        return false;
      });
      const resetsRow = id => kinds[id] >= 1 && kinds[id] <= 4;
      moved.forEach(id => {
        if (resetsRow(id)) {
          expect({seed, moves: movedOneByOne.map(String)}).toEqual({
            seed,
            moves: expect.arrayContaining([id]),
          });
        }
      });
      expect(moved.length).toBeLessThanOrEqual(movedOneByOne.length);
      if (moved.length < movedOneByOne.length) {
        fewerMoves++;
      }
    }
    expect(fewerMoves).toBeGreaterThan(20);
  });

  // @gate enablePermanentTree
  it('keeps the focus in a shadow root', async () => {
    const host = document.createElement('div');
    container.appendChild(host);
    const shadow = host.attachShadow({mode: 'open'});
    const root = ReactDOMClient.createRoot(shadow);
    const App = ({items}) => items.map(id => <input key={id} id={id} />);
    await act(() => root.render(<App items={['a', 'b', 'c']} />));
    const input = shadow.getElementById('a');
    input.focus();
    await act(() => root.render(<App items={['b', 'c', 'a']} />));
    expect(Array.from(shadow.children, child => child.id)).toEqual([
      'b',
      'c',
      'a',
    ]);
    expect(shadow.activeElement).toBe(input);
  });

  it('keeps what something else added when all children are removed', async () => {
    const App = ({items}) => (
      <ul>
        {items.map(item => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App items={['a', 'b', 'c']} />));
    const other = document.createElement('hr');
    container.firstChild.appendChild(other);
    await act(() => root.render(<App items={[]} />));
    expect(container.innerHTML).toBe('<ul><hr></ul>');
    await act(() => root.render(<App items={['d', 'e']} />));
    expect(other.parentNode).toBe(container.firstChild);
  });

  it('does not keep the fibers of removed elements in memory', async () => {
    const App = ({items}) => (
      <ul>
        {items.map(item => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App items={['a', 'b', 'c']} />));
    // Something else may still have it.
    const node = container.querySelector('li');
    await act(() => root.render(<App items={[]} />));
    expect(Object.keys(node).filter(key => key.startsWith('__react'))).toEqual(
      [],
    );
  });
});
