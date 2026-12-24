/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Chrome rejects extension port messages larger than 64 MiB. Each chunk holds
// a slice of the JSON string, which is escaped again when the chunk itself is
// serialized, so slices stay far below the limit.
export const MESSAGE_CHUNK_SIZE: number = 8 * 1024 * 1024;

const MESSAGE_CHUNK_SOURCE = 'react-devtools-message-chunk';

export type MessageChunk = {
  source: 'react-devtools-message-chunk',
  id: number,
  index: number,
  total: number,
  data: string,
};

export function isMessageChunk(message: mixed): boolean %checks {
  return (
    message !== null &&
    typeof message === 'object' &&
    message.source === MESSAGE_CHUNK_SOURCE
  );
}

export function createMessageChunks(
  serializedMessage: string,
  id: number,
): Array<MessageChunk> {
  const total = Math.max(
    1,
    Math.ceil(serializedMessage.length / MESSAGE_CHUNK_SIZE),
  );
  const chunks: Array<MessageChunk> = [];
  for (let index = 0; index < total; index++) {
    chunks.push({
      source: MESSAGE_CHUNK_SOURCE,
      id,
      index,
      total,
      data: serializedMessage.slice(
        index * MESSAGE_CHUNK_SIZE,
        (index + 1) * MESSAGE_CHUNK_SIZE,
      ),
    });
  }
  return chunks;
}

// A port delivers messages in order and the sender posts all chunks of a
// message back to back, so only one chunked message is in flight at a time.
// A chunk that does not continue the current message starts over, which drops
// a message whose sender disconnected halfway through and resent it later.
export function createMessageChunkReassembler(): (
  chunk: MessageChunk,
) => {message: mixed} | null {
  let currentId: number | null = null;
  let parts: Array<string> = [];

  return function reassemble(chunk: MessageChunk) {
    if (chunk.index === 0) {
      currentId = chunk.id;
      parts = [];
    } else if (chunk.id !== currentId || chunk.index !== parts.length) {
      currentId = null;
      parts = [];
      return null;
    }

    parts.push(chunk.data);
    if (parts.length < chunk.total) {
      return null;
    }

    const serializedMessage = parts.join('');
    currentId = null;
    parts = [];
    return {message: JSON.parse(serializedMessage)};
  };
}
