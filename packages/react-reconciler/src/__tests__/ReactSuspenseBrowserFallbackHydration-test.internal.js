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
let ReactDOMFizzServer;
let Suspense;
let use;
let browser;
let act;
let container;

describe('ReactSuspenseBrowserFallbackHydration', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    ReactDOMFizzServer = require('react-dom/server');
    const ReactDOM = require('react-dom');
    Suspense = React.Suspense;
    use = React.use;
    browser = ReactDOM.browser;
    act = require('internal-test-utils').act;
    container = document.createElement('div');
  });

  // @gate enableHydration
  it('preserves SSR fallback DOM when use(browser()) boundary re-suspends on a client promise', async () => {
    let mountCount = 0;
    function Fallback() {
      React.useEffect(() => {
        mountCount++;
      }, []);
      return <div data-testid="fallback">Loading...</div>;
    }

    let resolveClient;
    const clientPromise = new Promise(resolve => {
      resolveClient = resolve;
    });

    function ClientOnly() {
      use(browser());
      const value = use(clientPromise);
      return <div>{value}</div>;
    }

    function App() {
      return (
        <Suspense fallback={<Fallback />}>
          <ClientOnly />
        </Suspense>
      );
    }

    const html = ReactDOMFizzServer.renderToString(<App />);
    container.innerHTML = html;

    const ssrFallbackNode = container.querySelector('[data-testid="fallback"]');
    expect(ssrFallbackNode).not.toBeNull();
    expect(mountCount).toBe(0);

    await act(async () => {
      ReactDOMClient.hydrateRoot(container, <App />);
    });

    // The server-rendered fallback DOM node must remain untouched without remounting.
    expect(container.querySelector('[data-testid="fallback"]')).toBe(
      ssrFallbackNode,
    );
    expect(mountCount).toBe(0);

    await act(async () => {
      resolveClient('Loaded');
    });

    expect(container.textContent).toBe('Loaded');
  });
});
