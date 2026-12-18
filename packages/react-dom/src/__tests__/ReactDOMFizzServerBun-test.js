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

let Stream;
let React;
let ReactDOMFizzServer;
let act;

describe('ReactDOMFizzServerBun', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMFizzServer = require('react-dom/server.bun');
    Stream = require('stream');
    act = require('internal-test-utils').act;
  });

  function getCountingWritable() {
    const output = {result: '', writes: 0};
    const writable = new Stream.Writable({
      write(chunk, encoding, callback) {
        output.writes++;
        output.result += chunk.toString('utf8');
        callback();
      },
    });
    return {writable, output};
  }

  function Table({rows}) {
    const items = Array.from({length: rows}, (_, index) => (
      <tr key={index + 1}>
        <td>{index + 1}</td>
        <td>Item {index + 1}</td>
      </tr>
    ));
    return (
      <table>
        <tbody>{items}</tbody>
      </table>
    );
  }

  it('should call renderToPipeableStream', async () => {
    const {writable, output} = getCountingWritable();
    await act(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
        <div>hello world</div>,
      );
      pipe(writable);
    });
    expect(output.result).toMatchInlineSnapshot(`"<div>hello world</div>"`);
  });

  it('buffers the chunks it writes to a Writable', async () => {
    const {writable, output} = getCountingWritable();
    await act(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
        <Table rows={300} />,
      );
      pipe(writable);
    });
    expect(output.result).toContain('<td>300</td><td>Item <!-- -->300</td>');
    // The table holds more than 10,000 characters. React writes them in
    // chunks of 4096 characters or more, not one chunk for each element.
    expect(output.result.length).toBeGreaterThan(10000);
    expect(output.writes).toBeLessThan(output.result.length / 4096 + 2);
  });
});
