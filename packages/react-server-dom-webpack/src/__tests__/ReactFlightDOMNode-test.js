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

import fs from 'fs';
import os from 'os';
import path from 'path';
import {patchSetImmediate} from '../../../../scripts/jest/patchSetImmediate';

let clientExports;
let webpackMap;
let webpackModules;
let webpackModuleLoading;
let React;
let ReactDOMServer;
let ReactDOMFizzStatic;
let ReactServer;
let ReactServerDOMServer;
let ReactServerDOMStaticServer;
let ReactServerDOMClient;
let Stream;
let use;
let assertConsoleErrorDev;
let serverAct;
let getDebugInfo;

// We test pass-through without encoding strings but it should work without it too.
const streamOptions = {
  objectMode: true,
};

describe('ReactFlightDOMNode', () => {
  beforeEach(() => {
    jest.resetModules();

    patchSetImmediate();
    serverAct = require('internal-test-utils').serverAct;

    // Simulate the condition resolution
    jest.mock('react', () => require('react/react.react-server'));
    jest.mock('react-server-dom-webpack/server', () =>
      jest.requireActual('react-server-dom-webpack/server.node'),
    );
    ReactServer = require('react');
    ReactServerDOMServer = require('react-server-dom-webpack/server');
    jest.mock('react-server-dom-webpack/static', () =>
      jest.requireActual('react-server-dom-webpack/static.node'),
    );
    ReactServerDOMStaticServer = require('react-server-dom-webpack/static');

    const WebpackMock = require('./utils/WebpackMock');
    clientExports = WebpackMock.clientExports;
    webpackMap = WebpackMock.webpackMap;
    webpackModules = WebpackMock.webpackModules;
    webpackModuleLoading = WebpackMock.moduleLoading;

    jest.resetModules();
    __unmockReact();
    jest.unmock('react-server-dom-webpack/server');
    jest.mock('react-server-dom-webpack/client', () =>
      jest.requireActual('react-server-dom-webpack/client.node'),
    );

    React = require('react');
    ReactDOMServer = require('react-dom/server.node');
    ReactDOMFizzStatic = require('react-dom/static');
    ReactServerDOMClient = require('react-server-dom-webpack/client');
    Stream = require('stream');
    use = React.use;

    const InternalTestUtils = require('internal-test-utils');
    assertConsoleErrorDev = InternalTestUtils.assertConsoleErrorDev;
    getDebugInfo = InternalTestUtils.getDebugInfo.bind(null, {
      ignoreProps: false,
      useFixedTime: true,
    });
  });

  function filterStackFrame(filename, functionName) {
    return (
      filename !== '' &&
      !filename.startsWith('node:') &&
      !filename.includes('node_modules') &&
      // Filter out our own internal source code since it'll typically be in node_modules
      (!filename.includes('/packages/') || filename.includes('/__tests__/')) &&
      !filename.includes('/build/')
    );
  }

  const relativeFilename = path.relative(__dirname, __filename);

  function normalizeCodeLocInfo(str, {preserveLocation = false} = {}) {
    return (
      str &&
      str.replace(
        /^ +(?:at|in) ([\S]+) ([^\n]*)/gm,
        function (m, name, location) {
          return (
            '    in ' +
            name +
            (/:\d+:\d+/.test(m)
              ? preserveLocation
                ? ' ' + location.replace(__filename, relativeFilename)
                : ' (at **)'
              : '')
          );
        },
      )
    );
  }

  /**
   * Removes all stackframes not pointing into this file
   */
  function ignoreListStack(str) {
    if (!str) {
      return str;
    }

    let ignoreListedStack = '';
    const lines = str.split('\n');

    // eslint-disable-next-line no-for-of-loops/no-for-of-loops
    for (const line of lines) {
      if (line.indexOf(__filename) === -1) {
      } else {
        ignoreListedStack += '\n' + line.replace(__dirname, '.');
      }
    }

    return ignoreListedStack;
  }

  function readResult(stream) {
    return new Promise((resolve, reject) => {
      let buffer = '';
      const writable = new Stream.PassThrough(streamOptions);
      writable.setEncoding('utf8');
      writable.on('data', chunk => {
        buffer += chunk;
      });
      writable.on('error', error => {
        reject(error);
      });
      writable.on('end', () => {
        resolve(buffer);
      });
      stream.pipe(writable);
    });
  }

  async function readWebResult(webStream: ReadableStream<Uint8Array>) {
    const reader = webStream.getReader();
    let result = '';
    while (true) {
      const {done, value} = await reader.read();
      if (done) {
        return result;
      }
      result += Buffer.from(value).toString('utf8');
    }
  }

  async function createBufferedUnclosingStream(
    stream: ReadableStream<Uint8Array>,
  ): Promise<ReadableStream<Uint8Array>> {
    const chunks: Array<Uint8Array> = [];
    const reader = stream.getReader();
    while (true) {
      const {done, value} = await reader.read();
      if (done) {
        break;
      } else {
        chunks.push(value);
      }
    }

    let i = 0;
    return new ReadableStream({
      async pull(controller) {
        if (i < chunks.length) {
          controller.enqueue(chunks[i++]);
        }
      },
    });
  }

  function createDelayedStream() {
    let resolveDelayedStream;
    const promise = new Promise(resolve => (resolveDelayedStream = resolve));
    const delayedStream = new Stream.Transform({
      ...streamOptions,
      transform(chunk, encoding, callback) {
        // Artificially delay pushing the chunk.
        promise.then(() => {
          this.push(chunk);
          callback();
        });
      },
    });
    return {delayedStream, resolveDelayedStream};
  }

  // Runs an action that makes a Node stream emit, and flushes the ticks inside
  // the act scope so that act sees the work the delivery triggers. Node streams
  // hand data over through `process.nextTick`, which the fake timers mock.
  function actOnStream(action: () => mixed): Promise<void> {
    return serverAct(() => {
      action();
      jest.runAllTicks();
    });
  }

  // The Node client resolves client references through a server consumer
  // manifest, which maps each client module id to the module the SSR bundle
  // loads for it. These tests use the same module on both sides.
  function createIdentityServerConsumerManifest(...clientReferences) {
    const moduleMap = {};
    for (let i = 0; i < clientReferences.length; i++) {
      const metadata = webpackMap[clientReferences[i].$$id];
      moduleMap[metadata.id] = {'*': metadata};
    }
    return {moduleMap, moduleLoading: webpackModuleLoading};
  }

  it('should support web streams in node', async () => {
    function Text({children}) {
      return <span>{children}</span>;
    }
    // Large strings can get encoded differently so we need to test that.
    const largeString = 'world'.repeat(1000);
    function HTML() {
      return (
        <div>
          <Text>hello</Text>
          <Text>{largeString}</Text>
        </div>
      );
    }

    function App() {
      const model = {
        html: <HTML />,
      };
      return model;
    }

    const readable = await serverAct(() =>
      ReactServerDOMServer.renderToReadableStream(<App />, webpackMap),
    );
    const response = ReactServerDOMClient.createFromReadableStream(readable, {
      serverConsumerManifest: {
        moduleMap: null,
        moduleLoading: null,
      },
    });
    const model = await response;
    expect(model).toEqual({
      html: (
        <div>
          <span>hello</span>
          <span>{largeString}</span>
        </div>
      ),
    });
  });

  it('should allow an alternative module mapping to be used for SSR', async () => {
    function ClientComponent() {
      return <span>Client Component</span>;
    }
    // The Client build may not have the same IDs as the Server bundles for the same
    // component.
    const ClientComponentOnTheClient = clientExports(
      ClientComponent,
      123,
      'path/to/chunk.js',
    );
    const ClientComponentOnTheServer = clientExports(ClientComponent);

    // In the SSR bundle this module won't exist. We simulate this by deleting it.
    const clientId = webpackMap[ClientComponentOnTheClient.$$id].id;
    delete webpackModules[clientId];

    // Instead, we have to provide a translation from the client meta data to the SSR
    // meta data.
    const ssrMetadata = webpackMap[ClientComponentOnTheServer.$$id];
    const translationMap = {
      [clientId]: {
        '*': ssrMetadata,
      },
    };
    const serverConsumerManifest = {
      moduleMap: translationMap,
      moduleLoading: webpackModuleLoading,
    };

    function App() {
      return <ClientComponentOnTheClient />;
    }

    const stream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream(<App />, webpackMap),
    );
    const readable = new Stream.PassThrough(streamOptions);
    let response;

    stream.pipe(readable);

    function ClientRoot() {
      if (response) return use(response);
      response = ReactServerDOMClient.createFromNodeStream(
        readable,
        serverConsumerManifest,
      );
      return use(response);
    }

    const ssrStream = await serverAct(() =>
      ReactDOMServer.renderToPipeableStream(<ClientRoot />),
    );
    const result = await readResult(ssrStream);
    expect(result).toEqual(
      '<script src="/path/to/chunk.js" async=""></script><span>Client Component</span>',
    );
  });

  it('should encode long string in a compact format', async () => {
    const testString = '"\n\t'.repeat(500) + '🙃';

    const stream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream({
        text: testString,
      }),
    );

    const readable = new Stream.PassThrough(streamOptions);

    const stringResult = readResult(readable);
    const parsedResult = ReactServerDOMClient.createFromNodeStream(readable, {
      moduleMap: {},
      moduleLoading: webpackModuleLoading,
    });

    stream.pipe(readable);

    const serializedContent = await stringResult;
    // The content should be compact an unescaped
    expect(serializedContent.length).toBeLessThan(2000);
    expect(serializedContent).not.toContain('\\n');
    expect(serializedContent).not.toContain('\\t');
    expect(serializedContent).not.toContain('\\"');
    expect(serializedContent).toContain('\t');

    const result = await parsedResult;
    // Should still match the result when parsed
    expect(result.text).toBe(testString);
  });

  it('round-trips long multi-byte strings using true UTF-8 byte length', async () => {
    // Strings >= 1024 chars are emitted out-of-band with a binary length
    // prefix (`id:T<byteLength>,`). The client reads exactly that many bytes,
    // so the prefix must be the true UTF-8 byte length. These are three-byte
    // characters: byte length is 3x the code unit count. A string.length
    // shortcut for byteLengthOfChunk would undercount and truncate parsing.
    const testString = '✓'.repeat(1100);

    const stream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream({
        text: testString,
      }),
    );

    const readable = new Stream.PassThrough(streamOptions);
    const parsedResult = ReactServerDOMClient.createFromNodeStream(readable, {
      moduleMap: {},
      moduleLoading: webpackModuleLoading,
    });
    stream.pipe(readable);

    const result = await parsedResult;
    expect(result.text).toBe(testString);
  });

  it('should be able to serialize any kind of typed array', async () => {
    const buffer = new Uint8Array([
      123, 4, 10, 5, 100, 255, 244, 45, 56, 67, 43, 124, 67, 89, 100, 20,
    ]).buffer;
    const buffers = [
      buffer,
      new Int8Array(buffer, 1),
      new Uint8Array(buffer, 2),
      new Uint8ClampedArray(buffer, 2),
      new Int16Array(buffer, 2),
      new Uint16Array(buffer, 2),
      new Int32Array(buffer, 4),
      new Uint32Array(buffer, 4),
      new Float32Array(buffer, 4),
      new Float64Array(buffer, 0),
      new BigInt64Array(buffer, 0),
      new BigUint64Array(buffer, 0),
      new DataView(buffer, 3),
    ];
    const stream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream(buffers),
    );
    const readable = new Stream.PassThrough(streamOptions);
    const promise = ReactServerDOMClient.createFromNodeStream(readable, {
      moduleMap: {},
      moduleLoading: webpackModuleLoading,
    });
    stream.pipe(readable);
    const result = await promise;
    expect(result).toEqual(buffers);
  });

  it('should allow accept a nonce option for Flight preinitialized scripts', async () => {
    function ClientComponent() {
      return <span>Client Component</span>;
    }
    // The Client build may not have the same IDs as the Server bundles for the same
    // component.
    const ClientComponentOnTheClient = clientExports(
      ClientComponent,
      123,
      'path/to/chunk.js',
    );
    const ClientComponentOnTheServer = clientExports(ClientComponent);

    // In the SSR bundle this module won't exist. We simulate this by deleting it.
    const clientId = webpackMap[ClientComponentOnTheClient.$$id].id;
    delete webpackModules[clientId];

    // Instead, we have to provide a translation from the client meta data to the SSR
    // meta data.
    const ssrMetadata = webpackMap[ClientComponentOnTheServer.$$id];
    const translationMap = {
      [clientId]: {
        '*': ssrMetadata,
      },
    };
    const serverConsumerManifest = {
      moduleMap: translationMap,
      moduleLoading: webpackModuleLoading,
    };

    function App() {
      return <ClientComponentOnTheClient />;
    }

    const stream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream(<App />, webpackMap),
    );
    const readable = new Stream.PassThrough(streamOptions);
    let response;

    stream.pipe(readable);

    function ClientRoot() {
      if (response) return use(response);
      response = ReactServerDOMClient.createFromNodeStream(
        readable,
        serverConsumerManifest,
        {
          nonce: 'r4nd0m',
        },
      );
      return use(response);
    }

    const ssrStream = await serverAct(() =>
      ReactDOMServer.renderToPipeableStream(<ClientRoot />),
    );
    const result = await readResult(ssrStream);
    expect(result).toEqual(
      '<script src="/path/to/chunk.js" async="" nonce="r4nd0m"></script><span>Client Component</span>',
    );
  });

  it('should cancel the underlying and transported ReadableStreams when we are cancelled', async () => {
    let controller;
    let cancelReason;
    const s = new ReadableStream({
      start(c) {
        controller = c;
      },
      cancel(r) {
        cancelReason = r;
      },
    });

    const rscStream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream(
        s,
        {},
        {
          onError(error) {
            return error.message;
          },
        },
      ),
    );

    const readable = new Stream.PassThrough(streamOptions);
    rscStream.pipe(readable);

    const result = await ReactServerDOMClient.createFromNodeStream(readable, {
      moduleMap: {},
      moduleLoading: webpackModuleLoading,
    });
    const reader = result.getReader();

    controller.enqueue('hi');

    await serverAct(async () => {
      // We should be able to read the part we already emitted before the abort
      expect(await reader.read()).toEqual({
        value: 'hi',
        done: false,
      });
    });

    const reason = new Error('aborted');
    readable.destroy(reason);

    await new Promise(resolve => {
      readable.on('error', () => {
        resolve();
      });
    });

    expect(cancelReason.message).toBe(
      'The destination stream errored while writing data.',
    );

    let error = null;
    try {
      await reader.read();
    } catch (x) {
      error = x;
    }
    expect(error).toBe(reason);
  });

  it('should cancel the underlying and transported ReadableStreams when we abort', async () => {
    const errors = [];
    let controller;
    let cancelReason;
    const s = new ReadableStream({
      start(c) {
        controller = c;
      },
      cancel(r) {
        cancelReason = r;
      },
    });
    const rscStream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream(
        s,
        {},
        {
          onError(x) {
            errors.push(x);
            return x.message;
          },
        },
      ),
    );

    const readable = new Stream.PassThrough(streamOptions);
    rscStream.pipe(readable);

    const result = await ReactServerDOMClient.createFromNodeStream(readable, {
      moduleMap: {},
      moduleLoading: webpackModuleLoading,
    });
    const reader = result.getReader();
    controller.enqueue('hi');

    const reason = new Error('aborted');
    rscStream.abort(reason);

    expect(cancelReason).toBe(reason);

    let error = null;
    try {
      await reader.read();
    } catch (x) {
      error = x;
    }
    expect(error.digest).toBe('aborted');
    expect(errors).toEqual([reason]);
  });

  it('can prerender', async () => {
    let resolveGreeting;
    const greetingPromise = new Promise(resolve => {
      resolveGreeting = resolve;
    });

    function App() {
      return (
        <div>
          <Greeting />
        </div>
      );
    }

    async function Greeting() {
      await greetingPromise;
      return 'hello world';
    }

    const {pendingResult} = await serverAct(async () => {
      // destructure trick to avoid the act scope from awaiting the returned value
      return {
        pendingResult: ReactServerDOMStaticServer.prerenderToNodeStream(
          <App />,
          webpackMap,
        ),
      };
    });

    resolveGreeting();
    const {prelude} = await pendingResult;

    function ClientRoot({response}) {
      return use(response);
    }

    const response = ReactServerDOMClient.createFromNodeStream(prelude, {
      serverConsumerManifest: {
        moduleMap: null,
        moduleLoading: null,
      },
    });
    // Use the SSR render to resolve any lazy elements
    const ssrStream = await serverAct(() =>
      ReactDOMServer.renderToPipeableStream(
        React.createElement(ClientRoot, {response}),
      ),
    );
    // Should still match the result when parsed
    const result = await readResult(ssrStream);
    expect(result).toBe('<div>hello world</div>');
  });

  it('does not propagate abort reasons errors when aborting a prerender', async () => {
    let resolveGreeting;
    const greetingPromise = new Promise(resolve => {
      resolveGreeting = resolve;
    });

    function App() {
      return (
        <div>
          <ReactServer.Suspense fallback="loading...">
            <Greeting />
          </ReactServer.Suspense>
        </div>
      );
    }

    async function Greeting() {
      await greetingPromise;
      return 'hello world';
    }

    const controller = new AbortController();
    const errors = [];
    const {pendingResult} = await serverAct(async () => {
      // destructure trick to avoid the act scope from awaiting the returned value
      return {
        pendingResult: ReactServerDOMStaticServer.prerenderToNodeStream(
          <App />,
          webpackMap,
          {
            signal: controller.signal,
            onError(err) {
              errors.push(err);
            },
          },
        ),
      };
    });

    controller.abort('boom');
    resolveGreeting();
    const {prelude} = await serverAct(() => pendingResult);
    expect(errors).toEqual([]);

    function ClientRoot({response}) {
      return use(response);
    }

    const response = ReactServerDOMClient.createFromNodeStream(prelude, {
      serverConsumerManifest: {
        moduleMap: null,
        moduleLoading: null,
      },
    });
    errors.length = 0;
    const ssrStream = await serverAct(() =>
      ReactDOMServer.renderToPipeableStream(
        React.createElement(ClientRoot, {response}),
        {
          onError(error) {
            errors.push(error);
          },
        },
      ),
    );
    ssrStream.abort('bam');
    expect(errors).toEqual([new Error('Connection closed.')]);
    // Should still match the result when parsed
    const result = await readResult(ssrStream);
    expect(result).toContain('loading...');
  });

  it('includes source locations in component and owner stacks for halted components', async () => {
    async function Component() {
      await new Promise(() => {});
      return null;
    }

    function App() {
      return ReactServer.createElement(
        'html',
        null,
        ReactServer.createElement(
          'body',
          null,
          ReactServer.createElement(
            ReactServer.Suspense,
            {fallback: 'Loading...'},
            ReactServer.createElement(Component, null),
          ),
        ),
      );
    }

    const errors = [];
    const serverAbortController = new AbortController();
    const {pendingResult} = await serverAct(async () => {
      // destructure trick to avoid the act scope from awaiting the returned value
      return {
        pendingResult: ReactServerDOMStaticServer.prerender(
          ReactServer.createElement(App, null),
          webpackMap,
          {
            signal: serverAbortController.signal,
            onError(error) {
              errors.push(error);
            },
          },
        ),
      };
    });

    await await serverAct(
      async () =>
        new Promise(resolve => {
          setImmediate(() => {
            serverAbortController.abort();
            resolve();
          });
        }),
    );

    const {prelude} = await pendingResult;

    expect(errors).toEqual([]);

    function ClientRoot({response}) {
      return use(response);
    }

    const prerenderResponse = ReactServerDOMClient.createFromReadableStream(
      await createBufferedUnclosingStream(prelude),
      {
        serverConsumerManifest: {
          moduleMap: null,
          moduleLoading: null,
        },
      },
    );

    let componentStack;
    let ownerStack;

    const clientAbortController = new AbortController();

    const fizzPrerenderStreamResult = ReactDOMFizzStatic.prerender(
      React.createElement(ClientRoot, {response: prerenderResponse}),
      {
        signal: clientAbortController.signal,
        onError(error, errorInfo) {
          componentStack = errorInfo.componentStack;
          ownerStack = React.captureOwnerStack
            ? React.captureOwnerStack()
            : null;
        },
      },
    );

    await await serverAct(
      async () =>
        new Promise(resolve => {
          setImmediate(() => {
            clientAbortController.abort();
            resolve();
          });
        }),
    );

    const fizzPrerenderStream = await fizzPrerenderStreamResult;
    const prerenderHTML = await readWebResult(fizzPrerenderStream.prelude);

    expect(prerenderHTML).toContain('Loading...');

    if (__DEV__) {
      expect(normalizeCodeLocInfo(componentStack)).toBe(
        '\n' +
          '    in Component (at **)\n' +
          '    in Suspense\n' +
          '    in body\n' +
          '    in html\n' +
          '    in App (at **)\n' +
          '    in ClientRoot (at **)',
      );
    } else {
      expect(normalizeCodeLocInfo(componentStack)).toBe(
        '\n    in Suspense\n' +
          '    in body\n' +
          '    in html\n' +
          '    in ClientRoot (at **)',
      );
    }

    if (__DEV__) {
      expect(normalizeCodeLocInfo(ownerStack)).toBe(
        '\n    in Component (at **)\n    in App (at **)',
      );
    } else {
      expect(ownerStack).toBeNull();
    }
  });

  it('includes source locations in component and owner stacks for halted Client components', async () => {
    function SharedComponent({p1, p2, p3}) {
      use(p1);
      use(p2);
      use(p3);
      return <div>Hello, Dave!</div>;
    }
    const ClientComponentOnTheServer = clientExports(SharedComponent);
    const ClientComponentOnTheClient = clientExports(
      SharedComponent,
      123,
      'path/to/chunk.js',
    );

    let resolvePendingPromise;
    function ServerComponent() {
      const p1 = Promise.resolve();
      const p2 = new Promise(resolve => {
        resolvePendingPromise = value => {
          p2.status = 'fulfilled';
          p2.value = value;
          resolve(value);
        };
      });
      const p3 = new Promise(() => {});
      return ReactServer.createElement(ClientComponentOnTheClient, {
        p1: p1,
        p2: p2,
        p3: p3,
      });
    }

    function App() {
      return ReactServer.createElement(
        'html',
        null,
        ReactServer.createElement(
          'body',
          null,
          ReactServer.createElement(
            ReactServer.Suspense,
            {fallback: 'Loading...'},
            ReactServer.createElement(ServerComponent, null),
          ),
        ),
      );
    }

    const errors = [];
    const rscStream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream(
        ReactServer.createElement(App, null),
        webpackMap,
      ),
    );

    const readable = new Stream.PassThrough(streamOptions);
    rscStream.pipe(readable);

    function ClientRoot({response}) {
      return use(response);
    }

    const serverConsumerManifest = {
      moduleMap: {
        [webpackMap[ClientComponentOnTheClient.$$id].id]: {
          '*': webpackMap[ClientComponentOnTheServer.$$id],
        },
      },
      moduleLoading: webpackModuleLoading,
    };

    expect(errors).toEqual([]);

    function ClientRoot({response}) {
      return use(response);
    }

    const response = ReactServerDOMClient.createFromNodeStream(
      readable,
      serverConsumerManifest,
    );

    let componentStack;
    let ownerStack;

    const clientAbortController = new AbortController();

    const fizzPrerenderStreamResult = ReactDOMFizzStatic.prerender(
      React.createElement(ClientRoot, {response}),
      {
        signal: clientAbortController.signal,
        onError(error, errorInfo) {
          componentStack = errorInfo.componentStack;
          ownerStack = React.captureOwnerStack
            ? React.captureOwnerStack()
            : null;
        },
      },
    );

    resolvePendingPromise('custom-instrum-resolve');
    await serverAct(
      async () =>
        new Promise(resolve => {
          setImmediate(() => {
            clientAbortController.abort();
            resolve();
          });
        }),
    );

    const fizzPrerenderStream = await fizzPrerenderStreamResult;
    const prerenderHTML = await readWebResult(fizzPrerenderStream.prelude);

    expect(prerenderHTML).toContain('Loading...');

    if (__DEV__) {
      expect(normalizeCodeLocInfo(componentStack)).toBe(
        '\n' +
          '    in SharedComponent (at **)\n' +
          '    in ServerComponent (at **)\n' +
          '    in Suspense\n' +
          '    in body\n' +
          '    in html\n' +
          '    in App (at **)\n' +
          '    in ClientRoot (at **)',
      );
    } else {
      expect(normalizeCodeLocInfo(componentStack)).toBe(
        '\n' +
          '    in SharedComponent (at **)\n' +
          '    in Suspense\n' +
          '    in body\n' +
          '    in html\n' +
          '    in ClientRoot (at **)',
      );
    }

    if (__DEV__) {
      expect(ignoreListStack(ownerStack)).toBe(
        '' +
          // The concrete location may change as this test is updated.
          // Just make sure they still point at React.use(p2)
          '\n    at SharedComponent (./ReactFlightDOMNode-test.js:860:7)' +
          '\n    at ServerComponent (file://./ReactFlightDOMNode-test.js:882:26)' +
          '\n    at App (file://./ReactFlightDOMNode-test.js:899:25)',
      );
    } else {
      expect(ownerStack).toBeNull();
    }
  });

  it('includes deeper location for aborted stacks', async () => {
    async function getData() {
      const signal = ReactServer.cacheSignal();
      await new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
      });
    }

    async function thisShouldNotBeInTheStack() {
      await new Promise((resolve, reject) => {
        resolve();
      });
    }

    async function Component() {
      try {
        await getData();
      } catch (x) {
        await thisShouldNotBeInTheStack(); // This is issued after the rejection so should not be included.
      }
      return null;
    }

    function App() {
      return ReactServer.createElement(
        'html',
        null,
        ReactServer.createElement(
          'body',
          null,
          ReactServer.createElement(
            ReactServer.Suspense,
            {fallback: 'Loading...'},
            ReactServer.createElement(Component, null),
          ),
        ),
      );
    }

    const errors = [];
    const serverAbortController = new AbortController();
    const {pendingResult} = await serverAct(async () => {
      // destructure trick to avoid the act scope from awaiting the returned value
      return {
        pendingResult: ReactServerDOMStaticServer.prerender(
          ReactServer.createElement(App, null),
          webpackMap,
          {
            signal: serverAbortController.signal,
            onError(error) {
              errors.push(error);
            },
            filterStackFrame,
          },
        ),
      };
    });

    await serverAct(
      () =>
        new Promise(resolve => {
          setImmediate(() => {
            serverAbortController.abort();
            resolve();
          });
        }),
    );

    const {prelude} = await pendingResult;

    expect(errors).toEqual([]);

    function ClientRoot({response}) {
      return use(response);
    }

    const prerenderResponse = ReactServerDOMClient.createFromReadableStream(
      await createBufferedUnclosingStream(prelude),
      {
        serverConsumerManifest: {
          moduleMap: null,
          moduleLoading: null,
        },
      },
    );

    let componentStack;
    let ownerStack;

    const clientAbortController = new AbortController();

    const fizzPrerenderStreamResult = ReactDOMFizzStatic.prerender(
      React.createElement(ClientRoot, {response: prerenderResponse}),
      {
        signal: clientAbortController.signal,
        onError(error, errorInfo) {
          componentStack = errorInfo.componentStack;
          ownerStack = React.captureOwnerStack
            ? React.captureOwnerStack()
            : null;
        },
      },
    );

    await await serverAct(
      async () =>
        new Promise(resolve => {
          setImmediate(() => {
            clientAbortController.abort();
            resolve();
          });
        }),
    );

    const fizzPrerenderStream = await fizzPrerenderStreamResult;
    const prerenderHTML = await readWebResult(fizzPrerenderStream.prelude);

    expect(prerenderHTML).toContain('Loading...');

    if (__DEV__) {
      expect(normalizeCodeLocInfo(componentStack)).toBe(
        '\n' +
          '    in Component (at **)\n' +
          '    in Suspense\n' +
          '    in body\n' +
          '    in html\n' +
          '    in App (at **)\n' +
          '    in ClientRoot (at **)',
      );
    } else {
      expect(normalizeCodeLocInfo(componentStack)).toBe(
        '\n    in Suspense\n' +
          '    in body\n' +
          '    in html\n' +
          '    in ClientRoot (at **)',
      );
    }

    if (__DEV__) {
      expect(normalizeCodeLocInfo(ownerStack)).toBe(
        '' +
          '\n    in getData (at **)' +
          '\n    in Component (at **)' +
          '\n    in App (at **)',
      );
    } else {
      expect(ownerStack).toBeNull();
    }
  });

  it('can handle an empty prelude when prerendering', async () => {
    function App() {
      return null;
    }

    const serverAbortController = new AbortController();
    serverAbortController.abort();
    const errors = [];
    const {pendingResult} = await serverAct(async () => {
      // destructure trick to avoid the act scope from awaiting the returned value
      return {
        pendingResult: ReactServerDOMStaticServer.prerender(
          ReactServer.createElement(App, null),
          webpackMap,
          {
            signal: serverAbortController.signal,
            onError(error) {
              errors.push(error);
            },
          },
        ),
      };
    });

    expect(errors).toEqual([]);

    const {prelude} = await pendingResult;

    const reader = prelude.getReader();
    while (true) {
      const {done} = await reader.read();
      if (done) {
        break;
      }
    }

    // We don't really have an assertion other than to make sure
    // the stream doesn't hang.
  });

  // @gate __DEV__
  it('can transport debug info through a separate debug channel', async () => {
    function Thrower() {
      throw new Error('ssr-throw');
    }

    const ClientComponentOnTheClient = clientExports(
      Thrower,
      123,
      'path/to/chunk.js',
    );

    const ClientComponentOnTheServer = clientExports(Thrower);

    function App() {
      return ReactServer.createElement(
        ReactServer.Suspense,
        null,
        ReactServer.createElement(ClientComponentOnTheClient, null),
      );
    }

    const debugReadable = new Stream.PassThrough(streamOptions);

    const rscStream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream(
        ReactServer.createElement(App, null),
        webpackMap,
        {
          debugChannel: new Stream.Writable({
            write(chunk, encoding, callback) {
              debugReadable.write(chunk, encoding);
              callback();
            },
            final() {
              debugReadable.end();
            },
          }),
        },
      ),
    );

    // Create a delayed stream to simulate that the RSC stream might be
    // transported slower than the debug channel, which must not lead to a
    // `Connection closed` error in the Flight client.
    const {delayedStream, resolveDelayedStream} = createDelayedStream();

    rscStream.pipe(delayedStream);

    function ClientRoot({response}) {
      return use(response);
    }

    const serverConsumerManifest = {
      moduleMap: {
        [webpackMap[ClientComponentOnTheClient.$$id].id]: {
          '*': webpackMap[ClientComponentOnTheServer.$$id],
        },
      },
      moduleLoading: webpackModuleLoading,
    };

    const response = ReactServerDOMClient.createFromNodeStream(
      delayedStream,
      serverConsumerManifest,
      {debugChannel: debugReadable},
    );

    setTimeout(resolveDelayedStream);

    let ownerStack;

    const ssrStream = await serverAct(() =>
      ReactDOMServer.renderToPipeableStream(
        <ClientRoot response={response} />,
        {
          onError(err, errorInfo) {
            ownerStack = React.captureOwnerStack
              ? React.captureOwnerStack()
              : null;
          },
        },
      ),
    );

    const result = await readResult(ssrStream);

    expect(normalizeCodeLocInfo(ownerStack)).toBe('\n    in App (at **)');

    expect(result).toContain(
      'Switched to client rendering because the server rendering errored:\n\nssr-throw',
    );
  });

  // @gate __DEV__
  it('can transport debug info through a slow debug channel', async () => {
    function Thrower() {
      throw new Error('ssr-throw');
    }

    const ClientComponentOnTheClient = clientExports(
      Thrower,
      123,
      'path/to/chunk.js',
    );

    const ClientComponentOnTheServer = clientExports(Thrower);

    function App() {
      return ReactServer.createElement(
        ReactServer.Suspense,
        null,
        ReactServer.createElement(ClientComponentOnTheClient, null),
      );
    }

    // Create a delayed stream to simulate that the debug stream might be
    // transported slower than the RSC stream, which must not lead to missing
    // debug info.
    const {delayedStream, resolveDelayedStream} = createDelayedStream();

    const rscStream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream(
        ReactServer.createElement(App, null),
        webpackMap,
        {
          debugChannel: new Stream.Writable({
            write(chunk, encoding, callback) {
              delayedStream.write(chunk, encoding);
              callback();
            },
            final() {
              delayedStream.end();
            },
          }),
        },
      ),
    );

    const readable = new Stream.PassThrough(streamOptions);

    rscStream.pipe(readable);

    function ClientRoot({response}) {
      return use(response);
    }

    const serverConsumerManifest = {
      moduleMap: {
        [webpackMap[ClientComponentOnTheClient.$$id].id]: {
          '*': webpackMap[ClientComponentOnTheServer.$$id],
        },
      },
      moduleLoading: webpackModuleLoading,
    };

    const response = ReactServerDOMClient.createFromNodeStream(
      readable,
      serverConsumerManifest,
      {debugChannel: delayedStream},
    );

    setTimeout(resolveDelayedStream);

    let ownerStack;

    const ssrStream = await serverAct(() =>
      ReactDOMServer.renderToPipeableStream(
        <ClientRoot response={response} />,
        {
          onError(err, errorInfo) {
            ownerStack = React.captureOwnerStack
              ? React.captureOwnerStack()
              : null;
          },
        },
      ),
    );

    const result = await readResult(ssrStream);

    expect(normalizeCodeLocInfo(ownerStack)).toBe('\n    in App (at **)');

    expect(result).toContain(
      'Switched to client rendering because the server rendering errored:\n\nssr-throw',
    );
  });

  // This is a regression test for a specific issue where byte Web Streams are
  // detaching ArrayBuffers, which caused downstream issues (e.g. "Cannot
  // perform Construct on a detached ArrayBuffer") for chunks that are using
  // Node's internal Buffer pool.
  it('should not corrupt the Node.js Buffer pool by detaching ArrayBuffers when using Web Streams', async () => {
    // Create a file that is small enough to be served from the Buffer pool.
    const file = path.join(os.tmpdir(), 'test.bin');
    fs.writeFileSync(file, Buffer.alloc((Buffer.poolSize >>> 1) - 1));
    const fileChunk = fs.readFileSync(file);
    fs.unlinkSync(file);

    const slabSize = fileChunk.buffer.byteLength;
    expect(slabSize).toBeGreaterThan(fileChunk.byteLength);

    const readable = await serverAct(() =>
      ReactServerDOMServer.renderToReadableStream(fileChunk, webpackMap),
    );

    // Create a Web Streams WritableStream that tries to use Buffer operations.
    const writable = new WritableStream({
      write(chunk) {
        // Only write one byte to ensure Node.js is not creating a new Buffer
        // pool. Typically, library code (e.g. a compression middleware) would
        // call Buffer.from(chunk) or similar, instead of allocating a new
        // Buffer directly. With that, the test file could only be ~2600 bytes.
        expect(Buffer.allocUnsafe(1).byteLength).toBe(1);
      },
    });

    await readable.pipeTo(writable);
    expect(fileChunk.buffer.byteLength).toBe(slabSize);
  });

  describe('with real timers', () => {
    // These tests schedule their rendering in a way that requires real timers
    // to be used to accurately represent how this interacts with React's
    // internal scheduling.

    beforeEach(() => {
      jest.useRealTimers();
    });

    afterEach(() => {
      jest.useFakeTimers();
    });

    it('should use late-arriving I/O debug info to enhance component and owner stacks when aborting a prerender', async () => {
      let resolveDynamicData1;
      let resolveDynamicData2;

      async function getDynamicData1() {
        return new Promise(resolve => {
          resolveDynamicData1 = resolve;
        });
      }

      async function getDynamicData2() {
        return new Promise(resolve => {
          resolveDynamicData2 = resolve;
        });
      }

      async function Dynamic() {
        const data1 = await getDynamicData1();
        const data2 = await getDynamicData2();

        return ReactServer.createElement('p', null, data1, ' ', data2);
      }

      function App() {
        return ReactServer.createElement(
          'html',
          null,
          ReactServer.createElement(
            'body',
            null,
            ReactServer.createElement(Dynamic),
          ),
        );
      }

      let staticEndTime = -1;
      const initialChunks = [];
      const dynamicChunks = [];

      await new Promise(resolve => {
        setTimeout(async () => {
          const stream = ReactServerDOMServer.renderToPipeableStream(
            ReactServer.createElement(App),
            webpackMap,
            {filterStackFrame},
          );

          const passThrough = new Stream.PassThrough(streamOptions);
          stream.pipe(passThrough);

          passThrough.on('data', chunk => {
            if (staticEndTime < 0) {
              initialChunks.push(chunk);
            } else {
              dynamicChunks.push(chunk);
            }
          });

          passThrough.on('end', resolve);
        });
        setTimeout(() => {
          staticEndTime = performance.now() + performance.timeOrigin;
          resolveDynamicData1('Hi');
          setTimeout(() => {
            resolveDynamicData2('Josh');
          });
        });
      });

      // Create a new Readable and push all initial chunks immediately.
      const readable = new Stream.Readable({...streamOptions, read() {}});
      for (let i = 0; i < initialChunks.length; i++) {
        readable.push(initialChunks[i]);
      }

      const abortController = new AbortController();

      // When prerendering is aborted, push all dynamic chunks. They won't be
      // considered for rendering, but they include debug info we want to use.
      abortController.signal.addEventListener(
        'abort',
        () => {
          for (let i = 0; i < dynamicChunks.length; i++) {
            readable.push(dynamicChunks[i]);
          }
        },
        {once: true},
      );

      const response = ReactServerDOMClient.createFromNodeStream(
        readable,
        {
          serverConsumerManifest: {
            moduleMap: null,
            moduleLoading: null,
          },
        },
        {
          // Debug info arriving after this end time will be ignored, e.g. the
          // I/O info for the second dynamic data.
          endTime: staticEndTime,
        },
      );

      function ClientRoot() {
        return use(response);
      }

      let componentStack;
      let ownerStack;

      const {prelude} = await new Promise(resolve => {
        let result;

        setTimeout(() => {
          result = ReactDOMFizzStatic.prerenderToNodeStream(
            React.createElement(ClientRoot),
            {
              signal: abortController.signal,
              onError(error, errorInfo) {
                componentStack = errorInfo.componentStack;
                ownerStack = React.captureOwnerStack
                  ? React.captureOwnerStack()
                  : null;
              },
            },
          );
        });

        setTimeout(() => {
          abortController.abort();
          resolve(result);
        });
      });

      const prerenderHTML = await readResult(prelude);

      expect(prerenderHTML).toBe('');

      if (__DEV__) {
        expect(
          normalizeCodeLocInfo(componentStack, {preserveLocation: true}),
        ).toBe(
          '\n' +
            '    in Dynamic (file://ReactFlightDOMNode-test.js:1451:27)\n' +
            '    in body\n' +
            '    in html\n' +
            '    in App (file://ReactFlightDOMNode-test.js:1464:25)\n' +
            '    in ClientRoot (ReactFlightDOMNode-test.js:1539:16)',
        );
      } else {
        expect(
          normalizeCodeLocInfo(componentStack, {preserveLocation: true}),
        ).toBe(
          '\n' +
            '    in body\n' +
            '    in html\n' +
            '    in ClientRoot (ReactFlightDOMNode-test.js:1539:16)',
        );
      }

      if (__DEV__) {
        expect(normalizeCodeLocInfo(ownerStack, {preserveLocation: true})).toBe(
          '\n' +
            '    in Dynamic (file://ReactFlightDOMNode-test.js:1451:27)\n' +
            '    in App (file://ReactFlightDOMNode-test.js:1464:25)',
        );
      } else {
        expect(ownerStack).toBeNull();
      }
    });

    it('should use late-arriving I/O debug info from rejected server promises to enhance component and owner stacks when aborting a prerender', async () => {
      let rejectHangingPromise;

      async function makeHangingPromise() {
        return new Promise((resolve, reject) => {
          rejectHangingPromise = reject;
        });
      }

      async function getRoot() {
        return {promise: makeHangingPromise()};
      }

      let staticEndTime = -1;
      const staticChunks = [];
      const dynamicChunks = [];

      const serverAbortController = new AbortController();
      await new Promise(resolve => {
        setTimeout(async () => {
          const stream = ReactServerDOMServer.renderToPipeableStream(
            getRoot(),
            webpackMap,
            {
              filterStackFrame,
              onError(err) {
                if (serverAbortController.signal.aborted) {
                  return;
                }
                console.error(err);
              },
            },
          );
          serverAbortController.signal.addEventListener(
            'abort',
            () => {
              stream.abort(serverAbortController.signal.reason);

              // Only reject the promise after the render is aborted
              // so that it's no longer observable
              rejectHangingPromise(
                new Error(
                  'Hanging promise was rejected after the prerender finished',
                ),
              );
            },
            {once: true},
          );

          const passThrough = new Stream.PassThrough(streamOptions);
          stream.pipe(passThrough);

          passThrough.on('data', chunk => {
            if (staticEndTime < 0) {
              staticChunks.push(chunk);
            } else {
              dynamicChunks.push(chunk);
            }
          });

          passThrough.on('end', resolve);
        });
        setTimeout(() => {
          staticEndTime = performance.now() + performance.timeOrigin;
          serverAbortController.abort();
        });
      });

      const clientAbortController = new AbortController();

      const serverStream = createReadableWithLateRelease(
        staticChunks,
        dynamicChunks,
        clientAbortController.signal,
      );

      const response = await ReactServerDOMClient.createFromNodeStream(
        serverStream,
        {
          serverConsumerManifest: {
            moduleMap: null,
            moduleLoading: null,
          },
        },
        {
          // Debug info arriving after this end time will be ignored, e.g. the
          // I/O info for the second dynamic data.
          endTime: staticEndTime,
        },
      );

      const resolvedPromise = Promise.resolve('hello');
      function ClientDynamic() {
        use(resolvedPromise);
        use(response.promise); // unresolved ReactPromise (becomes rejected when we abort)
      }

      function ClientRoot() {
        return React.createElement(
          'html',
          null,
          React.createElement(
            'body',
            null,
            React.createElement(
              React.Suspense,
              {fallback: 'Loading...'},
              React.createElement(ClientDynamic),
            ),
          ),
        );
      }

      let ownerStack;
      let componentStack;

      const {prelude} = await new Promise(resolve => {
        let result;

        setTimeout(() => {
          result = ReactDOMFizzStatic.prerenderToNodeStream(
            React.createElement(ClientRoot),
            {
              signal: clientAbortController.signal,
              onError(error, errorInfo) {
                componentStack = errorInfo.componentStack;
                ownerStack = React.captureOwnerStack
                  ? React.captureOwnerStack()
                  : null;
              },
            },
          );
        });

        setTimeout(() => {
          clientAbortController.abort();
          resolve(result);
        });
      });

      const prerenderHTML = await readResult(prelude);

      expect(prerenderHTML).toContain('Loading...');

      if (__DEV__) {
        expect(
          normalizeCodeLocInfo(componentStack, {preserveLocation: true}),
        ).toBe(
          '\n' +
            '    in ClientDynamic (ReactFlightDOMNode-test.js:1699:9)\n' +
            '    in Suspense\n' +
            '    in body\n' +
            '    in html\n' +
            '    in ClientRoot',
        );
      } else {
        expect(
          normalizeCodeLocInfo(componentStack, {preserveLocation: true}),
        ).toBe(
          '\n' +
            '    in ClientDynamic (ReactFlightDOMNode-test.js:1699:9)\n' +
            '    in Suspense\n' +
            '    in body\n' +
            '    in html\n' +
            '    in ClientRoot',
        );
      }

      if (__DEV__) {
        expect(ignoreListStack(ownerStack)).toBe(
          '\n' +
            '    at ClientDynamic (./ReactFlightDOMNode-test.js:1700:9)\n' +
            '    at ClientRoot (./ReactFlightDOMNode-test.js:1713:21)',
        );
      } else {
        expect(ownerStack).toBeNull();
      }
    });

    function createReadableWithLateRelease(initialChunks, lateChunks, signal) {
      // Create a new Readable and push all initial chunks immediately.
      const readable = new Stream.Readable({...streamOptions, read() {}});
      for (let i = 0; i < initialChunks.length; i++) {
        readable.push(initialChunks[i]);
      }

      // When prerendering is aborted, push all dynamic chunks. They won't be
      // considered for rendering, but they include debug info we want to use.
      signal.addEventListener(
        'abort',
        () => {
          for (let i = 0; i < lateChunks.length; i++) {
            readable.push(lateChunks[i]);
          }
          setImmediate(() => {
            readable.push(null);
          });
        },
        {once: true},
      );

      return readable;
    }

    async function reencodeFlightStream(
      staticChunks,
      dynamicChunks,
      startTime,
      serverConsumerManifest,
    ) {
      let staticEndTime = -1;
      const chunks = {
        static: [],
        dynamic: [],
      };
      await new Promise(async resolve => {
        const renderStageController = new AbortController();

        const serverStream = createReadableWithLateRelease(
          staticChunks,
          dynamicChunks,
          renderStageController.signal,
        );
        const decoded = await ReactServerDOMClient.createFromNodeStream(
          serverStream,
          serverConsumerManifest,
          {
            // We're re-encoding the whole stream, so we don't want to filter out any debug info.
            endTime: undefined,
          },
        );

        setTimeout(async () => {
          const stream = ReactServerDOMServer.renderToPipeableStream(
            decoded,
            webpackMap,
            {
              filterStackFrame,
              // Pass in the original render's startTime to avoid omitting its IO info.
              startTime,
            },
          );

          const passThrough = new Stream.PassThrough(streamOptions);

          passThrough.on('data', chunk => {
            if (!renderStageController.signal.aborted) {
              chunks.static.push(chunk);
            } else {
              chunks.dynamic.push(chunk);
            }
          });
          passThrough.on('end', resolve);

          stream.pipe(passThrough);
        });

        setTimeout(() => {
          staticEndTime = performance.now() + performance.timeOrigin;
          renderStageController.abort();
        });
      });

      return {chunks, staticEndTime};
    }

    // @gate __DEV__
    it('can preserve old IO info when decoding and re-encoding a stream with options.startTime', async () => {
      let resolveDynamicData;

      function getDynamicData() {
        return new Promise(resolve => {
          resolveDynamicData = resolve;
        });
      }

      async function Dynamic() {
        const data = await getDynamicData();
        return ReactServer.createElement('p', null, data);
      }

      function App() {
        return ReactServer.createElement(
          'html',
          null,
          ReactServer.createElement(
            'body',
            null,
            ReactServer.createElement(
              ReactServer.Suspense,
              {fallback: 'Loading...'},
              // TODO: having a wrapper <section> here seems load-bearing.
              // ReactServer.createElement(ReactServer.createElement(Dynamic)),
              ReactServer.createElement(
                'section',
                null,
                ReactServer.createElement(Dynamic),
              ),
            ),
          ),
        );
      }

      const resolveDynamic = () => {
        resolveDynamicData('Hi Janka');
      };

      // 1. Render <App />, dividing the output into static and dynamic content.

      let startTime = -1;

      let isStatic = true;
      const chunks1 = {
        static: [],
        dynamic: [],
      };

      await new Promise(resolve => {
        setTimeout(async () => {
          startTime = performance.now() + performance.timeOrigin;

          const stream = ReactServerDOMServer.renderToPipeableStream(
            ReactServer.createElement(App),
            webpackMap,
            {
              filterStackFrame,
              startTime,
              environmentName() {
                return isStatic ? 'Prerender' : 'Server';
              },
            },
          );

          const passThrough = new Stream.PassThrough(streamOptions);

          passThrough.on('data', chunk => {
            if (isStatic) {
              chunks1.static.push(chunk);
            } else {
              chunks1.dynamic.push(chunk);
            }
          });
          passThrough.on('end', resolve);

          stream.pipe(passThrough);
        });
        setTimeout(() => {
          isStatic = false;
          resolveDynamic();
        });
      });

      //===============================================
      // 2. Decode the stream from the previous step and render it again.
      // This should preserve existing debug info.

      const serverConsumerManifest = {
        moduleMap: null,
        moduleLoading: null,
      };

      const {chunks: chunks2, staticEndTime: reencodeStaticEndTime} =
        await reencodeFlightStream(
          chunks1.static,
          chunks1.dynamic,
          // This is load-bearing. If we don't pass a startTime, IO info
          // from the initial render will be skipped (because it finished in the past)
          // and we won't get the precise location of the blocking await in the owner stack.
          startTime,
          serverConsumerManifest,
        );

      //===============================================
      // 3. SSR the stream from the previous step and abort it after the static stage
      // (which should trigger `onError` for each "hole" that hasn't resolved yet)

      function ClientRoot({response}) {
        return use(response);
      }

      let ssrStream;
      let ownerStack;
      let componentStack;

      await new Promise(async (resolve, reject) => {
        const renderController = new AbortController();

        const serverStream = createReadableWithLateRelease(
          chunks2.static,
          chunks2.dynamic,
          renderController.signal,
        );

        const decodedPromise = ReactServerDOMClient.createFromNodeStream(
          serverStream,
          serverConsumerManifest,
          {
            endTime: reencodeStaticEndTime,
          },
        );

        setTimeout(() => {
          ssrStream = ReactDOMServer.renderToPipeableStream(
            React.createElement(ClientRoot, {
              response: decodedPromise,
            }),
            {
              onError(err, errorInfo) {
                componentStack = errorInfo.componentStack;
                ownerStack = React.captureOwnerStack
                  ? React.captureOwnerStack()
                  : null;
                return null;
              },
            },
          );

          renderController.signal.addEventListener(
            'abort',
            () => {
              const {reason} = renderController.signal;
              ssrStream.abort(reason);
            },
            {
              once: true,
            },
          );
        });

        setTimeout(() => {
          renderController.abort(new Error('ssr-abort'));
          resolve();
        });
      });

      const result = await readResult(ssrStream);

      expect(normalizeCodeLocInfo(componentStack)).toBe(
        '\n' +
          // TODO:
          // when we reencode a stream, the component stack doesn't have server frames for the dynamic content
          // (which is what causes the dynamic hole here)
          // because Flight delays forwarding debug info for lazies until they resolve.
          // (the owner stack is filled in `pushHaltedAwaitOnComponentStack`, so it works fine)
          //
          // '    in Dynamic (at **)\n'
          '    in section\n' +
          '    in Suspense\n' +
          '    in body\n' +
          '    in html\n' +
          '    in App (at **)\n' +
          '    in ClientRoot (at **)',
      );
      expect(normalizeCodeLocInfo(ownerStack)).toBe(
        '\n    in Dynamic (at **)\n    in App (at **)',
      );

      expect(result).toContain(
        'Switched to client rendering because the server rendering aborted due to:\\n\\n' +
          'ssr-abort',
      );
    });

    // @gate __DEV__
    it('filters parsed debug info when the Flight stream errors', async () => {
      let resolveInitialData;
      const laterDataResolvers = [];

      async function getInitialData() {
        return new Promise(resolve => {
          resolveInitialData = resolve;
        });
      }

      async function loadInitialData() {
        return await getInitialData();
      }

      async function loadLaterData() {
        for (let i = 0; i < 40; i++) {
          await new Promise(resolve => {
            laterDataResolvers[i] = resolve;
          });
        }
      }

      async function Dynamic() {
        await loadInitialData();
        await loadLaterData();
        return ReactServer.createElement('p', null, 'Done');
      }

      function App() {
        return ReactServer.createElement(
          'html',
          null,
          ReactServer.createElement(
            'body',
            null,
            ReactServer.createElement(Dynamic),
          ),
        );
      }

      let staticEndTime = -1;
      const chunks = [];

      await new Promise(resolve => {
        setTimeout(() => {
          const flightStream = ReactServerDOMServer.renderToPipeableStream(
            ReactServer.createElement(App),
            webpackMap,
            {
              filterStackFrame,
            },
          );

          const passThrough = new Stream.PassThrough(streamOptions);
          flightStream.pipe(passThrough);
          passThrough.on('data', chunk => {
            chunks.push(chunk);
          });
          passThrough.on('end', resolve);
        });

        setTimeout(() => {
          staticEndTime = performance.now() + performance.timeOrigin;
          resolveInitialData();

          let index = 0;
          function resolveNext() {
            setTimeout(() => {
              laterDataResolvers[index++]();
              if (index < 40) {
                resolveNext();
              }
            });
          }
          setTimeout(resolveNext);
        });
      });

      const contentStream = new Stream.Readable({
        ...streamOptions,
        read() {},
      });
      const response = ReactServerDOMClient.createFromNodeStream(
        contentStream,
        {
          moduleMap: null,
          moduleLoading: null,
          serverModuleMap: null,
        },
        {
          endTime: staticEndTime,
        },
      );
      // The final write contains the completed model. The preceding writes
      // contain the debug rows produced while rendering it.
      for (let i = 0; i < chunks.length - 1; i++) {
        contentStream.push(chunks[i]);
      }

      const decoded = await response;

      function ClientRoot() {
        return decoded;
      }

      const flightError = new Error('Flight stream errored');
      const fizzAbortController = new AbortController();
      let caughtError;
      let ownerStack;
      const {prelude} = await new Promise(resolve => {
        let result;

        setTimeout(() => {
          result = ReactDOMFizzStatic.prerenderToNodeStream(
            React.createElement(ClientRoot),
            {
              signal: fizzAbortController.signal,
              onError(error) {
                caughtError = error;
                ownerStack = React.captureOwnerStack
                  ? React.captureOwnerStack()
                  : null;
              },
            },
          );
        });

        setTimeout(() => {
          contentStream.emit('error', flightError);
          contentStream.push(null);
          fizzAbortController.abort(new Error('Fizz aborted'));
          resolve(result);
        });
      });

      expect(await readResult(prelude)).toBe('');
      expect(caughtError).toBe(flightError);
      expect(normalizeCodeLocInfo(ownerStack)).toBe(
        '\n' +
          '    in loadInitialData (at **)\n' +
          '    in Dynamic (at **)\n' +
          '    in App (at **)',
      );
    });
  });

  it('warns with a tailored message if eval is not available in dev', async () => {
    // eslint-disable-next-line no-eval
    const previousEval = globalThis.eval.bind(globalThis);
    // eslint-disable-next-line no-eval
    globalThis.eval = () => {
      throw new Error('eval is disabled');
    };

    try {
      const readable = await serverAct(() =>
        ReactServerDOMServer.renderToReadableStream({}, webpackMap),
      );

      assertConsoleErrorDev([]);

      await ReactServerDOMClient.createFromReadableStream(readable, {
        serverConsumerManifest: {
          moduleMap: null,
          moduleLoading: null,
        },
      });

      assertConsoleErrorDev([
        'eval() is not supported in this environment. ' +
          'This can happen if you started the Node.js process with --disallow-code-generation-from-strings, ' +
          'or if `eval` was patched by other means. ' +
          'React requires eval() in development mode for various debugging features ' +
          'like reconstructing callstacks from a different environment.\n' +
          'React will never use eval() in production mode',
      ]);
    } finally {
      // eslint-disable-next-line no-eval
      globalThis.eval = previousEval;
    }
  });

  // Shared scenario for the two regression tests below. Both guard against
  // the same destination-backpressure bug — emitTextChunk and
  // emitTypedArrayChunk each push a [headerChunk, contentChunk] pair into
  // completedRegularChunks. Before the fix, a flush that broke between the
  // two writes left the content chunk stranded at the head of the queue,
  // and the next flush emitted any newly-arrived Import rows ahead of it —
  // splicing Import bytes into the position the Flight Client expects to
  // read as the row's content.
  //
  // The scenario embeds `payload` in the model under the key `payload` and
  // returns the deserialized model. Each test asserts that result.payload
  // round-trips identically to what the Flight Server emitted.
  async function runScenarioWithBackpressureBetweenHeaderAndContent(payload) {
    function Client1() {
      return <span>client1</span>;
    }
    // Client1's Import row must exceed VIEW_SIZE (4096) so writeStringChunk
    // takes its BIG path and calls destination.write directly. That write
    // returning false is what triggers the backpressure we want to test.
    const Client1Reference = clientExports(
      Client1,
      1,
      '/' + 'a'.repeat(5000),
      Promise.resolve(),
    );

    function Client2() {
      return <span>client2</span>;
    }
    const Client2Reference = clientExports(
      Client2,
      2,
      '/client2.js',
      Promise.resolve(),
    );

    let resolveAsync;
    const asyncPromise = new Promise(resolve => {
      resolveAsync = resolve;
    });

    async function AsyncWrapper() {
      await asyncPromise;
      return <Client2Reference />;
    }

    const model = {
      client: <Client1Reference />,
      payload,
      async: <AsyncWrapper />,
    };

    const heldCallbacks = [];
    const collectedChunks = [];

    // A destination that returns false from every write (highWaterMark: 1 in
    // byte mode) and never completes any of them until the test releases the
    // stored callback. This gives us deterministic control over when each write
    // finishes and when 'drain' fires.
    const destination = new Stream.Writable({
      highWaterMark: 1,
      write(chunk, encoding, callback) {
        collectedChunks.push(
          Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding),
        );
        heldCallbacks.push(callback);
      },
    });

    const finished = new Promise((resolve, reject) => {
      destination.on('finish', resolve);
      destination.on('error', reject);
    });

    // First flush: Client1's huge Import row hits backpressure, so the flush
    // loop reaches the payload row's [headerChunk, contentChunk] pair while
    // destinationHasCapacity is already false. Before the fix, this would
    // have encoded just the header into currentView, broken the loop, and
    // let completeWriting flush the header as its own write — stranding
    // the content chunk at the front of completedRegularChunks.
    const {pipe} = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream(model, webpackMap),
    );
    await serverAct(() => {
      pipe(destination);
    });

    // While the destination is still paused, push Client2's Import row into
    // completedImportChunks. No flush runs (request.destination is null after
    // the first flush's backpressure break).
    await serverAct(() => {
      resolveAsync();
    });

    // Release callbacks one at a time. The drain that empties the writable
    // buffer triggers flushCompletedChunks; before the fix, this is where
    // Client2's newly-queued Import row would have been emitted ahead of
    // the still-orphaned payload content chunk.
    while (heldCallbacks.length > 0) {
      await serverAct(() => {
        const cb = heldCallbacks.shift();
        cb();
      });
    }

    await finished;

    const readable = new Stream.Readable({read() {}});
    for (let i = 0; i < collectedChunks.length; i++) {
      readable.push(collectedChunks[i]);
    }
    readable.push(null);

    const response = ReactServerDOMClient.createFromNodeStream(readable, {
      moduleMap: null,
      moduleLoading: null,
    });
    return await response;
  }

  it("keeps a Text row's header and content chunks adjacent when a flush hits backpressure between them", async () => {
    // length >= 1024 makes the Flight Server outline this as a Text row via
    // serializeLargeTextString, which is where emitTextChunk pushes its
    // [headerChunk, textChunk] pair.
    const largeText = 'x'.repeat(2048);

    const result =
      await runScenarioWithBackpressureBetweenHeaderAndContent(largeText);

    // Before the fix, the Flight Client would have framed Client2's Import
    // row bytes as text-row content, making result.payload `<id>:I[...]...`
    // garbage rather than the x's the Flight Server emitted.
    expect(result.payload).toBe(largeText);
  });

  it("keeps a TypedArray row's header and content chunks adjacent when a flush hits backpressure between them", async () => {
    // emitTypedArrayChunk pushes the same [headerChunk, contentChunk] pair as
    // emitTextChunk. Before the fix, a flush break after the header would have
    // stranded the content chunk in exactly the same way.
    const binaryData = new Uint8Array(1024);
    for (let i = 0; i < binaryData.length; i++) {
      binaryData[i] = i % 256;
    }

    const result =
      await runScenarioWithBackpressureBetweenHeaderAndContent(binaryData);

    // Before the fix, the typed array's bytes would have been replaced by
    // Client2's Import row bytes followed by whatever happened to land in
    // the next 1024-byte window.
    expect(result.payload).toEqual(binaryData);
  });

  // A Node.js Buffer carries a `toJSON` method, so Flight serializes it through
  // that method instead of as binary, and warns. It is therefore deserialized
  // as a plain `{type: 'Buffer', data: [...]}` object rather than a
  // Buffer/Uint8Array.
  it('serializes a Node Buffer through its toJSON and warns', async () => {
    const buffer = Buffer.from([1, 2, 3, 4]);
    const stream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream({font: buffer}),
    );
    assertConsoleErrorDev([
      'Binary data with a toJSON method, such as a Node.js Buffer, is ' +
        'serialized through toJSON instead of as binary. Pass a ' +
        'Uint8Array or ArrayBuffer to send binary data.\n' +
        '  {font: Uint8Array}\n' +
        '         ^^^^^^^^^^',
    ]);
    const readable = new Stream.PassThrough(streamOptions);
    const promise = ReactServerDOMClient.createFromNodeStream(readable, {
      moduleMap: {},
      moduleLoading: webpackModuleLoading,
    });
    stream.pipe(readable);
    const result = await promise;
    expect(Buffer.isBuffer(result.font)).toBe(false);
    expect(result.font).toEqual({type: 'Buffer', data: [1, 2, 3, 4]});
  });

  it('does not consume an iterator while inspecting an awaited value for debug info', async () => {
    let resolveValue;
    const value = new Promise(resolve => (resolveValue = resolve));
    const stream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream({value}),
    );
    const readable = new Stream.PassThrough(streamOptions);
    const promise = ReactServerDOMClient.createFromNodeStream(readable, {
      moduleMap: {},
      moduleLoading: webpackModuleLoading,
    });
    stream.pipe(readable);
    // The debug info for the awaited value is emitted before the value is
    // serialized. The iterator must still have its items by then.
    await serverAct(() => resolveValue(['a', 'b'][Symbol.iterator]()));
    const result = await promise;
    expect(Array.from(await result.value)).toEqual(['a', 'b']);
  });

  it('can resolve a Promise before loading a module in another value that contains it', async () => {
    let resolveData;
    const data = new Promise(resolve => (resolveData = resolve));
    let resolveSection;
    const section = new Promise(resolve => (resolveSection = resolve));
    let loadModule;
    const moduleLoading = new Promise(resolve => (loadModule = resolve));
    const ClientModule = clientExports(
      {label: 'loaded'},
      'section',
      'section.js',
      moduleLoading,
    );

    const readable = new Stream.PassThrough(streamOptions);
    const response = ReactServerDOMClient.createFromNodeStream(readable, {
      moduleMap: null,
      moduleLoading: webpackModuleLoading,
    });
    await serverAct(() => {
      ReactServerDOMServer.renderToPipeableStream(
        {data, section},
        webpackMap,
      ).pipe(readable);
    });
    const result = await response;
    let receivedData = 'pending';
    let receivedSection = 'pending';
    result.data.then(value => (receivedData = value));
    result.section.then(value => (receivedSection = value));

    // Data from an I/O callback is also described in the response's debug info.
    const {AsyncResource} = require('async_hooks');
    const io = new AsyncResource('read');
    try {
      await serverAct(() => {
        io.runInAsyncScope(() =>
          resolveSection({data, label: ClientModule.label}),
        );
      });
      await serverAct(() => {
        io.runInAsyncScope(() => resolveData(null));
      });
      expect(receivedData).toBe(null);
      expect(receivedSection).toBe('pending');

      await serverAct(() => loadModule());
      expect(receivedSection.label).toBe('loaded');
      expect(await receivedSection.data).toBe(null);
    } finally {
      io.emitDestroy();
    }
  });

  it('detaches the abort listener from a composite signal once the prerender completes', async () => {
    // A composite signal from AbortSignal.any() is retained by the runtime for
    // as long as it has an abort listener attached, so a listener left behind
    // by a completed render keeps that render reachable for the lifetime of the
    // source signals.
    //
    // React bounds its listener with a lifetime signal, so the runtime removes
    // the listener rather than React calling removeEventListener. This test
    // observes the registration itself through a Node API, which is the only
    // way to see that removal. The suites that run under jsdom assert on the
    // lifetime signal instead.
    const {getEventListeners} = require('node:events');

    const outer = new AbortController();
    const timeout = new AbortController();
    const composite = AbortSignal.any([outer.signal, timeout.signal]);

    function App() {
      return <div>hello world</div>;
    }

    const {prelude} = await serverAct(() =>
      ReactServerDOMStaticServer.prerenderToNodeStream(<App />, webpackMap, {
        signal: composite,
      }),
    );
    expect(getEventListeners(composite, 'abort')).toHaveLength(1);

    await serverAct(
      () =>
        new Promise(resolve => {
          prelude.resume();
          prelude.on('end', resolve);
        }),
    );

    expect(getEventListeners(composite, 'abort')).toHaveLength(0);
  });

  // @gate __DEV__
  it('does not expose a debug-tree element whose props still hold an unresolved reference', async () => {
    // Regression test for react/react#37361.
    //
    // A server component element sits in its parent's componentInfo. Its props
    // object is shared with its own componentInfo, so the debug channel
    // outlines the props into a separate row. The client parses the props row
    // nested inside the parent's componentInfo row, and registers the element's
    // reference to the props row while that parse is still running.
    //
    // The client must not hand the element the props object at that point. The
    // props row still waits on a client module reference, and the element is
    // not part of that wait, so the lazy that wraps the element has to stay
    // pending until the props row completes. An element initialized early
    // carries the null placeholder where `ClientModule` belongs, which is what
    // DevTools reads. In DEV its props are also frozen, so the module write
    // that lands later throws, and the response rejects.
    //
    // The Suspense boundary inside PassthroughServerComponent keeps
    // PassthroughServerComponent's componentInfo on row 0 and moves
    // AsyncServerComponent's to the outlined row. Row 0 then resolves before
    // the module loads, and the element is observable through the root's debug
    // info while its props row is still waiting.
    const received = [];
    let resolveClientModuleChunk;
    const ClientModule = clientExports(
      {label: 'module'},
      '43',
      '/client-module.js',
      new Promise(resolve => (resolveClientModuleChunk = resolve)),
    );
    const ClientComponent = clientExports(function ClientComponent(props) {
      received.push({
        module:
          props.module === null
            ? 'null'
            : props.module === undefined
              ? 'undefined'
              : 'object',
        shared:
          props.shared === null
            ? 'null'
            : props.shared === undefined
              ? 'undefined'
              : 'object',
      });
      return React.createElement('span', null, 'client');
    });

    const shared = {};
    const longText = 'a'.repeat(4000);

    let resolveIo;
    async function AsyncServerComponent(props) {
      await new Promise(resolve => {
        resolveIo = resolve;
      });
      return ReactServer.createElement(
        'div',
        null,
        longText,
        ReactServer.createElement(ClientComponent, {
          shared: props.shared,
          module: props.ClientModule,
        }),
      );
    }

    function PassthroughServerComponent({children}) {
      return ReactServer.createElement(
        ReactServer.Suspense,
        {fallback: 'loading'},
        children,
      );
    }

    function App() {
      return ReactServer.createElement(PassthroughServerComponent, {
        shared,
        children: ReactServer.createElement(AsyncServerComponent, {
          shared,
          ClientModule,
        }),
      });
    }

    let debugText = '';
    const rscStream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream(
        ReactServer.createElement(App, null),
        webpackMap,
        {
          debugChannel: new Stream.Writable({
            write(chunk, encoding, callback) {
              debugText += Buffer.from(chunk).toString('utf8');
              callback();
            },
          }),
        },
      ),
    );

    const rscChunks = [];
    rscStream.pipe(
      new Stream.Writable({
        write(chunk, encoding, callback) {
          rscChunks.push(Buffer.from(chunk));
          callback();
        },
      }),
    );
    await actOnStream(() => resolveIo('io'));

    const debugReadable = new Stream.PassThrough(streamOptions);
    const rscReadable = new Stream.PassThrough(streamOptions);
    const response = ReactServerDOMClient.createFromNodeStream(
      rscReadable,
      createIdentityServerConsumerManifest(ClientComponent, ClientModule),
      {debugChannel: debugReadable},
    );

    function ClientRoot() {
      return use(response);
    }

    // The SSR render runs ClientComponent, which records the props it receives.
    const ssrErrors = [];
    const ssrStream = ReactDOMServer.renderToPipeableStream(
      React.createElement(ClientRoot),
      {
        onError(error) {
          ssrErrors.push(String(error).slice(0, 80));
        },
      },
    );
    await actOnStream(() =>
      ssrStream.pipe(new Stream.PassThrough(streamOptions)),
    );

    const debugRows = debugText.split('\n');
    for (let i = 0; i < debugRows.length; i++) {
      if (debugRows[i].length > 0) {
        await actOnStream(() => debugReadable.write(debugRows[i] + '\n'));
      }
    }
    await actOnStream(() => debugReadable.end());

    for (let i = 0; i < rscChunks.length; i++) {
      await actOnStream(() => rscReadable.write(rscChunks[i]));
    }
    await actOnStream(() => rscReadable.end());

    // Row 0 resolves before the module loads, because the boundary keeps
    // AsyncServerComponent's blocked debug chain off it.
    await expect(response).resolves.toBeDefined();
    const root = await response;

    // DevTools reads the element from the componentInfo's `children`, through
    // the payload of the lazy that wraps it. The status is recorded here and
    // asserted after the module resolves, so that a regression fails on the
    // frozen-props error first.
    const passthroughInfo = getDebugInfo(root).find(
      entry => entry.name === 'PassthroughServerComponent',
    );
    const asyncServerElementLazy = passthroughInfo.props.children;
    const payloadStatusBeforeModule = asyncServerElementLazy._payload.status;

    await actOnStream(() => resolveClientModuleChunk());

    // Without the fix, the element was initialized before the module arrived,
    // and writing the module into its frozen props throws. The SSR render
    // reports the error.
    expect(ssrErrors).toEqual([]);
    expect(received).toEqual([{module: 'object', shared: 'object'}]);

    // An element initialized before the module arrived carries the null
    // placeholder that DevTools reads, whether or not the write throws. The
    // lazy must not have resolved while its props row was waiting.
    expect(payloadStatusBeforeModule).not.toBe('fulfilled');

    // Resolve the lazy the way a renderer does. It holds the module now.
    const asyncServerElement = asyncServerElementLazy._init(
      asyncServerElementLazy._payload,
    );
    expect(asyncServerElement.props.ClientModule).toEqual({label: 'module'});
  });

  it.each([false, true])(
    'preserves leading U+FEFF in outlined text rows (split chunks: %s)',
    async splitChunks => {
      const model = {
        inline: '\uFEFFshort',
        outlined: '\uFEFF' + 'x'.repeat(1024),
        repeated: '\uFEFF\uFEFF' + 'y'.repeat(1024),
      };
      const stream = await serverAct(() =>
        ReactServerDOMServer.renderToPipeableStream(model),
      );
      const readable = new Stream.Transform({
        transform(chunk, encoding, callback) {
          if (splitChunks) {
            for (let i = 0; i < chunk.length; i++) {
              this.push(chunk.subarray(i, i + 1));
            }
          } else {
            this.push(chunk);
          }
          callback();
        },
      });
      const response = ReactServerDOMClient.createFromNodeStream(readable, {
        moduleMap: {},
        moduleLoading: webpackModuleLoading,
      });
      stream.pipe(readable);

      const result = await response;
      expect(result).toEqual(model);
    },
  );

  // @gate __DEV__
  it('consumes a leading byte order mark on the debug channel', async () => {
    let resolveModel;
    const model = new Promise(resolve => {
      resolveModel = resolve;
    });
    const onError = jest.fn();
    const debugChannel = new ReadableStream({
      start(controller) {
        const bytes = new TextEncoder().encode('\uFEFFQ:0\n');
        for (let i = 0; i < bytes.length; i++) {
          controller.enqueue(bytes.subarray(i, i + 1));
        }
        controller.close();
      },
    });
    const stream = await serverAct(() =>
      ReactServerDOMServer.renderToReadableStream(model, webpackMap, {
        debugChannel: {readable: debugChannel},
        onError,
      }),
    );
    const response = ReactServerDOMClient.createFromReadableStream(stream, {
      serverConsumerManifest: {
        moduleMap: null,
        moduleLoading: null,
      },
    });

    await serverAct(() => resolveModel('hello'));
    expect(await response).toBe('hello');
    expect(onError).not.toHaveBeenCalled();
    expect(debugChannel.locked).toBe(true);
  });

  it('consumes a typed array that spans its whole buffer', async () => {
    // Larger than VIEW_SIZE in ReactServerStreamConfigNode, so that the chunk
    // is written to the destination instead of being copied into React's
    // internal view.
    const LARGE = 10000;
    const bytes = new Uint8Array(LARGE).fill(7);
    const expected = bytes.slice();

    const stream = await serverAct(() => {
      return ReactServerDOMServer.renderToReadableStream({bytes}, webpackMap);
    });
    const result = await ReactServerDOMClient.createFromReadableStream(stream, {
      serverConsumerManifest: {
        moduleMap: null,
        moduleLoading: null,
      },
    });

    expect(result.bytes).toEqual(expected);
    if (ArrayBuffer.prototype.hasOwnProperty('detached')) {
      // The render transfers the buffer to the stream, in the same way that it
      // consumes a one shot iterable, so the caller's view is now detached.
      expect(bytes.byteLength).toBe(0);
    } else {
      // In environments where React can't detect detachment, we defensively copy the buffer.
      expect(bytes).toEqual(new Uint8Array(LARGE).fill(7));
      assertConsoleErrorDev([
        'React copied a partial view into a fresh buffer as a safety precaution because the environment does not implement ArrayBuffer.prototype.detached. ' +
          'This negatively impacts performance. ' +
          'Please upgrade to a modern Node.js version.',
      ]);
    }
  });

  it('does not detach a buffer that the rendered view is only a part of', async () => {
    // Larger than VIEW_SIZE in ReactServerStreamConfigNode, so that the chunk
    // is written to the destination instead of being copied into React's
    // internal view.
    const LARGE = 10000;
    const buffer = new ArrayBuffer(LARGE * 2);
    const renderedView = new Uint8Array(buffer, 0, LARGE).fill(1);
    const siblingView = new Uint8Array(buffer, LARGE, LARGE).fill(2);
    const expected = renderedView.slice();

    const stream = await serverAct(() => {
      return ReactServerDOMServer.renderToReadableStream(
        {renderedView},
        webpackMap,
      );
    });
    const result = await ReactServerDOMClient.createFromReadableStream(stream, {
      serverConsumerManifest: {
        moduleMap: null,
        moduleLoading: null,
      },
    });

    expect(result.renderedView).toEqual(expected);
    expect(siblingView.byteLength).toBe(LARGE);
  });

  // Node serves an allocation below `Buffer.poolSize >>> 1` from a slab that
  // it shares between unrelated Buffers. Detaching that slab breaks every one
  // of them. The default pool size has changed before, so the sizes here are
  // derived from it instead of being hard-coded.
  //
  // The second case covers the 64 KiB pool of Node 26 on older Node versions.
  // `Buffer.allocUnsafe` reads `Buffer.poolSize` for both its threshold check
  // and the size of the next slab that it allocates.
  it.each([
    ['the ambient pool size', null],
    ['a 64 KiB pool', 65536],
  ])('does not detach a Buffer pool slab with %s', async (_, poolSize) => {
    const previousPoolSize = Buffer.poolSize;
    if (poolSize !== null) {
      Buffer.poolSize = poolSize;
    }
    try {
      // The largest size that Node still serves from the pool.
      const size = (Buffer.poolSize >>> 1) - 1;
      const pooled = Buffer.allocUnsafe(size).fill(1);
      const slab = pooled.buffer;
      const slabSize = slab.byteLength;

      // This is the conversion that React's own warning about Buffer's toJSON
      // method asks users to perform.
      const bytes = new Uint8Array(
        pooled.buffer,
        pooled.byteOffset,
        pooled.byteLength,
      );

      // Only a view into a shared slab exercises the case.
      expect(slabSize).toBeGreaterThan(bytes.byteLength);

      const stream = await serverAct(() => {
        return ReactServerDOMServer.renderToReadableStream({bytes}, webpackMap);
      });
      const result = await ReactServerDOMClient.createFromReadableStream(
        stream,
        {
          serverConsumerManifest: {
            moduleMap: null,
            moduleLoading: null,
          },
        },
      );

      expect(result.bytes.byteLength).toBe(size);

      // A detached slab makes every later pooled allocation fail.
      expect(slab.byteLength).toBe(slabSize);
      expect(Buffer.allocUnsafe(1).byteLength).toBe(1);
    } finally {
      Buffer.poolSize = previousPoolSize;
    }
  });

  it('should transport promised subarrays sharing an ArrayBuffer', async () => {
    async function getResult() {
      const backing = new ArrayBuffer(10_000);
      const bytes = new Uint8Array(backing);
      const first = bytes.subarray(0, 5_000);
      const second = bytes.subarray(5_000);
      first.fill(1);
      second.fill(2);

      return {
        first: first,
        second: second,
      };
    }

    const stream = await serverAct(() => {
      return ReactServerDOMServer.renderToReadableStream(
        getResult(),
        webpackMap,
      );
    });
    const result = await ReactServerDOMClient.createFromReadableStream(stream, {
      serverConsumerManifest: {
        moduleMap: null,
        moduleLoading: null,
      },
    });

    expect(await result.first).toEqual(new Uint8Array(5_000).fill(1));
    expect(await result.second).toEqual(new Uint8Array(5_000).fill(2));
  });

  it('cannot transport multiple buffer-spanning view on the same underlying buffer', async () => {
    // Larger than VIEW_SIZE in ReactServerStreamConfigNode, so that the chunk
    // is written to the destination instead of being copied into React's
    // internal view.
    const LARGE = 10000;
    async function getResult() {
      const backing = new ArrayBuffer(LARGE);
      const first = new Uint8Array(backing);
      const second = new Uint8Array(backing);
      first.fill(1);

      return {
        first: first,
        second: second,
      };
    }

    const stream = await serverAct(() => {
      return ReactServerDOMServer.renderToReadableStream(
        getResult(),
        webpackMap,
      );
    });
    const result = ReactServerDOMClient.createFromReadableStream(stream, {
      serverConsumerManifest: {
        moduleMap: null,
        moduleLoading: null,
      },
    });
    if (ArrayBuffer.prototype.hasOwnProperty('detached')) {
      await expect(result).rejects.toThrow(
        'Cannot transport a detached buffer. ' +
          'This usually happens when trying to transport multiple buffer-spanning views on the same underyling buffer. ' +
          'Either reuse the exact same view by identity or copy the underlying buffer manually via `view.slice()`.',
      );
      assertConsoleErrorDev([
        'Error: Cannot transport a detached buffer. ' +
          'This usually happens when trying to transport multiple buffer-spanning views on the same underyling buffer. ' +
          'Either reuse the exact same view by identity or copy the underlying buffer manually via `view.slice()`.' +
          '\n    in <stack>',
      ]);
    } else {
      const {first, second} = await result;
      expect(first).toEqual(new Uint8Array(LARGE).fill(1));
      expect(second).toEqual(new Uint8Array(LARGE).fill(1));

      assertConsoleErrorDev([
        'React copied a partial view into a fresh buffer as a safety precaution because the environment does not implement ArrayBuffer.prototype.detached. ' +
          'This negatively impacts performance. ' +
          'Please upgrade to a modern Node.js version.',
      ]);
    }
  });

  it('copies resizable buffers', async () => {
    // Larger than VIEW_SIZE in ReactServerStreamConfigNode, so that the chunk
    // is written to the destination instead of being copied into React's
    // internal view.
    const LARGE = 10000;
    const buffer = new ArrayBuffer(LARGE, {maxByteLength: LARGE});
    const first = new Uint8Array(buffer);
    first.fill(1);

    let sendSecond;
    const model = {
      first: Promise.resolve(first),
      second: new Promise(resolve => {
        sendSecond = resolve;
      }),
    };

    const stream = await serverAct(() => {
      return ReactServerDOMServer.renderToReadableStream(model, webpackMap);
    });

    const result = await ReactServerDOMClient.createFromReadableStream(stream, {
      serverConsumerManifest: {
        moduleMap: null,
        moduleLoading: null,
      },
    });

    expect(await result.first).toEqual(new Uint8Array(LARGE).fill(1));
    await serverAct(async () => {
      buffer.resize(LARGE - 1);
      const second = new Uint8Array(buffer);
      await sendSecond(second);
    });
    expect(await result.second).toEqual(new Uint8Array(LARGE - 1).fill(1));
  });

  it('interrupts the stream when a write fails', async () => {
    // Larger than VIEW_SIZE in ReactServerStreamConfigEdge, so that the chunk
    // is written to the destination instead of being copied into React's
    // internal view.
    const LARGE = 10000;
    // We're simulating a bug where React attempts to write a detached buffer
    // or a SharedArrayBuffer. In newer environments we'd just use SharedArrayBuffer.
    // In older environments React will defensively copy the view which means
    // the underlying buffer will be a ArrayBuffer that can be safely written.
    // We just need to smuggle a chunk into the stream that we can identify to
    // throw at a specific time.
    const faultyBuffer = new ArrayBuffer(LARGE);
    const view = new Uint8Array(faultyBuffer);
    view.set([0xe, 0xa, 0xc, 0x7]);

    const originalEnqueue = ReadableByteStreamController.prototype.enqueue;
    jest
      .spyOn(ReadableByteStreamController.prototype, 'enqueue')
      .mockImplementation(function mockedEnqueue(chunk) {
        // the original view may have been copied so we need to match the marker
        if (
          chunk[0] === 0xe &&
          chunk[1] === 0xa &&
          chunk[2] === 0xc &&
          chunk[3] === 0x7
        ) {
          throw new TypeError(
            "The argument 'chunk' must not be backed by a SharedArrayBuffer.",
          );
        }
        return originalEnqueue.call(this, chunk);
      });

    // The faulty chunk is written only after the client has read the root row.
    // If they share a flush, the root can be queued behind earlier writes and
    // dropped when the stream errors, depending on how the rows before it are
    // split into writes.
    let sendFirst;
    let sendMore;
    const model = {
      first: new Promise(resolve => {
        sendFirst = resolve;
      }),
      second: new Promise(resolve => {
        sendMore = resolve;
      }),
    };

    const stream = await serverAct(() => {
      return ReactServerDOMServer.renderToReadableStream(model, webpackMap);
    });

    const [stream1, stream2] = stream.tee();

    let payload = '';
    const decoder = new TextDecoder();
    const reader = stream2.getReader();
    let readError;
    reader.read().then(function process({done, value}) {
      if (done) return;
      payload += decoder.decode(value, {stream: true});
      return reader.read().then(process, reason => {
        readError = reason;
      });
    });

    const result = await ReactServerDOMClient.createFromReadableStream(
      stream1,
      {
        serverConsumerManifest: {
          moduleMap: null,
          moduleLoading: null,
        },
      },
    );

    await serverAct(() => sendFirst(view));

    // This must fail. Adjust the mock above to be able to throw at a specific
    // point.
    await expect(result.first).rejects.toThrow(
      "The argument 'chunk' must not be backed by a SharedArrayBuffer.",
    );

    if (ArrayBuffer.prototype.hasOwnProperty('detached')) {
      assertConsoleErrorDev([
        // React will not defensively copy when we can determine if the buffer is
        // detached later.
        "TypeError: The argument 'chunk' must not be backed by a SharedArrayBuffer." +
          '\n    in <stack>',
      ]);
    } else {
      assertConsoleErrorDev([
        'React copied a partial view into a fresh buffer as a safety precaution because the environment does not implement ArrayBuffer.prototype.detached. ' +
          'This negatively impacts performance. ' +
          'Please upgrade to a modern Node.js version.',
        "TypeError: The argument 'chunk' must not be backed by a SharedArrayBuffer." +
          '\n    in <stack>',
      ]);
    }

    const partialPayload = payload;

    await sendMore('foo');
    await expect(result.second).rejects.toThrow(
      "The argument 'chunk' must not be backed by a SharedArrayBuffer.",
    );
    // an errored stream emitted incomplete data. Continuing to emit more would
    // produce a corrupted stream
    expect(payload).toBe(partialPayload);
    expect(readError.stack).toMatch(
      "TypeError: The argument 'chunk' must not be backed by a SharedArrayBuffer.",
    );
  });

  async function readTypedArray(bytes, options) {
    const stream = await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream({bytes}, webpackMap, options),
    );
    const readable = new Stream.PassThrough(streamOptions);
    const promise = ReactServerDOMClient.createFromNodeStream(readable, {
      moduleMap: {},
      moduleLoading: webpackModuleLoading,
    });
    stream.pipe(readable);
    const result = await promise;
    return result.bytes;
  }

  // @gate enableTaint
  it('checks the bytes of a typed array whose byteLength getter lies', async () => {
    const secret = new Uint32Array([0x5ec2e7, 0x70ce4, 0x5ec2e7, 0x70ce4]);
    ReactServer.experimental_taintUniqueValue(
      'Cannot pass a secret to the client',
      process,
      secret,
    );
    const bytes = new Uint32Array(secret);
    Object.defineProperty(bytes, 'byteLength', {get: () => undefined});
    const errors = [];
    await expect(
      readTypedArray(bytes, {
        onError(x) {
          errors.push(x.message);
        },
      }),
    ).rejects.toThrow();
    expect(errors).toEqual(['Cannot pass a secret to the client']);
  });

  // @gate enableTaint
  it('checks and writes the same bytes when a typed array’s buffer changes', async () => {
    const secret = new Uint32Array([0x5ec2e7, 0x70ce4, 0x5ec2e7, 0x70ce4]);
    ReactServer.experimental_taintUniqueValue(
      'Cannot pass a secret to the client',
      process,
      secret,
    );
    const bytes = new Uint32Array([1, 2, 3, 4]);
    const publicBuffer = bytes.buffer;
    let reads = 0;
    // Answers with the public bytes on the first read only.
    Object.defineProperty(bytes, 'buffer', {
      get() {
        return reads++ === 0 ? publicBuffer : secret.buffer;
      },
    });
    const result = await readTypedArray(bytes);
    expect(Array.from(result)).toEqual([1, 2, 3, 4]);
  });

  // @gate enableTaint
  it('writes the bytes it checked when the buffer changes after the check', async () => {
    // Larger than a view, so writing it reads the buffer's `resizable`.
    const length = 1250;
    const secret = new Uint32Array(length).fill(0x5ec2e7);
    ReactServer.experimental_taintUniqueValue(
      'Cannot pass a secret to the client',
      process,
      secret,
    );
    const bytes = new Uint32Array(length).fill(1);
    const buffer = bytes.buffer;
    // Overwrites the bytes with the secret when it's read.
    Object.defineProperty(buffer, 'resizable', {
      get() {
        new Uint32Array(buffer).set(secret);
        return false;
      },
    });
    const result = await readTypedArray(bytes);
    if (!ArrayBuffer.prototype.hasOwnProperty('detached')) {
      assertConsoleErrorDev([
        'React copied a partial view into a fresh buffer as a safety precaution because the environment does not implement ArrayBuffer.prototype.detached. ' +
          'This negatively impacts performance. ' +
          'Please upgrade to a modern Node.js version.',
      ]);
    }
    expect(result[0]).toBe(1);
    expect(result[length - 1]).toBe(1);
  });

  it('retries pinged work in the async context the request was created in', async () => {
    const {AsyncLocalStorage} = require('async_hooks');
    const storage = new AsyncLocalStorage();

    // Unlike a native promise, a custom thenable calls its listeners in the
    // context of whoever resolves it.
    const listeners = [];
    const thenable = {
      then(resolve) {
        listeners.push(resolve);
      },
    };

    function Component() {
      ReactServer.use(thenable);
      return {store: storage.getStore()};
    }

    const stream = await serverAct(() =>
      storage.run('request', () =>
        ReactServerDOMServer.renderToPipeableStream(<Component />),
      ),
    );
    const readable = new Stream.PassThrough(streamOptions);
    const stringResult = readResult(readable);
    stream.pipe(readable);

    expect(listeners.length).toBeGreaterThan(0);
    await serverAct(() =>
      storage.run('other', () => {
        thenable.status = 'fulfilled';
        thenable.value = undefined;
        listeners.forEach(listener => listener());
      }),
    );

    const result = await stringResult;
    expect(result).toContain('"store":"request"');
  });

  it('retries pinged work in the async context the request was created in without AsyncLocalStorage.snapshot', async () => {
    const {AsyncLocalStorage} = require('async_hooks');
    const storage = new AsyncLocalStorage();

    const listeners = [];
    const thenable = {
      then(resolve) {
        listeners.push(resolve);
      },
    };

    function Component() {
      ReactServer.use(thenable);
      return {store: storage.getStore()};
    }

    const snapshot = AsyncLocalStorage.snapshot;
    AsyncLocalStorage.snapshot = undefined;
    try {
      const stream = await serverAct(() =>
        storage.run('request', () =>
          ReactServerDOMServer.renderToPipeableStream(<Component />),
        ),
      );
      const readable = new Stream.PassThrough(streamOptions);
      const stringResult = readResult(readable);
      stream.pipe(readable);

      expect(listeners.length).toBeGreaterThan(0);
      await serverAct(() =>
        storage.run('other', () => {
          thenable.status = 'fulfilled';
          thenable.value = undefined;
          listeners.forEach(listener => listener());
        }),
      );

      const result = await stringResult;
      expect(result).toContain('"store":"request"');
    } finally {
      AsyncLocalStorage.snapshot = snapshot;
    }
  });

  // @gate __DEV__
  it('preserves a debug failure when reading an otherwise independent model', async () => {
    let rejectModule;
    const moduleLoading = new Promise(
      (resolve, reject) => (rejectModule = reject),
    );
    // Production omits debug props, so it never subscribes to this module.
    moduleLoading.catch(() => {});
    const ClientModule = clientExports(
      {label: 'loaded'},
      'debug-props',
      '/debug-props.js',
      moduleLoading,
    );
    function Component() {
      return 'ready';
    }
    const text = await readResult(
      ReactServerDOMServer.renderToPipeableStream(
        ReactServer.createElement(Component, {module: ClientModule.label}),
        webpackMap,
      ),
    );
    const readable = new Stream.PassThrough(streamOptions);
    const result = ReactServerDOMClient.createFromNodeStream(readable, {
      moduleMap: null,
      moduleLoading: webpackModuleLoading,
    });
    await serverAct(() => readable.end(text));
    // The value itself has no module dependency. Its debug props fail before
    // anyone demands it, and reading it must preserve that failure.
    const moduleError = new Error('debug module failed');
    await serverAct(() => rejectModule(moduleError));
    await expect(Promise.resolve(result)).rejects.toBe(moduleError);
  });

  it('refers to a repeated suspended server component lazily', async () => {
    let release;
    const gate = new Promise(r => (release = r));
    function Shared() {
      ReactServer.use(gate);
      return ReactServer.createElement('b', null, 'shared');
    }
    const el = ReactServer.createElement(Shared);
    const stream = await serverAct(() =>
      ReactServerDOMServer.renderToReadableStream(
        {first: el, second: el, m: new Map([['k', el]]), element: el},
        webpackMap,
      ),
    );
    // The root resolves before the component does. A later occurrence that
    // referred to it by value would make the whole root wait for it to render.
    const result = await ReactServerDOMClient.createFromReadableStream(stream, {
      serverConsumerManifest: {moduleMap: null, moduleLoading: null},
    });
    expect(Object.keys(result)).toEqual(['first', 'second', 'm', 'element']);

    // Each occurrence is a lazy that resolves once the component renders.
    await serverAct(() => release());
    const html = await serverAct(() =>
      readResult(
        ReactDOMServer.renderToPipeableStream(
          React.createElement(
            'div',
            null,
            result.first,
            result.second,
            result.element,
            result.m.get('k'),
          ),
        ),
      ),
    );
    expect(html).toBe(
      '<div><b>shared</b><b>shared</b><b>shared</b><b>shared</b></div>',
    );
  });

  it('resolves the root even when a repeated suspended component rejects', async () => {
    let fail;
    const gate = new Promise((_, reject) => (fail = reject));
    gate.catch(() => {});
    function Shared() {
      ReactServer.use(gate);
      return ReactServer.createElement('b', null, 'shared');
    }
    const el = ReactServer.createElement(Shared);
    const errors = [];
    const stream = await serverAct(() =>
      ReactServerDOMServer.renderToReadableStream(
        {first: el, second: el},
        webpackMap,
        {
          onError(x) {
            errors.push(x.message);
          },
        },
      ),
    );
    // The root resolves even though the component has not; only the lazy
    // occurrences carry the failure.
    const result = await ReactServerDOMClient.createFromReadableStream(stream, {
      serverConsumerManifest: {moduleMap: null, moduleLoading: null},
    });
    expect(Object.keys(result)).toEqual(['first', 'second']);
    await serverAct(() => fail(new Error('boom')));
    const rendered = serverAct(() =>
      readResult(
        ReactDOMServer.renderToPipeableStream(
          React.createElement('div', null, result.first, result.second),
          {
            onError() {},
          },
        ),
      ),
    );
    await expect(rendered).rejects.toThrow();
    expect(errors).toContain('boom');
  });
});
