/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */
import hasOwnProperty from 'shared/hasOwnProperty';

export type Destination = ReadableStreamController;

export type PrecomputedChunk = Uint8Array;
// A Chunk is either encoded bytes or a short string known to only contain ASCII
// characters (see stringToChunk), which is written without being encoded.
export opaque type Chunk = Uint8Array | string;
export type BinaryChunk = Uint8Array;

const supportsArrayBufferDetached = hasOwnProperty.call(
  ArrayBuffer.prototype,
  'detached',
);
let didWarnAboutMissingArrayBufferDetached = false;

function handleErrorInNextTick(error: any) {
  setTimeout(() => {
    throw error;
  });
}

const LocalPromise = Promise;

export const scheduleMicrotask: (callback: () => void) => void =
  typeof queueMicrotask === 'function'
    ? queueMicrotask
    : callback => {
        LocalPromise.resolve(null).then(callback).catch(handleErrorInNextTick);
      };

export function scheduleWork(callback: () => void) {
  setTimeout(callback, 0);
}

export function flushBuffered(destination: Destination) {
  // WHATWG Streams do not yet have a way to flush the underlying
  // transform streams. https://github.com/whatwg/streams/issues/960
}

// A chunk larger than VIEW_SIZE is written to the destination as is. A smaller
// chunk is copied into currentView, which React allocates and owns, so that the
// destination receives fewer and larger writes.
const VIEW_SIZE = 4096;
let currentView = null;
let writtenBytes = 0;

export function beginWriting(destination: Destination) {
  currentView = new Uint8Array(VIEW_SIZE);
  writtenBytes = 0;
}

export function writeChunk(
  destination: Destination,
  chunk: PrecomputedChunk | Chunk | BinaryChunk,
): void {
  if (typeof chunk === 'string') {
    if (chunk.length > VIEW_SIZE - writtenBytes) {
      // Rare: at most once per view. Encode it so that it is split at the end
      // of the view the same way as any other chunk.
      writeChunk(destination, textEncoder.encode(chunk));
      return;
    }
    // Every character is ASCII so each UTF-16 code unit is one UTF-8 byte.
    const view: Uint8Array = currentView as any;
    for (let i = 0; i < chunk.length; i++) {
      view[writtenBytes + i] = chunk.charCodeAt(i);
    }
    writtenBytes += chunk.length;
    return;
  }
  if (chunk.byteLength === 0) {
    if (supportsArrayBufferDetached) {
      // $FlowFixMe[prop-missing] -- supportsArrayBufferDetached implies it does exist.
      if (chunk.buffer.detached) {
        throw new Error(
          'Cannot transport a detached buffer. ' +
            'This usually happens when trying to transport multiple buffer-spanning views on the same underyling buffer. ' +
            'Either reuse the exact same view by identity or copy the underlying buffer manually via `view.slice()`.',
        );
      }
    } else if (__DEV__) {
      if (!didWarnAboutMissingArrayBufferDetached) {
        console.error(
          'React encountered an empty buffer when writing in an environment that ' +
            'does not support ArrayBuffer.prototype.detached. ' +
            'This could be a security issue if the buffer was not actually empty. ' +
            'Please use a modern Edge runtime that supports ArrayBuffer.prototype.detached.',
        );
        didWarnAboutMissingArrayBufferDetached = true;
      }
    }
    return;
  }

  if (chunk.byteLength > VIEW_SIZE) {
    // this chunk may overflow a single view which implies it was not
    // one that is cached by the streaming renderer. We will enqueu
    // it directly and expect it is not re-used
    if (writtenBytes > 0) {
      destination.enqueue(
        new Uint8Array(
          (currentView as any as Uint8Array).buffer,
          0,
          writtenBytes,
        ),
      );
      currentView = new Uint8Array(VIEW_SIZE);
      writtenBytes = 0;
    }
    destination.enqueue(chunk);
    return;
  }

  let bytesToWrite = chunk;
  const allowableBytes =
    (currentView as any as Uint8Array).length - writtenBytes;
  if (allowableBytes < bytesToWrite.byteLength) {
    // this chunk would overflow the current view. We enqueue a full view
    // and start a new view with the remaining chunk
    if (allowableBytes === 0) {
      // the current view is already full, send it
      destination.enqueue(currentView);
    } else {
      // fill up the current view and apply the remaining chunk bytes
      // to a new view.
      (currentView as any as Uint8Array).set(
        bytesToWrite.subarray(0, allowableBytes),
        writtenBytes,
      );
      // writtenBytes += allowableBytes; // this can be skipped because we are going to immediately reset the view
      destination.enqueue(currentView);
      bytesToWrite = bytesToWrite.subarray(allowableBytes);
    }
    currentView = new Uint8Array(VIEW_SIZE);
    writtenBytes = 0;
  }
  (currentView as any as Uint8Array).set(bytesToWrite, writtenBytes);
  writtenBytes += bytesToWrite.byteLength;
}

export function writeChunkAndReturn(
  destination: Destination,
  chunk: PrecomputedChunk | Chunk | BinaryChunk,
): boolean {
  writeChunk(destination, chunk);
  // in web streams there is no backpressure so we can alwas write more
  return true;
}

export function completeWriting(destination: Destination) {
  if (currentView && writtenBytes > 0) {
    destination.enqueue(new Uint8Array(currentView.buffer, 0, writtenBytes));
    currentView = null;
    writtenBytes = 0;
  }
}

export function close(destination: Destination) {
  destination.close();
}

const textEncoder = new TextEncoder();

// Server output is mostly made of many short ASCII strings such as HTML
// attribute names and values. Encoding each of them allocates a typed array
// that is only copied into currentView, so a short ASCII string is kept as a
// string and copied when it is written instead. Longer strings are encoded,
// since the encoder is faster than checking and copying them in JavaScript.
const MAX_ASCII_STRING_CHUNK_LENGTH = 256;
const nonASCIIPattern = /[^\x00-\x7F]/;

export function stringToChunk(content: string): Chunk {
  if (
    content.length > MAX_ASCII_STRING_CHUNK_LENGTH ||
    nonASCIIPattern.test(content)
  ) {
    return textEncoder.encode(content);
  }
  return content;
}

export function stringToPrecomputedChunk(content: string): PrecomputedChunk {
  const precomputedChunk = textEncoder.encode(content);

  if (__DEV__) {
    if (precomputedChunk.byteLength > VIEW_SIZE) {
      console.error(
        'precomputed chunks must be smaller than the view size configured for this host. This is a bug in React.',
      );
    }
  }

  return precomputedChunk;
}

export function typedArrayToBinaryChunk(
  content: $ArrayBufferView,
): BinaryChunk {
  // Convert any non-Uint8Array array to Uint8Array. We could avoid this for Uint8Arrays.
  // If we passed through this straight to enqueue we wouldn't have to convert it but since
  // we need to copy the buffer in that case, we need to convert it to copy it.
  // When we copy it into another array using set() it needs to be a Uint8Array.
  const view = new Uint8Array(
    content.buffer,
    content.byteOffset,
    content.byteLength,
  );
  // A byte stream transfers, and thereby detaches, the whole ArrayBuffer of
  // every chunk it receives. React writes a chunk larger than VIEW_SIZE
  // directly to the destination, so such a chunk must own its whole buffer.
  //
  // The render consumes a typed array that spans its whole buffer, in the same
  // way that it consumes a one shot iterable.
  //
  // React copies a view into a part of a buffer, because the rest of that
  // buffer does not belong to this chunk.
  if (content.byteLength > VIEW_SIZE) {
    // As a heuristic we assume partial views mean multiple views on the same
    // underlying buffer are being transported. We slice to avoid buffer detachment.
    const isViewBufferSpanning =
      content.byteOffset === 0 &&
      content.byteLength === content.buffer.byteLength;
    if (
      !isViewBufferSpanning ||
      // To allow resizing buffers after they have been transported.
      // Also as a precaution in case the underlying buffer gets resized between
      // render and write.
      // $FlowFixMe[prop-missing] prop missing in older envs = not resizable
      content.buffer.resizable
    ) {
      return view.slice();
    }
    if (!supportsArrayBufferDetached) {
      // We're defensively slicing for older environments where we can't reliably
      // check later if the ArrayBuffer became detached.
      if (__DEV__) {
        if (!didWarnAboutMissingArrayBufferDetached) {
          console.error(
            'React copied a partial view into a fresh buffer as a safety precaution ' +
              'because the environment does not implement ArrayBuffer.prototype.detached. ' +
              'This negatively impacts performance. ' +
              'Please upgrade to a modern Edge runtime.',
          );
          didWarnAboutMissingArrayBufferDetached = true;
        }
      }
      return view.slice();
    }
  }
  // These are likely unique views on the underlying buffer so we can transfer them safely.
  // We'll check again when writing if the underlying buffer became detached.
  return view;
}

export function byteLengthOfChunk(chunk: Chunk | PrecomputedChunk): number {
  // A string chunk only contains ASCII characters, one byte each.
  return typeof chunk === 'string' ? chunk.length : chunk.byteLength;
}

export function byteLengthOfBinaryChunk(chunk: BinaryChunk): number {
  return chunk.byteLength;
}

export function closeWithError(destination: Destination, error: mixed): void {
  // $FlowFixMe[method-unbinding]
  if (typeof destination.error === 'function') {
    // $FlowFixMe[incompatible-type]: This is an Error object or the destination accepts other types.
    destination.error(error);
  } else {
    // Earlier implementations doesn't support this method. In that environment you're
    // supposed to throw from a promise returned but we don't return a promise in our
    // approach. We could fork this implementation but this is environment is an edge
    // case to begin with. It's even less common to run this in an older environment.
    // Even then, this is not where errors are supposed to happen and they get reported
    // to a global callback in addition to this anyway. So it's fine just to close this.
    destination.close();
  }
}

export {createFastHashJS as createFastHash} from 'react-server/src/createFastHashJS';

export function readAsDataURL(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then(arrayBuffer => {
    const encoded =
      typeof Buffer === 'function' && typeof Buffer.from === 'function'
        ? Buffer.from(arrayBuffer).toString('base64')
        : btoa(String.fromCharCode.apply(String, new Uint8Array(arrayBuffer)));
    const mimeType = blob.type || 'application/octet-stream';
    return 'data:' + mimeType + ';base64,' + encoded;
  });
}
