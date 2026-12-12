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
  createMessageChunks,
  isMessageChunk,
} from '../messageChunking';

describe('extension message chunking', () => {
  const bigMessage = {
    event: 'profilingData',
    payload: {data: 'x'.repeat(MESSAGE_CHUNK_SIZE * 2 + 17)},
  };

  it('splits a large message into chunks and puts it back together', () => {
    const chunks = createMessageChunks(JSON.stringify(bigMessage), 1);
    expect(chunks).toHaveLength(3);
    chunks.forEach(chunk => {
      expect(isMessageChunk(chunk)).toBe(true);
      expect(chunk.data.length).toBeLessThanOrEqual(MESSAGE_CHUNK_SIZE);
    });

    const reassemble = createMessageChunkReassembler();
    expect(reassemble(chunks[0])).toBe(null);
    expect(reassemble(chunks[1])).toBe(null);
    expect(reassemble(chunks[2])).toEqual({message: bigMessage});
  });

  it('does not treat bridge messages as chunks', () => {
    expect(isMessageChunk({event: 'operations', payload: [1, 2, 3]})).toBe(
      false,
    );
    expect(isMessageChunk(null)).toBe(false);
    expect(isMessageChunk('profilingData')).toBe(false);
  });

  it('drops a partial message when a resent copy starts over', () => {
    const serialized = JSON.stringify(bigMessage);
    const firstAttempt = createMessageChunks(serialized, 1);
    const secondAttempt = createMessageChunks(serialized, 2);

    const reassemble = createMessageChunkReassembler();
    expect(reassemble(firstAttempt[0])).toBe(null);
    expect(reassemble(secondAttempt[0])).toBe(null);
    expect(reassemble(secondAttempt[1])).toBe(null);
    expect(reassemble(secondAttempt[2])).toEqual({message: bigMessage});
  });

  it('ignores chunks that arrive without the start of their message', () => {
    const chunks = createMessageChunks(JSON.stringify(bigMessage), 1);
    const reassemble = createMessageChunkReassembler();
    expect(reassemble(chunks[1])).toBe(null);
    expect(reassemble(chunks[2])).toBe(null);
  });
});
