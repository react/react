/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import {
  MESSAGE_CHUNK_SIZE,
  createMessageChunkReassembler,
  isMessageChunk,
} from '../messageChunking';

const PORT_MESSAGE_LIMIT = MESSAGE_CHUNK_SIZE * 2;

describe('proxy content script', () => {
  let ports;
  let delivered;

  function createPort() {
    const messageListeners = [];
    const port = {
      isDisconnected: false,
      onMessage: {addListener: fn => messageListeners.push(fn)},
      onDisconnect: {addListener() {}},
      postMessage(message) {
        if (port.isDisconnected) {
          throw new Error('Attempting to use a disconnected port object');
        }
        if (JSON.stringify(message).length > PORT_MESSAGE_LIMIT) {
          throw new Error('Message exceeded maximum allowed size of 64MiB.');
        }
        delivered.push(message);
      },
      sendFromDevTools(message) {
        messageListeners.forEach(fn => fn(message));
      },
    };
    return port;
  }

  function connectBridge() {
    ports[ports.length - 1].sendFromDevTools({
      source: 'react-devtools-background',
      payload: {type: 'react-devtools-extension-bridge-connection-ready'},
    });
  }

  function sendFromBackend(event, payload) {
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        data: {source: 'react-devtools-bridge', payload: {event, payload}},
      }),
    );
  }

  function receivedByDevTools() {
    const reassemble = createMessageChunkReassembler();
    const messages = [];
    delivered.forEach(message => {
      if (isMessageChunk(message)) {
        const reassembled = reassemble((message: any));
        if (reassembled !== null) {
          messages.push(reassembled.message);
        }
      } else if (message.event !== undefined) {
        messages.push(message);
      }
    });
    return messages;
  }

  beforeEach(() => {
    ports = [];
    delivered = [];
    delete window.__REACT_DEVTOOLS_PROXY_INJECTED__;
    global.chrome = {
      runtime: {
        connect() {
          const port = createPort();
          ports.push(port);
          return port;
        },
        sendMessage() {},
        onMessage: {addListener() {}},
      },
    };
    jest.isolateModules(() => {
      require('../contentScripts/proxy');
    });
    window.dispatchEvent(new Event('pagereveal'));
  });

  afterEach(() => {
    window.dispatchEvent(new Event('pagehide'));
    delete global.chrome;
  });

  it('keeps delivering messages after one that is too large for a port', () => {
    connectBridge();
    const profilingData = {blob: 'x'.repeat(PORT_MESSAGE_LIMIT + 1)};
    sendFromBackend('operations', [1]);
    sendFromBackend('profilingData', profilingData);
    sendFromBackend('operations', [2]);

    const received = receivedByDevTools();
    expect(received.map(message => message.event)).toEqual([
      'operations',
      'profilingData',
      'operations',
    ]);
    expect(received[1].payload).toEqual(profilingData);
    expect(received[2].payload).toEqual([2]);
  });

  it('keeps a chunked message queued while the port is disconnected', () => {
    connectBridge();
    ports[0].isDisconnected = true;
    sendFromBackend('profilingData', {blob: 'x'.repeat(PORT_MESSAGE_LIMIT)});
    sendFromBackend('operations', [3]);
    expect(receivedByDevTools()).toEqual([]);

    ports[0].isDisconnected = false;
    connectBridge();
    expect(receivedByDevTools().map(message => message.event)).toEqual([
      'profilingData',
      'operations',
    ]);
  });
});
