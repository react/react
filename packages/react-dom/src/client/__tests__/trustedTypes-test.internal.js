/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

describe('when Trusted Types are available in global object', () => {
  let React;
  let ReactDOMClient;
  let act;
  let assertConsoleErrorDev;
  let container;
  let ttObject1;
  let ttObject2;

  beforeEach(() => {
    jest.resetModules();
    container = document.createElement('div');
    const fakeTTObjects = new Set();
    window.trustedTypes = {
      isHTML: function (value) {
        if (this !== window.trustedTypes) {
          throw new Error(this);
        }
        return fakeTTObjects.has(value);
      },
      isScript: () => false,
      isScriptURL: () => false,
    };
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    ({act, assertConsoleErrorDev} = require('internal-test-utils'));
    ttObject1 = {
      toString() {
        return '<b>Hi</b>';
      },
    };
    ttObject2 = {
      toString() {
        return '<b>Bye</b>';
      },
    };
    fakeTTObjects.add(ttObject1);
    fakeTTObjects.add(ttObject2);
  });

  afterEach(() => {
    delete window.trustedTypes;
  });

  it('should not stringify trusted values for dangerouslySetInnerHTML', async () => {
    const innerHTMLDescriptor = Object.getOwnPropertyDescriptor(
      Element.prototype,
      'innerHTML',
    );
    try {
      const innerHTMLCalls = [];
      Object.defineProperty(Element.prototype, 'innerHTML', {
        get() {
          return innerHTMLDescriptor.get.apply(this, arguments);
        },
        set(value) {
          innerHTMLCalls.push(value);
          return innerHTMLDescriptor.set.apply(this, arguments);
        },
      });
      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<div dangerouslySetInnerHTML={{__html: ttObject1}} />);
      });

      expect(container.innerHTML).toBe('<div><b>Hi</b></div>');
      expect(innerHTMLCalls.length).toBe(1);
      // Ensure it didn't get stringified when passed to a DOM sink:
      expect(innerHTMLCalls[0]).toBe(ttObject1);

      innerHTMLCalls.length = 0;
      await act(() => {
        root.render(<div dangerouslySetInnerHTML={{__html: ttObject2}} />);
      });

      expect(container.innerHTML).toBe('<div><b>Bye</b></div>');
      expect(innerHTMLCalls.length).toBe(1);
      // Ensure it didn't get stringified when passed to a DOM sink:
      expect(innerHTMLCalls[0]).toBe(ttObject2);
    } finally {
      Object.defineProperty(
        Element.prototype,
        'innerHTML',
        innerHTMLDescriptor,
      );
    }
  });

  it('should not stringify trusted values for setAttribute (unknown attribute)', async () => {
    const setAttribute = Element.prototype.setAttribute;
    try {
      const setAttributeCalls = [];
      Element.prototype.setAttribute = function (name, value) {
        setAttributeCalls.push([this, name.toLowerCase(), value]);
        return setAttribute.apply(this, arguments);
      };
      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<div data-foo={ttObject1} />);
      });

      expect(container.innerHTML).toBe('<div data-foo="<b>Hi</b>"></div>');
      expect(setAttributeCalls.length).toBe(1);
      expect(setAttributeCalls[0][0]).toBe(container.firstChild);
      expect(setAttributeCalls[0][1]).toBe('data-foo');
      // Ensure it didn't get stringified when passed to a DOM sink:
      expect(setAttributeCalls[0][2]).toBe(ttObject1);

      setAttributeCalls.length = 0;
      await act(() => {
        root.render(<div data-foo={ttObject2} />);
      });

      expect(setAttributeCalls.length).toBe(1);
      expect(setAttributeCalls[0][0]).toBe(container.firstChild);
      expect(setAttributeCalls[0][1]).toBe('data-foo');
      // Ensure it didn't get stringified when passed to a DOM sink:
      expect(setAttributeCalls[0][2]).toBe(ttObject2);
    } finally {
      Element.prototype.setAttribute = setAttribute;
    }
  });

  it('should not stringify trusted values for setAttribute (known attribute)', async () => {
    const setAttribute = Element.prototype.setAttribute;
    try {
      const setAttributeCalls = [];
      Element.prototype.setAttribute = function (name, value) {
        setAttributeCalls.push([this, name.toLowerCase(), value]);
        return setAttribute.apply(this, arguments);
      };
      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<div className={ttObject1} />);
      });

      expect(container.innerHTML).toBe('<div class="<b>Hi</b>"></div>');
      expect(setAttributeCalls.length).toBe(1);
      expect(setAttributeCalls[0][0]).toBe(container.firstChild);
      expect(setAttributeCalls[0][1]).toBe('class');
      // Ensure it didn't get stringified when passed to a DOM sink:
      expect(setAttributeCalls[0][2]).toBe(ttObject1);

      setAttributeCalls.length = 0;
      await act(() => {
        root.render(<div className={ttObject2} />);
      });

      expect(setAttributeCalls.length).toBe(1);
      expect(setAttributeCalls[0][0]).toBe(container.firstChild);
      expect(setAttributeCalls[0][1]).toBe('class');
      // Ensure it didn't get stringified when passed to a DOM sink:
      expect(setAttributeCalls[0][2]).toBe(ttObject2);
    } finally {
      Element.prototype.setAttribute = setAttribute;
    }
  });

  it('should not stringify trusted values for setAttributeNS', async () => {
    const setAttributeNS = Element.prototype.setAttributeNS;
    try {
      const setAttributeNSCalls = [];
      Element.prototype.setAttributeNS = function (ns, name, value) {
        setAttributeNSCalls.push([this, ns, name, value]);
        return setAttributeNS.apply(this, arguments);
      };
      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<svg xlinkHref={ttObject1} />);
      });

      expect(container.innerHTML).toBe('<svg xlink:href="<b>Hi</b>"></svg>');
      expect(setAttributeNSCalls.length).toBe(1);
      expect(setAttributeNSCalls[0][0]).toBe(container.firstChild);
      expect(setAttributeNSCalls[0][1]).toBe('http://www.w3.org/1999/xlink');
      expect(setAttributeNSCalls[0][2]).toBe('xlink:href');
      // Ensure it didn't get stringified when passed to a DOM sink:
      expect(setAttributeNSCalls[0][3]).toBe(ttObject1);

      setAttributeNSCalls.length = 0;
      await act(() => {
        root.render(<svg xlinkHref={ttObject2} />);
      });

      expect(setAttributeNSCalls.length).toBe(1);
      expect(setAttributeNSCalls[0][0]).toBe(container.firstChild);
      expect(setAttributeNSCalls[0][1]).toBe('http://www.w3.org/1999/xlink');
      expect(setAttributeNSCalls[0][2]).toBe('xlink:href');
      // Ensure it didn't get stringified when passed to a DOM sink:
      expect(setAttributeNSCalls[0][3]).toBe(ttObject2);
    } finally {
      Element.prototype.setAttributeNS = setAttributeNS;
    }
  });

  it('should warn once when rendering script tag in jsx on client', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(<script>alert("I am not executed")</script>);
    });
    assertConsoleErrorDev([
      'Encountered a script tag while rendering React component. ' +
        'Scripts inside React components are never executed when rendering ' +
        'on the client. Consider using template tag instead ' +
        '(https://developer.mozilla.org/en-US/docs/Web/HTML/Element/template).\n' +
        '    in script (at **)',
    ]);

    // check that the warning is printed only once
    await act(() => {
      root.render(<script>alert("I am not executed")</script>);
    });
  });

  it('should not warn when rendering a data block script tag', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(
        <script type="application/json">{'{"key": "value"}'}</script>,
      );
    });
  });

  it('should not warn when rendering a ld+json script tag', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(
        <script type="application/ld+json">
          {'{"@context": "https://schema.org"}'}
        </script>,
      );
    });
  });

  it('should render and update data block scripts without HTML or script sinks', async () => {
    const innerHTMLDescriptor = Object.getOwnPropertyDescriptor(
      Element.prototype,
      'innerHTML',
    );
    const textContentDescriptor = Object.getOwnPropertyDescriptor(
      Node.prototype,
      'textContent',
    );
    const innerHTMLAssignments = [];
    const scriptTextContentAssignments = [];
    try {
      Object.defineProperty(Element.prototype, 'innerHTML', {
        get() {
          return innerHTMLDescriptor.get.apply(this, arguments);
        },
        set(value) {
          innerHTMLAssignments.push(value);
          return innerHTMLDescriptor.set.apply(this, arguments);
        },
      });
      Object.defineProperty(Node.prototype, 'textContent', {
        get() {
          return textContentDescriptor.get.apply(this, arguments);
        },
        set(value) {
          if (this.nodeName === 'SCRIPT') {
            scriptTextContentAssignments.push(value);
          }
          return textContentDescriptor.set.apply(this, arguments);
        },
      });

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<script type="application/json" />);
      });
      expect(container.firstChild.textContent).toBe('');

      await act(() => {
        root.render(
          <script type="application/json">{'{"message":"hello"}'}</script>,
        );
      });
      expect(container.firstChild.textContent).toBe('{"message":"hello"}');

      await act(() => {
        root.render(<script type="application/json">updated</script>);
      });
      expect(container.firstChild.textContent).toBe('updated');

      await act(() => {
        root.render(<script type="application/json" />);
      });
      expect(container.firstChild.textContent).toBe('');
      expect(innerHTMLAssignments).toEqual([]);
      expect(scriptTextContentAssignments).toEqual([]);
    } finally {
      Object.defineProperty(
        Element.prototype,
        'innerHTML',
        innerHTMLDescriptor,
      );
      Object.defineProperty(
        Node.prototype,
        'textContent',
        textContentDescriptor,
      );
    }
  });

  it('should keep client-rendered scripts inert across type updates', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(
        <script type="application/json">
          {'window.__reactScriptExecuted = true'}
        </script>,
      );
    });
    const script = container.firstChild;
    await act(() => {
      root.render(<script>window.__reactScriptExecuted = true</script>);
    });
    expect(container.firstChild).toBe(script);
    expect(script.hasAttribute('type')).toBe(false);
    expect(window.__reactScriptExecuted).toBe(undefined);
    delete window.__reactScriptExecuted;
  });

  it('should preserve customized built-in options for data block scripts', async () => {
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(
        <script is="x-data-script" type="application/json">
          {'{"message":"hello"}'}
        </script>,
      );
    });
    expect(container.firstChild.getAttribute('is')).toBe('x-data-script');
    expect(container.firstChild.textContent).toBe('{"message":"hello"}');
  });

  it('should keep whitespace-padded JavaScript MIME types inert', async () => {
    const innerHTMLDescriptor = Object.getOwnPropertyDescriptor(
      Element.prototype,
      'innerHTML',
    );
    const innerHTMLAssignments = [];
    try {
      Object.defineProperty(Element.prototype, 'innerHTML', {
        get() {
          return innerHTMLDescriptor.get.apply(this, arguments);
        },
        set(value) {
          innerHTMLAssignments.push(value);
          return innerHTMLDescriptor.set.apply(this, arguments);
        },
      });

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(
          <script type=" text/javascript ">
            window.__reactScriptExecuted = true
          </script>,
        );
      });
      assertConsoleErrorDev([
        'Encountered a script tag while rendering React component. ' +
          'Scripts inside React components are never executed when rendering ' +
          'on the client. Consider using template tag instead ' +
          '(https://developer.mozilla.org/en-US/docs/Web/HTML/Element/template).\n' +
          '    in script (at **)',
      ]);
      expect(innerHTMLAssignments).toEqual(['<script></script>']);
      expect(window.__reactScriptExecuted).toBe(undefined);
    } finally {
      Object.defineProperty(
        Element.prototype,
        'innerHTML',
        innerHTMLDescriptor,
      );
    }
    delete window.__reactScriptExecuted;
  });

  it('should hydrate and update data block scripts', async () => {
    const serverScript = document.createElement('script');
    serverScript.setAttribute('type', 'application/json');
    serverScript.appendChild(document.createTextNode('{"message":"server"}'));
    container.appendChild(serverScript);

    let root;
    await act(() => {
      root = ReactDOMClient.hydrateRoot(
        container,
        <script type="application/json">{'{"message":"server"}'}</script>,
      );
    });
    expect(container.firstChild).toBe(serverScript);
    expect(serverScript.textContent).toBe('{"message":"server"}');

    await act(() => {
      root.render(
        <script type="application/json">{'{"message":"client"}'}</script>,
      );
    });
    expect(container.firstChild).toBe(serverScript);
    expect(serverScript.textContent).toBe('{"message":"client"}');
  });
});
