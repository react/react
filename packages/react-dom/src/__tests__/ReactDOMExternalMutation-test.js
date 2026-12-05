/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

let React;
let ReactDOM;
let ReactDOMClient;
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

async function flushMutationObservers() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('ReactDOM external text mutations', () => {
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

  it('updates the visible text after Google Translate replaces its Text node', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <i />
          Original
        </div>,
      ),
    );
    replaceTextWithTranslatedMarkup(container.firstChild.childNodes[1]);

    await act(() =>
      root.render(
        <div>
          <i />
          Updated
        </div>,
      ),
    );

    expect(container.textContent).toBe('Updated');
    expect(container.firstChild.childNodes[1].nodeType).toBe(Node.TEXT_NODE);
    await act(() => root.unmount());
  });

  it('recovers text removed by a connected callback before the next commit', async () => {
    const tagName = 'x-remove-text-on-connect';
    if (!customElements.get(tagName)) {
      customElements.define(
        tagName,
        class extends HTMLElement {
          connectedCallback() {
            const parent = this.parentNode;
            if (parent !== null) {
              const textNode = parent.lastChild;
              if (textNode !== null && textNode.nodeType === Node.TEXT_NODE) {
                parent.removeChild(textNode);
              }
            }
          }
        },
      );
    }

    const root = ReactDOMClient.createRoot(container);
    document.body.appendChild(container);
    try {
      await act(() => {
        ReactDOM.flushSync(() =>
          root.render(
            <div>
              <x-remove-text-on-connect />
              <i />
              Original
            </div>,
          ),
        );
        expect(container.textContent).toBe('Original');
        ReactDOM.flushSync(() =>
          root.render(
            <div>
              <x-remove-text-on-connect />
              <i />
              Updated
            </div>,
          ),
        );
      });

      expect(container.textContent).toBe('Updated');
    } finally {
      await act(() => root.unmount());
      container.remove();
    }
  });

  it('keeps translated output when React commits the same source text', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div data-version="0">
          <i />
          Original
        </div>,
      ),
    );
    replaceTextWithTranslatedMarkup(container.firstChild.childNodes[1]);
    await flushMutationObservers();

    await act(() =>
      root.render(
        <div data-version="1">
          <i />
          Original
        </div>,
      ),
    );

    expect(container.textContent).toBe('translated');
    expect(container.querySelector('font')).not.toBeNull();
    await act(() => root.unmount());
  });

  it('updates translated text during a concurrent update', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div data-version="0">
          <i />
          Original
        </div>,
      ),
    );
    replaceTextWithTranslatedMarkup(container.firstChild.childNodes[1]);
    await flushMutationObservers();

    await act(() =>
      React.startTransition(() =>
        root.render(
          <div data-version="1">
            <i />
            Updated
          </div>,
        ),
      ),
    );

    expect(container.textContent).toBe('Updated');
    expect(container.querySelector('font')).toBeNull();
    await act(() => root.unmount());
  });

  it('updates translated text inside a portal', async () => {
    const root = ReactDOMClient.createRoot(container);
    const portalContainer = document.createElement('div');
    await act(() =>
      root.render(
        <section>
          {ReactDOM.createPortal(
            <div>
              <i />
              First
            </div>,
            portalContainer,
            'first',
          )}
          {ReactDOM.createPortal(
            <div>
              <i />
              Original
            </div>,
            portalContainer,
            'second',
          )}
        </section>,
      ),
    );
    replaceTextWithTranslatedMarkup(portalContainer.lastChild.childNodes[1]);
    await flushMutationObservers();

    await act(() =>
      root.render(
        <section>
          {ReactDOM.createPortal(
            <div>
              <i />
              First
            </div>,
            portalContainer,
            'first',
          )}
          {ReactDOM.createPortal(
            <div>
              <i />
              Updated
            </div>,
            portalContainer,
            'second',
          )}
        </section>,
      ),
    );

    expect(portalContainer.textContent).toBe('FirstUpdated');
    await act(() => root.unmount());
  });

  it('keeps observing portals that share a host parent', async () => {
    const root = ReactDOMClient.createRoot(container);
    const render = (includeDocumentPortal, text) => (
      <section>
        {includeDocumentPortal &&
          ReactDOM.createPortal(<span>Temporary</span>, document, 'document')}
        {ReactDOM.createPortal(
          <div data-testid="body-portal">
            <i />
            {text}
          </div>,
          document.body,
          'body',
        )}
      </section>
    );

    await act(() => root.render(render(true, 'Original')));
    await act(() => root.render(render(false, 'Original')));

    const textNode = document.body.querySelector('[data-testid="body-portal"]')
      .childNodes[1];
    replaceTextWithTranslatedMarkup(textNode);
    await flushMutationObservers();

    await act(() => root.render(render(false, 'Updated')));

    expect(
      document.body.querySelector('[data-testid="body-portal"]').textContent,
    ).toBe('Updated');
    await act(() => root.unmount());
  });

  // @gate !disableCommentsAsDOMContainers
  it('moves translated text before a comment container anchor', async () => {
    const commentContainer = document.createElement('div');
    commentContainer.innerHTML = 'A<!-- react-mount-point-unstable -->B';
    const comment = commentContainer.childNodes[1];

    function Character({children}) {
      return children;
    }
    function list(chars) {
      return chars
        .split('')
        .map(char => <Character key={char}>{char}</Character>);
    }

    const root = ReactDOMClient.createRoot(comment);
    await act(() => root.render(list('aeiou')));

    replaceTextWithTranslatedMarkup(commentContainer.childNodes[1]);
    await flushMutationObservers();

    await act(() => root.render(list('yea')));

    expect(commentContainer.textContent).toBe('AyetranslatedB');
    expect(commentContainer.childNodes[3].nodeName).toBe('FONT');
    expect(commentContainer.childNodes[3].textContent).toBe('translated');
    await act(() => root.unmount());
  });

  it('updates translated text after hydration', async () => {
    const markup = ReactDOMServer.renderToString(
      <div>
        <i />
        Original
      </div>,
    );
    container.innerHTML = markup;
    let root;
    await act(() => {
      root = ReactDOMClient.hydrateRoot(
        container,
        <div>
          <i />
          Original
        </div>,
      );
    });
    replaceTextWithTranslatedMarkup(container.firstChild.childNodes[1]);
    await flushMutationObservers();

    await act(() =>
      root.render(
        <div>
          <i />
          Updated
        </div>,
      ),
    );

    expect(container.textContent).toBe('Updated');
    await act(() => root.unmount());
  });

  it('restores a translated text node when a Suspense tree is revealed', async () => {
    const root = ReactDOMClient.createRoot(container);
    let shouldSuspend = false;
    let resolve;
    const promise = new Promise(r => {
      resolve = r;
    });
    function Child() {
      if (shouldSuspend) {
        throw promise;
      }
      return (
        <div>
          <i />
          Original
        </div>
      );
    }
    await act(() =>
      root.render(
        <React.Suspense fallback={<span>Loading</span>}>
          <Child />
        </React.Suspense>,
      ),
    );
    replaceTextWithTranslatedMarkup(
      container.querySelector('div').childNodes[1],
    );
    await flushMutationObservers();

    shouldSuspend = true;
    await act(() =>
      root.render(
        <React.Suspense fallback={<span>Loading</span>}>
          <Child />
        </React.Suspense>,
      ),
    );
    shouldSuspend = false;
    resolve();
    await act(() => promise);

    expect(container.textContent).toBe('translated');
    await act(() => root.unmount());
  });

  it('removes a translated Text node when its conditional child is removed', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <i />
          {true ? 'Original' : null}
        </div>,
      ),
    );
    replaceTextWithTranslatedMarkup(container.firstChild.childNodes[1]);
    await flushMutationObservers();

    await act(() =>
      root.render(
        <div>
          <i />
          {false ? 'Original' : null}
        </div>,
      ),
    );

    expect(container.textContent).toBe('');
    expect(container.querySelector('font')).toBeNull();
    await act(() => root.unmount());
  });

  it('inserts before a translated Text node and commits current text in order', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <i />
          Original
          <b />
        </div>,
      ),
    );
    replaceTextWithTranslatedMarkup(container.firstChild.childNodes[1]);
    await flushMutationObservers();

    await act(() =>
      root.render(
        <div>
          <i />
          <em>Inserted</em>Original
          <b />
        </div>,
      ),
    );

    expect(
      Array.from(container.firstChild.childNodes).map(node => node.nodeName),
    ).toEqual(['I', 'EM', '#text', 'B']);
    expect(container.textContent).toBe('InsertedOriginal');
    await act(() => root.unmount());
  });

  it('restores an externally removed Text node before a later React update', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <i />
          Original
          <b />
        </div>,
      ),
    );
    const textNode = container.firstChild.childNodes[1];
    textNode.remove();
    await flushMutationObservers();

    await act(() =>
      root.render(
        <div>
          <i />
          Updated
          <b />
        </div>,
      ),
    );

    expect(container.textContent).toBe('Updated');
    expect(container.firstChild.childNodes[1].nodeType).toBe(Node.TEXT_NODE);
    await act(() => root.unmount());
  });

  it('restores an externally moved Text node to its React position', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <i />
          Original
          <b />
        </div>,
      ),
    );
    const parent = container.firstChild;
    const textNode = parent.childNodes[1];
    parent.appendChild(textNode);
    await flushMutationObservers();

    expect(Array.from(parent.childNodes).map(node => node.nodeName)).toEqual([
      'I',
      '#text',
      'B',
    ]);
    await act(() => root.unmount());
  });

  it('preserves the normal DOM update path', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <i />
          Before
          <b />
        </div>,
      ),
    );

    await act(() =>
      root.render(
        <div>
          <i />
          <em>Inserted</em>After
          <b />
        </div>,
      ),
    );

    expect(container.textContent).toBe('InsertedAfter');
    expect(
      Array.from(container.firstChild.children).map(node => node.tagName),
    ).toEqual(['I', 'EM', 'B']);
    await act(() => root.unmount());
  });

  it('preserves focus and event handling around translated text', async () => {
    const root = ReactDOMClient.createRoot(container);
    let clicks = 0;
    document.body.appendChild(container);
    await act(() =>
      root.render(
        <div>
          <button onClick={() => clicks++}>
            <i />
            Original
          </button>
          <input />
        </div>,
      ),
    );
    const button = container.querySelector('button');
    const input = container.querySelector('input');
    replaceTextWithTranslatedMarkup(button.childNodes[1]);
    await flushMutationObservers();
    input.focus();

    await act(() =>
      root.render(
        <div>
          <button onClick={() => clicks++}>
            <i />
            Updated
          </button>
          <input />
        </div>,
      ),
    );
    button.dispatchEvent(new MouseEvent('click', {bubbles: true}));

    expect(container.textContent).toBe('Updated');
    expect(document.activeElement).toBe(input);
    expect(clicks).toBe(1);
    await act(() => root.unmount());
    document.body.removeChild(container);
  });

  it('disconnects the root observer when the root is unmounted', async () => {
    const disconnect = jest.spyOn(MutationObserver.prototype, 'disconnect');
    const root = ReactDOMClient.createRoot(container);
    try {
      await act(() =>
        root.render(
          <div>
            <i />
            Text
          </div>,
        ),
      );

      await act(() => root.unmount());

      expect(disconnect).toHaveBeenCalledTimes(1);
    } finally {
      disconnect.mockRestore();
    }
  });

  it('does not mistake nested-root Text moves for external mutations', async () => {
    const outerRoot = ReactDOMClient.createRoot(container);
    await act(() => outerRoot.render(<div />));

    const innerContainer = container.firstChild;
    const innerRoot = ReactDOMClient.createRoot(innerContainer);
    const renderOrder = labels => (
      <span>
        {labels.map(label => (
          <React.Fragment key={label}>
            <i />
            {label}
          </React.Fragment>
        ))}
      </span>
    );
    await act(() => innerRoot.render(renderOrder(['Alpha', 'Bravo'])));

    const innerSpan = innerContainer.firstChild;
    replaceTextWithTranslatedMarkup(innerSpan.childNodes[1]);
    await flushMutationObservers();

    await act(() => innerRoot.render(renderOrder(['Bravo', 'Alpha'])));

    expect(innerSpan.textContent).toBe('Bravotranslated');
    expect(Array.from(innerSpan.childNodes).map(node => node.nodeName)).toEqual(
      ['I', '#text', 'I', 'FONT'],
    );
    await act(() => innerRoot.unmount());
    await act(() => outerRoot.unmount());
  });

  it('does not replay a nested-root mutation after a synchronous commit', async () => {
    const outerRoot = ReactDOMClient.createRoot(container);
    await act(() => outerRoot.render(<div />));

    const innerContainer = container.firstChild;
    const innerRoot = ReactDOMClient.createRoot(innerContainer);
    const render = inserted => (
      <span>
        <i />
        Alpha
        {inserted ? <strong>Inserted</strong> : null}
        <em>Middle</em>
        <b />
        Bravo
      </span>
    );
    await act(() => innerRoot.render(render(false)));

    const innerSpan = innerContainer.firstChild;
    const alphaText = innerSpan.childNodes[1];
    await act(() => {
      innerSpan.appendChild(alphaText);
      ReactDOM.flushSync(() => innerRoot.render(render(true)));
    });

    expect(innerSpan.textContent).toBe('AlphaInsertedMiddleBravo');
    expect(innerSpan.childNodes[1]).toBe(alphaText);
    expect(Array.from(innerSpan.childNodes).map(node => node.nodeName)).toEqual(
      ['I', '#text', 'STRONG', 'EM', 'B', '#text'],
    );
    await act(() => innerRoot.unmount());
    await act(() => outerRoot.unmount());
  });

  ['true', 'plaintext-only'].forEach(contentEditable => {
    it(`leaves externally edited text alone in contentEditable=${contentEditable}`, async () => {
      const root = ReactDOMClient.createRoot(container);
      const editableContainer = document.createElement('div');
      editableContainer.setAttribute('contenteditable', contentEditable);
      document.body.appendChild(editableContainer);

      await act(() =>
        root.render(
          <section>
            {ReactDOM.createPortal(
              <div>
                <i />
                Original
              </div>,
              editableContainer,
            )}
          </section>,
        ),
      );

      const textNode = editableContainer.firstChild.childNodes[1];
      const translated = replaceTextWithTranslatedMarkup(textNode);
      await flushMutationObservers();

      expect(textNode.parentNode).toBeNull();
      expect(translated.parentNode).toBe(editableContainer.firstChild);
      expect(editableContainer.textContent).toBe('translated');

      await act(() => root.unmount());
      document.body.removeChild(editableContainer);
    });
  });
});
