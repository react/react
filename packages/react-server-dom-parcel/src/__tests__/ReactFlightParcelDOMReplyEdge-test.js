/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment ./scripts/jest/ReactDOMServerIntegrationEnvironment
 */

'use strict';

let ReactServerDOMServer;
let ReactServerDOMClient;

describe('ReactFlightParcelDOMReplyEdge', () => {
  beforeEach(() => {
    jest.resetModules();
    // Simulate the condition resolution
    jest.mock('react', () => require('react/react.react-server'));
    jest.mock('react-server-dom-parcel/server', () =>
      require('react-server-dom-parcel/server.edge'),
    );
    ReactServerDOMServer = require('react-server-dom-parcel/server.edge');
    jest.resetModules();
    ReactServerDOMClient = require('react-server-dom-parcel/client.edge');
  });

  async function* iterateReply(body) {
    if (typeof body === 'string') {
      yield ['0', body];
    } else {
      yield* body;
    }
  }

  it('applies arraySizeLimit in decodeReply', async () => {
    const body = await ReactServerDOMClient.encodeReply(new Array(10).fill(0));

    await expect(
      (async () =>
        ReactServerDOMServer.decodeReply(body, {arraySizeLimit: 5}))(),
    ).rejects.toThrow('Maximum array nesting exceeded.');
  });

  it('applies arraySizeLimit in decodeReplyFromAsyncIterable', async () => {
    const items = new Array(10).fill(0);
    const body = await ReactServerDOMClient.encodeReply(items);

    const decoded = await ReactServerDOMServer.decodeReplyFromAsyncIterable(
      iterateReply(body),
      {arraySizeLimit: 20},
    );
    expect(decoded).toEqual(items);

    await expect(
      (async () =>
        ReactServerDOMServer.decodeReplyFromAsyncIterable(iterateReply(body), {
          arraySizeLimit: 5,
        }))(),
    ).rejects.toThrow('Maximum array nesting exceeded.');
  });
});
