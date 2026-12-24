/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

/* global Bun */

import type {Writable} from 'stream';

type BunReadableStreamController = ReadableStreamController & {
  end(): mixed,
  write(data: Chunk | BinaryChunk): void,
  error(error: Error): void,
  flush?: () => void,
};

interface MightBeFlushable {
  flush?: () => void;
}

export type Destination =
  | BunReadableStreamController
  | (Writable & MightBeFlushable);

export type PrecomputedChunk = string;
export opaque type Chunk = string;
export type BinaryChunk = $ArrayBufferView;

export function scheduleWork(callback: () => void) {
  setTimeout(callback, 0);
}

export const scheduleMicrotask = queueMicrotask;

export function flushBuffered(destination: Destination) {
  // Bun direct streams provide a flush function.
  // If we don't have any more data to send right now.
  // Flush whatever is in the buffer to the wire.
  if (typeof destination.flush === 'function') {
    destination.flush();
  }
}

// React appends each string chunk to buffered, and writes buffered when it holds
// BUFFER_SIZE or more characters, so that the destination receives fewer and
// larger writes. A Bun direct stream buffers writes, but a Node.js Writable does not.
const BUFFER_SIZE = 4096;
let buffered = '';
let destinationHasCapacity = true;

export function beginWriting(destination: Destination) {
  buffered = '';
  destinationHasCapacity = true;
}

function writeToDestination(
  destination: Destination,
  chunk: PrecomputedChunk | Chunk | BinaryChunk,
) {
  // $FlowFixMe[incompatible-type]: write() is compatible with both types in Bun
  const currentHasCapacity = !!destination.write(chunk);
  destinationHasCapacity = destinationHasCapacity && currentHasCapacity;
}

function writeBuffered(destination: Destination) {
  if (buffered.length > 0) {
    const chunk = buffered;
    buffered = '';
    writeToDestination(destination, chunk);
  }
}

export function writeChunk(
  destination: Destination,
  chunk: PrecomputedChunk | Chunk | BinaryChunk,
): void {
  if (typeof chunk === 'string') {
    buffered += chunk;
    if (buffered.length >= BUFFER_SIZE) {
      writeBuffered(destination);
    }
    return;
  }

  if (chunk.byteLength === 0) {
    return;
  }

  // A binary chunk is written as is, after the strings that precede it.
  writeBuffered(destination);
  writeToDestination(destination, chunk);
}

export function writeChunkAndReturn(
  destination: Destination,
  chunk: PrecomputedChunk | Chunk | BinaryChunk,
): boolean {
  writeChunk(destination, chunk);
  return destinationHasCapacity;
}

export function completeWriting(destination: Destination) {
  writeBuffered(destination);
  destinationHasCapacity = true;
}

export function close(destination: Destination) {
  destination.end();
}

export function stringToChunk(content: string): Chunk {
  return content;
}

export function stringToPrecomputedChunk(content: string): PrecomputedChunk {
  return content;
}

export function typedArrayToBinaryChunk(
  content: $ArrayBufferView,
): BinaryChunk {
  // TODO: Does this needs to be cloned if it's transferred in enqueue()?
  return content;
}

export function byteLengthOfChunk(chunk: Chunk | PrecomputedChunk): number {
  return Buffer.byteLength(chunk, 'utf8');
}

export function byteLengthOfBinaryChunk(chunk: BinaryChunk): number {
  return chunk.byteLength;
}

export function closeWithError(destination: Destination, error: mixed): void {
  // $FlowFixMe[incompatible-use]
  // $FlowFixMe[method-unbinding]
  if (typeof destination.error === 'function') {
    // $FlowFixMe[incompatible-type]: This is an Error object or the destination accepts other types.
    destination.error(error);

    // $FlowFixMe[incompatible-use]
    // $FlowFixMe[method-unbinding]
  } else if (typeof destination.destroy === 'function') {
    // $FlowFixMe[incompatible-type]: This is an Error object or the destination accepts other types.
    destination.destroy(error);

    // $FlowFixMe[incompatible-use]
    // $FlowFixMe[method-unbinding]
  } else if (typeof destination.close === 'function') {
    // Earlier implementations doesn't support this method. In that environment you're
    // supposed to throw from a promise returned but we don't return a promise in our
    // approach. We could fork this implementation but this is environment is an edge
    // case to begin with. It's even less common to run this in an older environment.
    // Even then, this is not where errors are supposed to happen and they get reported
    // to a global callback in addition to this anyway. So it's fine just to close this.
    destination.close();
  }
}

export function createFastHash(input: string): number {
  return Bun.hash(input);
}

export function readAsDataURL(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then(arrayBuffer => {
    const encoded = Buffer.from(arrayBuffer).toString('base64');
    const mimeType = blob.type || 'application/octet-stream';
    return 'data:' + mimeType + ';base64,' + encoded;
  });
}
