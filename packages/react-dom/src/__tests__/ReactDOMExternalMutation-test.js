/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

let React;
let ReactDOMClient;
let ReactDOM;
let ReactDOMServer;
let act;

function replaceTextWithTranslatedMarkup(textNode, translation = 'translated') {
  const outer = document.createElement('font');
  const inner = document.createElement('font');
  inner.textContent = translation;
  outer.appendChild(inner);
  textNode.parentNode.insertBefore(outer, textNode);
  textNode.parentNode.removeChild(textNode);
  return outer;
}

function getHostTextNodes(container) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let node;
  while ((node = walker.nextNode()) !== null) {
    nodes.push(node);
  }
  return nodes;
}

describe('ReactDOM external DOM mutations', () => {
  let container;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    act = require('internal-test-utils').act;
    container = document.createElement('div');
  });

  it('updates visible text after Google Translate replaces its Text node', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <i />
          Original text
        </div>,
      ),
    );

    const originalText = container.firstChild.childNodes[1];
    replaceTextWithTranslatedMarkup(originalText);

    await act(() =>
      root.render(
        <div>
          <i />
          Updated text
        </div>,
      ),
    );

    expect(container.textContent).toBe('Updated text');
    expect(container.firstChild.childNodes[1].nodeType).toBe(Node.TEXT_NODE);
    await act(() => root.unmount());
  });

  it('updates a translated HostText in the same task as the React commit', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <i />
          Before
        </div>,
      ),
    );

    replaceTextWithTranslatedMarkup(container.firstChild.childNodes[1]);
    expect(() =>
      ReactDOM.flushSync(() =>
        root.render(
          <div>
            <i />
            After
          </div>,
        ),
      ),
    ).not.toThrow();

    expect(container.textContent).toBe('After');
    expect(container.firstChild.childNodes[1].nodeType).toBe(Node.TEXT_NODE);
    await act(() => root.unmount());
  });

  it('preserves translated text-only host children without a React update', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<div>Original text</div>));

    replaceTextWithTranslatedMarkup(container.firstChild.firstChild);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toBe('translated');
    expect(container.firstChild.firstChild).toBeInstanceOf(Element);
    expect(container.firstChild.firstChild.tagName).toBe('FONT');
    await act(() => root.unmount());
  });

  it('preserves translated text before the next paint without a React update', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <i />
          Original text
        </div>,
      ),
    );

    replaceTextWithTranslatedMarkup(container.firstChild.childNodes[1]);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toBe('translated');
    expect(container.firstChild.childNodes[1].tagName).toBe('FONT');
    await act(() => root.unmount());
  });

  it('keeps translated text when React commits the same source text', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<div data-version="0">Original text</div>));

    replaceTextWithTranslatedMarkup(container.firstChild.firstChild);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(() => root.render(<div data-version="1">Original text</div>));

    expect(container.textContent).toBe('translated');
    expect(container.firstChild.firstChild.tagName).toBe('FONT');
    await act(() => root.unmount());
  });

  it('removes the translated stand-in when its React parent unmounts', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<div>Original text</div>));

    replaceTextWithTranslatedMarkup(container.firstChild.firstChild);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(() => root.unmount());

    expect(container.childNodes).toHaveLength(0);
    expect(container.querySelector('font')).toBeNull();
  });

  it('restores the current Fiber text after an external character data mutation', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <i />
          Original text
        </div>,
      ),
    );

    const textNode = container.firstChild.childNodes[1];
    textNode.nodeValue = 'Externally changed text';
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toBe('Original text');
    expect(container.firstChild.childNodes[1]).toBe(textNode);
    await act(() => root.unmount());
  });

  it('repairs mutations queued in the same task before committing an update', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<div>Before</div>));

    replaceTextWithTranslatedMarkup(container.firstChild.firstChild);
    expect(() =>
      ReactDOM.flushSync(() => root.render(<div>After</div>)),
    ).not.toThrow();

    expect(container.textContent).toBe('After');
    await act(() => root.unmount());
  });

  it('repairs a synchronous custom-element mutation during placement', async () => {
    const tagName = 'x-react-external-dom-mutation-test';
    if (customElements.get(tagName) === undefined) {
      customElements.define(
        tagName,
        class extends HTMLElement {
          connectedCallback() {
            const parent = document.querySelector('[data-mutation-parent]');
            const anchor = document.querySelector('[data-mutation-anchor]');
            if (parent !== null && anchor !== null) {
              parent.removeChild(anchor);
            }
          }
        },
      );
    }

    document.body.appendChild(container);
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <section data-mutation-parent="">
          <button key="anchor" data-mutation-anchor="">
            Anchor
          </button>
        </section>,
      ),
    );

    await act(() =>
      root.render(
        <section data-mutation-parent="">
          <x-react-external-dom-mutation-test key="mutator" />
          <button key="inserted">Inserted</button>
          <button key="anchor" data-mutation-anchor="">
            Anchor
          </button>
        </section>,
      ),
    );

    expect(
      Array.from(container.firstChild.children, node => node.textContent),
    ).toEqual(['', 'Inserted', 'Anchor']);
    await act(() => root.unmount());
    document.body.removeChild(container);
  });

  it('does not resurrect a host node deleted during a custom element callback', async () => {
    const tagName = 'x-react-external-dom-removal-test';
    if (customElements.get(tagName) === undefined) {
      customElements.define(
        tagName,
        class extends HTMLElement {
          disconnectedCallback() {
            const sibling = container.querySelector(
              '[data-remove-with-custom]',
            );
            if (sibling !== null) {
              sibling.remove();
            }
          }
        },
      );
    }

    document.body.appendChild(container);
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <section>
          <x-react-external-dom-removal-test />
          <button data-remove-with-custom="">Remove me</button>
        </section>,
      ),
    );

    await act(() => root.render(<section />));

    expect(container.firstChild.childNodes).toHaveLength(0);
    await act(() => root.unmount());
    document.body.removeChild(container);
  });

  it('restores adjacent siblings removed by a custom element callback', async () => {
    const tagName = 'x-react-external-dom-mutation-adjacent-removal-test';
    let removedSiblings = false;
    if (customElements.get(tagName) === undefined) {
      customElements.define(
        tagName,
        class extends HTMLElement {
          disconnectedCallback() {
            const first = container.querySelector('[data-first-kept]');
            const second = container.querySelector('[data-second-kept]');
            if (first !== null && second !== null) {
              first.remove();
              second.remove();
              removedSiblings = true;
            }
          }
        },
      );
    }

    document.body.appendChild(container);
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <section>
          <x-react-external-dom-mutation-adjacent-removal-test />
          <button data-first-kept="">First</button>
          <button data-second-kept="">Second</button>
        </section>,
      ),
    );

    expect(() =>
      ReactDOM.flushSync(() =>
        root.render(
          <section>
            <button data-first-kept="">First</button>
            <button data-second-kept="">Second</button>
          </section>,
        ),
      ),
    ).not.toThrow();

    expect(removedSiblings).toBe(true);
    expect(
      Array.from(container.firstChild.children, node => node.textContent),
    ).toEqual(['First', 'Second']);
    await act(() => root.unmount());
    document.body.removeChild(container);
  });

  it('removes a translated text node when its conditional child is removed', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          {true && 'Conditional text'}
          <span>Following sibling</span>
        </div>,
      ),
    );

    replaceTextWithTranslatedMarkup(container.firstChild.firstChild);

    await act(() =>
      root.render(
        <div>
          {false && 'Conditional text'}
          <span>Following sibling</span>
        </div>,
      ),
    );

    expect(container.textContent).toBe('Following sibling');
    expect(container.firstChild.firstChild.tagName).toBe('SPAN');
    await act(() => root.unmount());
  });

  it('removes translated HostText in the same task as conditional rendering', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          {true && 'Conditional text'}
          <span>Following sibling</span>
        </div>,
      ),
    );

    replaceTextWithTranslatedMarkup(container.firstChild.firstChild);
    expect(() =>
      ReactDOM.flushSync(() =>
        root.render(
          <div>
            {false && 'Conditional text'}
            <span>Following sibling</span>
          </div>,
        ),
      ),
    ).not.toThrow();

    expect(container.textContent).toBe('Following sibling');
    expect(container.firstChild.firstChild.tagName).toBe('SPAN');
    await act(() => root.unmount());
  });

  it('inserts before the intended sibling when Translate replaced the anchor', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <span key="left">Left</span>
          {'Anchor text'}
          <span key="right">Right</span>
        </div>,
      ),
    );

    replaceTextWithTranslatedMarkup(container.firstChild.childNodes[1]);

    expect(() =>
      ReactDOM.flushSync(() =>
        root.render(
          <div>
            <span key="left">Left</span>
            <button key="inserted">Inserted</button>
            {'Anchor text'}
            <span key="right">Right</span>
          </div>,
        ),
      ),
    ).not.toThrow();

    expect(
      Array.from(container.firstChild.children, node => node.textContent),
    ).toEqual(['Left', 'Inserted', 'translated', 'Right']);
    expect(container.textContent).toBe('LeftInsertedtranslatedRight');
    expect(container.firstChild.childNodes[2].tagName).toBe('FONT');
    await act(() => root.unmount());
  });

  it('does not transfer translated text to an ambiguous replacement child', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <span key="left">Left</span>
          {'Anchor text'}
          <span key="right">Right</span>
        </div>,
      ),
    );

    replaceTextWithTranslatedMarkup(container.firstChild.childNodes[1]);

    await act(() =>
      root.render(
        <div>
          <span key="left">Left</span>
          <button key="inserted">Inserted</button>
          {'Anchor text'}
          {'Anchor text'}
          <span key="right">Right</span>
        </div>,
      ),
    );

    expect(container.textContent).toBe(
      'LeftInsertedAnchor textAnchor textRight',
    );
    expect(container.querySelector('font')).toBeNull();
    await act(() => root.unmount());
  });

  it('restores the React order after an external move and a keyed reorder', async () => {
    const root = ReactDOMClient.createRoot(container);
    const renderOrder = order =>
      root.render(
        <ul>
          {order.map(id => (
            <li key={id} data-id={id}>
              {id}
            </li>
          ))}
        </ul>,
      );

    await act(() => renderOrder(['a', 'b', 'c']));
    const list = container.firstChild;
    list.insertBefore(list.lastChild, list.firstChild);
    expect(Array.from(list.children, node => node.dataset.id)).toEqual([
      'c',
      'a',
      'b',
    ]);

    await act(() => renderOrder(['b', 'a', 'c']));

    expect(Array.from(list.children, node => node.dataset.id)).toEqual([
      'b',
      'a',
      'c',
    ]);
    await act(() => root.unmount());
  });

  it('restores an external node move without a React update', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <ul>
          <li key="a">A</li>
          <li key="b">B</li>
          <li key="c">C</li>
        </ul>,
      ),
    );

    const list = container.firstChild;
    const originalChildren = Array.from(list.childNodes);
    list.insertBefore(list.lastChild, list.firstChild);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(Array.from(list.childNodes)).toEqual(originalChildren);
    await act(() => root.unmount());
  });

  it('repairs an external reorder during a later text update', async () => {
    const root = ReactDOMClient.createRoot(container);
    const render = suffix =>
      root.render(
        <ul>
          <li key="a">A{suffix}</li>
          <li key="b">B{suffix}</li>
          <li key="c">C{suffix}</li>
        </ul>,
      );

    await act(() => render('1'));
    const list = container.firstChild;
    list.insertBefore(list.lastChild, list.firstChild);

    await act(() => render('2'));

    expect(Array.from(list.children, node => node.textContent)).toEqual([
      'A2',
      'B2',
      'C2',
    ]);
    await act(() => root.unmount());
  });

  it('restores a managed node moved outside its React parent', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <span>First</span>
          <span>
            <i />
            Before
          </span>
        </div>,
      ),
    );

    const movedNode = container.firstChild.lastChild;
    const externalParent = document.createElement('aside');
    document.body.appendChild(externalParent);
    externalParent.appendChild(movedNode);

    await act(() =>
      root.render(
        <div>
          <span>First</span>
          <span>
            <i />
            After
          </span>
        </div>,
      ),
    );

    expect(container.firstChild.lastChild).toBe(movedNode);
    expect(container.textContent).toBe('FirstAfter');
    expect(externalParent.childNodes).toHaveLength(0);
    await act(() => root.unmount());
    document.body.removeChild(externalParent);
  });

  it('repairs translated text rendered through a Portal', async () => {
    const root = ReactDOMClient.createRoot(container);
    const portalContainer = document.createElement('div');
    document.body.appendChild(portalContainer);
    const render = text =>
      root.render(
        ReactDOM.createPortal(
          <div>
            <i />
            {text}
          </div>,
          portalContainer,
        ),
      );

    await act(() => render('Before'));
    replaceTextWithTranslatedMarkup(portalContainer.lastChild.childNodes[1]);

    await act(() => render('After'));

    expect(portalContainer.textContent).toBe('After');
    expect(portalContainer.firstChild.childNodes[1].nodeType).toBe(
      Node.TEXT_NODE,
    );
    await act(() => root.unmount());
    document.body.removeChild(portalContainer);
  });

  it('preserves translated text in a Portal without a React update', async () => {
    const root = ReactDOMClient.createRoot(container);
    const portalContainer = document.createElement('div');
    const externalSibling = document.createElement('aside');
    externalSibling.textContent = 'Outside the Portal';
    portalContainer.appendChild(externalSibling);
    document.body.appendChild(portalContainer);
    await act(() =>
      root.render(
        ReactDOM.createPortal(
          <div>
            <i />
            Portal text
          </div>,
          portalContainer,
        ),
      ),
    );

    replaceTextWithTranslatedMarkup(portalContainer.lastChild.childNodes[1]);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(portalContainer.textContent).toBe('Outside the Portaltranslated');
    expect(portalContainer.firstChild).toBe(externalSibling);
    expect(portalContainer.lastChild.childNodes[1].tagName).toBe('FONT');
    await act(() => root.unmount());
    document.body.removeChild(portalContainer);
  });

  it('updates text after the managed Text node was externally removed', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<div>Before</div>));
    container.firstChild.removeChild(container.firstChild.firstChild);

    await act(() => root.render(<div>After</div>));

    expect(container.textContent).toBe('After');
    await act(() => root.unmount());
  });

  it('repairs text after a concurrent update', async () => {
    const root = ReactDOMClient.createRoot(container);
    let setText;

    function App() {
      const [text, updateText] = React.useState('Before');
      setText = updateText;
      return <div>{text}</div>;
    }

    await act(() => root.render(<App />));
    replaceTextWithTranslatedMarkup(container.firstChild.firstChild);

    await act(() => {
      React.startTransition(() => setText('After concurrent render'));
    });

    expect(container.textContent).toBe('After concurrent render');
    await act(() => root.unmount());
  });

  it('repairs text inside a Suspense boundary', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <React.Suspense fallback={<span>Loading</span>}>
          <div>
            <i />
            Before
          </div>
        </React.Suspense>,
      ),
    );
    replaceTextWithTranslatedMarkup(container.firstChild.childNodes[1]);

    await act(() =>
      root.render(
        <React.Suspense fallback={<span>Loading</span>}>
          <div>
            <i />
            After
          </div>
        </React.Suspense>,
      ),
    );

    expect(container.textContent).toBe('After');
    await act(() => root.unmount());
  });

  it('hides and unhides a translated top-level Suspense text node', async () => {
    const root = ReactDOMClient.createRoot(container);
    let shouldSuspend = false;
    let resolveSuspense;
    const suspensePromise = new Promise(resolve => {
      resolveSuspense = resolve;
    });

    function PrimaryText() {
      if (shouldSuspend) {
        throw suspensePromise;
      }
      return 'Primary text';
    }

    const tree = () => (
      <React.Suspense fallback={<span>Loading</span>}>
        <PrimaryText />
      </React.Suspense>
    );

    await act(() => root.render(tree()));
    const textNode = getHostTextNodes(container)[0];
    const translatedStandIn = replaceTextWithTranslatedMarkup(textNode);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    shouldSuspend = true;
    await act(() => root.render(tree()));
    expect(container.querySelector('span').textContent).toBe('Loading');
    expect(translatedStandIn.style.display).toBe('none');

    shouldSuspend = false;
    await act(async () => {
      resolveSuspense();
      await suspensePromise;
    });

    expect(translatedStandIn.style.display).toBe('');
    expect(translatedStandIn.textContent).toBe('translated');
    await act(() => root.unmount());
  });

  it('recovers from translated server markup during hydration', async () => {
    const element = (
      <div>
        <i />
        Server text
      </div>
    );
    container.innerHTML = ReactDOMServer.renderToString(element);
    const textNode = getHostTextNodes(container)[0];
    replaceTextWithTranslatedMarkup(textNode);
    const recoverableErrors = [];

    let root;
    await act(async () => {
      root = ReactDOMClient.hydrateRoot(container, element, {
        onRecoverableError(error) {
          recoverableErrors.push(error);
        },
      });
    });

    await act(() => root.render(<div>Hydrated update</div>));

    expect(container.textContent).toBe('Hydrated update');
    expect(recoverableErrors.length).toBeGreaterThan(0);
    await act(() => root.unmount());
  });

  it('preserves hydrated Suspense ranges while repairing external text changes', async () => {
    const element = (
      <div>
        <React.Suspense fallback={<span>Loading first</span>}>
          First boundary
        </React.Suspense>
        <React.Suspense fallback={<span>Loading second</span>}>
          Second boundary
        </React.Suspense>
      </div>
    );
    container.innerHTML = ReactDOMServer.renderToString(element);
    let root;
    await act(async () => {
      root = ReactDOMClient.hydrateRoot(container, element);
    });

    const parent = container.firstChild;
    const firstText = getHostTextNodes(parent).find(
      node => node.nodeValue === 'First boundary',
    );
    const secondText = getHostTextNodes(parent).find(
      node => node.nodeValue === 'Second boundary',
    );
    const suspenseMarkers = Array.from(parent.childNodes).filter(
      node => node.nodeType === Node.COMMENT_NODE,
    );
    expect(suspenseMarkers.length).toBeGreaterThanOrEqual(4);

    replaceTextWithTranslatedMarkup(firstText);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(firstText.parentNode).toBeNull();
    expect(parent.querySelector('font').textContent).toBe('translated');
    expect(
      Array.from(parent.childNodes).filter(
        node => node.nodeType === Node.COMMENT_NODE,
      ),
    ).toEqual(suspenseMarkers);

    parent.appendChild(secondText);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(firstText.parentNode).toBeNull();
    expect(secondText.parentNode).toBe(parent);
    expect(parent.querySelector('font').textContent).toBe('translated');
    const repairedChildren = Array.from(parent.childNodes);
    expect(
      repairedChildren.filter(node => node.nodeType === Node.COMMENT_NODE),
    ).toEqual(suspenseMarkers);
    expect(repairedChildren.indexOf(secondText)).toBeGreaterThan(
      repairedChildren.indexOf(suspenseMarkers[2]),
    );
    expect(repairedChildren.indexOf(secondText)).toBeLessThan(
      repairedChildren.indexOf(suspenseMarkers[3]),
    );
    await act(() => root.unmount());
  });

  it('restores an externally removed hydrated Suspense end marker', async () => {
    const element = (
      <div>
        <React.Suspense fallback={<span>Loading first</span>}>
          First boundary
        </React.Suspense>
        <React.Suspense fallback={<span>Loading second</span>}>
          Second boundary
        </React.Suspense>
      </div>
    );
    container.innerHTML = ReactDOMServer.renderToString(element);
    let root;
    await act(async () => {
      root = ReactDOMClient.hydrateRoot(container, element);
    });

    const parent = container.firstChild;
    const suspenseMarkers = Array.from(parent.childNodes).filter(
      node => node.nodeType === Node.COMMENT_NODE,
    );
    expect(suspenseMarkers.length).toBeGreaterThanOrEqual(4);
    const endMarker = suspenseMarkers[3];
    expect(endMarker.data).toBe('/$');

    endMarker.remove();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(endMarker.parentNode).toBe(parent);
    expect(
      Array.from(parent.childNodes).filter(
        node => node.nodeType === Node.COMMENT_NODE,
      ),
    ).toEqual(suspenseMarkers);
    await act(() => root.unmount());
  });

  it('preserves host node identity, focus, and event handling after text repair', async () => {
    const root = ReactDOMClient.createRoot(container);
    let setText;

    function App() {
      const [text, updateText] = React.useState('Before');
      const [count, updateCount] = React.useState(0);
      setText = updateText;
      return (
        <div>
          <input defaultValue="kept value" />
          <span>
            <i />
            {text}
          </span>
          <button onClick={() => updateCount(count + 1)}>{count}</button>
        </div>
      );
    }

    await act(() => root.render(<App />));
    const input = container.querySelector('input');
    const button = container.querySelector('button');
    document.body.appendChild(container);
    input.focus();
    replaceTextWithTranslatedMarkup(
      container.querySelector('span').childNodes[1],
    );

    await act(() => setText('After'));

    expect(container.textContent).toBe('After0');
    expect(container.querySelector('input')).toBe(input);
    expect(input.value).toBe('kept value');
    expect(document.activeElement).toBe(input);

    await act(() => button.click());
    expect(container.querySelector('button').textContent).toBe('1');
    await act(() => root.unmount());
    document.body.removeChild(container);
  });

  it('preserves user edits inside nested contentEditable children', async () => {
    const root = ReactDOMClient.createRoot(container);
    const editable = text => (
      <div contentEditable="true" suppressContentEditableWarning={true}>
        <span>{text}</span>
      </div>
    );
    await act(() => root.render(editable('React text')));

    const textNode = container.firstChild.firstChild.firstChild;
    textNode.nodeValue = 'User edit';
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toBe('User edit');

    await act(() =>
      root.render(
        <div contentEditable="true" suppressContentEditableWarning={true}>
          <span>React text</span>
          <b>New sibling</b>
        </div>,
      ),
    );

    expect(container.textContent).toBe('User editNew sibling');
    await act(() => root.unmount());
  });

  it('preserves user edits inside an editable ancestor outside the React root', async () => {
    const editableAncestor = document.createElement('div');
    editableAncestor.setAttribute('contenteditable', '');
    editableAncestor.appendChild(container);
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<span>React text</span>));

    const textNode = container.firstChild.firstChild;
    textNode.nodeValue = 'User edit';
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toBe('User edit');
    expect(container.firstChild.firstChild).toBe(textNode);
    await act(() => root.unmount());
    editableAncestor.remove();
  });

  it('disconnects a Portal observer when the Portal is removed', async () => {
    const root = ReactDOMClient.createRoot(container);
    const portalContainer = document.createElement('div');
    const disconnect = jest.spyOn(MutationObserver.prototype, 'disconnect');
    document.body.appendChild(portalContainer);

    try {
      await act(() =>
        root.render(
          ReactDOM.createPortal(<span>Portal text</span>, portalContainer),
        ),
      );
      disconnect.mockClear();

      await act(() => root.render(<div>Root remains mounted</div>));

      expect(disconnect).toHaveBeenCalledTimes(1);
    } finally {
      disconnect.mockRestore();
      await act(() => root.unmount());
      portalContainer.remove();
    }
  });

  it('keeps the normal text and child update path unchanged', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <span key="first">First</span>
          <span key="second">Second</span>
        </div>,
      ),
    );
    const first = container.firstChild.firstChild;

    await act(() =>
      root.render(
        <div>
          <span key="second">Updated second</span>
          <span key="first">Updated first</span>
        </div>,
      ),
    );

    expect(
      Array.from(container.firstChild.children, node => node.textContent),
    ).toEqual(['Updated second', 'Updated first']);
    expect(container.firstChild.lastChild).toBe(first);
    await act(() => root.unmount());
  });
});
