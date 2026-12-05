/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Chunk, BinaryChunk, Destination} from './ReactServerStreamConfig';

import type {TemporaryReferenceSet} from './ReactFlightServerTemporaryReferences';

import {
  enableTaint,
  enableProfilerTimer,
  enableComponentPerformanceTrack,
  enableFlightWeakThenables,
  enableFlightTee,
  enableFlightObjectReferences,
  enableFlightLedgers,
} from 'shared/ReactFeatureFlags';

import {
  scheduleWork,
  scheduleMicrotask,
  flushBuffered,
  beginWriting,
  writeChunk,
  writeChunkAndReturn,
  stringToChunk,
  typedArrayToBinaryChunk,
  byteLengthOfChunk,
  byteLengthOfBinaryChunk,
  completeWriting,
  close,
  closeWithError,
} from './ReactServerStreamConfig';

export type {Destination, Chunk} from './ReactServerStreamConfig';

import type {
  ClientManifest,
  ClientReferenceMetadata,
  ClientReference,
  ClientReferenceKey,
  ServerReference,
  ServerReferenceId,
  Hints,
  HintCode,
  HintModel,
  FormatContext,
} from './ReactFlightServerConfig';
import type {ThenableState} from './ReactFlightThenable';
import type {
  Wakeable,
  Thenable,
  PendingThenable,
  FulfilledThenable,
  RejectedThenable,
  ReactDebugInfo,
  ReactDebugInfoEntry,
  ReactComponentInfo,
  ReactIOInfo,
  ReactAsyncInfo,
  ReactStackTrace,
  ReactCallSite,
  ReactFunctionLocation,
  ReactErrorInfo,
  ReactErrorInfoDev,
  ReactKey,
} from 'shared/ReactTypes';
import type {FlightTee, FlightTeeDispatcher} from 'shared/ReactFlightTee';
import {FLIGHT_TEE_VERSION} from 'shared/ReactFlightTee';
import type {ReactElement} from 'shared/ReactElementType';
import type {LazyComponent} from 'react/src/ReactLazy';
import type {
  AsyncSequence,
  IONode,
  PromiseNode,
  UnresolvedPromiseNode,
} from './ReactFlightAsyncSequence';

import {
  resolveClientReferenceMetadata,
  getServerReferenceId,
  getServerReferenceBoundArguments,
  getServerReferenceLocation,
  getClientReferenceKey,
  isClientReference,
  isServerReference,
  supportsRequestStorage,
  requestStorage,
  captureRequestContext,
  createHints,
  createRootFormatContext,
  getChildFormatContext,
  initAsyncDebugInfo,
  markAsyncSequenceRootTask,
  getCurrentAsyncSequence,
  getAsyncSequenceFromPromise,
  parseStackTrace,
  parseStackTracePrivate,
  supportsComponentStorage,
  componentStorage,
  unbadgeConsole,
} from './ReactFlightServerConfig';

import {
  resolveTemporaryReference,
  isOpaqueTemporaryReference,
} from './ReactFlightServerTemporaryReferences';

import {
  HooksDispatcher,
  switchHooksRequest,
  prepareToUseHooksForComponent,
  finishUsingHooksForComponent,
  getThenableStateAfterSuspending,
  getTrackedThenablesAfterRendering,
} from './ReactFlightHooks';
import {DefaultAsyncDispatcher} from './flight/ReactFlightAsyncDispatcher';

import {resolveOwner, setCurrentOwner} from './flight/ReactFlightCurrentOwner';

import {getOwnerStackByComponentInfoInDev} from 'shared/ReactComponentInfoStack';
import {resetOwnerStackLimit} from 'shared/ReactOwnerStackReset';

import noop from 'shared/noop';

import {
  callComponentInDEV,
  callLazyInitInDEV,
  callIteratorInDEV,
} from './ReactFlightCallUserSpace';

import {
  getIteratorFn,
  REACT_ELEMENT_TYPE,
  REACT_LEGACY_ELEMENT_TYPE,
  REACT_FORWARD_REF_TYPE,
  REACT_FRAGMENT_TYPE,
  REACT_LAZY_TYPE,
  REACT_MEMO_TYPE,
  ASYNC_ITERATOR,
  REACT_OPTIMISTIC_KEY,
  REACT_LEDGER_TOTAL_TYPE,
  REACT_LEDGER_DATA_TYPE,
} from 'shared/ReactSymbols';

import type {
  Ledger,
  LedgerCell,
  LedgerTotal,
  LedgerDataObject,
  LedgerTotalRecord,
  LedgerEntryWireForm,
  LedgerDelta,
  LedgerDeltaRow,
  DecodedLedgerTotal,
} from 'react-server/src/ReactFlightLedgers';
import type {UnitCacheHooks} from 'react-reconciler/src/ReactInternalTypes';
import {
  BIT_LEDGER,
  MASK_LEDGER,
  MIN_LEDGER,
  MAX_LEDGER,
  createLedgerCell,
  readLedgerTotal,
} from 'react-server/src/ReactFlightLedgers';

import {
  describeObjectForErrorMessage,
  isGetter,
  isSimpleObject,
  jsxPropsParents,
  jsxChildrenParents,
  objectName,
} from 'shared/ReactSerializationErrors';

import ReactSharedInternals from './ReactSharedInternalsServer';
import isArray from 'shared/isArray';
import {escapePathSegment} from 'shared/ReactFlightReferencePath';
import getPrototypeOf from 'shared/getPrototypeOf';
import hasOwnProperty from 'shared/hasOwnProperty';
import binaryToComparableString from 'shared/binaryToComparableString';

import {SuspenseException, getSuspendedThenable} from './ReactFlightThenable';

import {
  IO_NODE,
  PROMISE_NODE,
  AWAIT_NODE,
  UNRESOLVED_AWAIT_NODE,
  UNRESOLVED_PROMISE_NODE,
} from './ReactFlightAsyncSequence';

// DEV-only set containing internal objects that should not be limited and turned into getters.
const doNotLimit: WeakSet<Reference> = __DEV__ ? new WeakSet() : (null as any);

function defaultFilterStackFrame(
  filename: string,
  functionName: string,
): boolean {
  return (
    filename !== '' &&
    !filename.startsWith('node:') &&
    !filename.includes('node_modules')
  );
}

function devirtualizeURL(url: string): string {
  if (url.startsWith('about://React/')) {
    // This callsite is a virtual fake callsite that came from another Flight client.
    // We need to reverse it back into the original location by stripping its prefix
    // and suffix. We don't need the environment name because it's available on the
    // parent object that will contain the stack.
    const envIdx = url.indexOf('/', 'about://React/'.length);
    const suffixIdx = url.lastIndexOf('?');
    if (envIdx > -1 && suffixIdx > -1) {
      return decodeURI(url.slice(envIdx + 1, suffixIdx));
    }
  }
  return url;
}

function isPromiseCreationInternal(url: string, functionName: string): boolean {
  // Various internals of the JS VM can create Promises but the call frame of the
  // internals are not very interesting for our purposes so we need to skip those.
  if (url === 'node:internal/async_hooks') {
    // Ignore the stack frames from the async hooks themselves.
    return true;
  }
  if (url !== '') {
    return false;
  }
  // V8 used to name the frames of static methods on the Promise constructor
  // "Function.x" but newer versions name them "Promise.x". We match both.
  switch (functionName) {
    case 'new Promise':
    case 'Function.withResolvers':
    case 'Promise.withResolvers':
    case 'Function.reject':
    case 'Promise.reject':
    case 'Function.resolve':
    case 'Promise.resolve':
    case 'Function.all':
    case 'Promise.all':
    case 'Function.allSettled':
    case 'Promise.allSettled':
    case 'Function.race':
    case 'Promise.race':
    case 'Function.try':
    case 'Promise.try':
      return true;
    default:
      return false;
  }
}

function stripLeadingPromiseCreationFrames(
  stack: ReactStackTrace,
): ReactStackTrace {
  for (let i = 0; i < stack.length; i++) {
    const callsite = stack[i];
    const functionName = callsite[0];
    const url = callsite[1];
    if (!isPromiseCreationInternal(url, functionName)) {
      if (i > 0) {
        return stack.slice(i);
      } else {
        return stack;
      }
    }
  }
  return [];
}

function findCalledFunctionNameFromStackTrace(
  request: Request,
  stack: ReactStackTrace,
): string {
  // Gets the name of the first function called from first party code.
  let bestMatch = '';
  const filterStackFrame = request.filterStackFrame;
  for (let i = 0; i < stack.length; i++) {
    const callsite = stack[i];
    const functionName = callsite[0];
    const url = devirtualizeURL(callsite[1]);
    const lineNumber = callsite[2];
    const columnNumber = callsite[3];
    if (
      filterStackFrame(url, functionName, lineNumber, columnNumber) &&
      // Don't consider anonymous code first party even if the filter wants to include them in the stack.
      url !== ''
    ) {
      if (bestMatch === '') {
        // If we had no good stack frames for internal calls, just use the last
        // first party function name.
        return functionName;
      }
      return bestMatch;
    } else {
      bestMatch = functionName;
    }
  }
  return '';
}

function filterStackTrace(
  request: Request,
  stack: ReactStackTrace,
): ReactStackTrace {
  // Since stacks can be quite large and we pass a lot of them, we filter them out eagerly
  // to save bandwidth even in DEV. We'll also replay these stacks on the client so by
  // stripping them early we avoid that overhead. Otherwise we'd normally just rely on
  // the DevTools or framework's ignore lists to filter them out.
  const filterStackFrame = request.filterStackFrame;
  const filteredStack: ReactStackTrace = [];
  for (let i = 0; i < stack.length; i++) {
    const callsite = stack[i];
    const functionName = callsite[0];
    const url = devirtualizeURL(callsite[1]);
    const lineNumber = callsite[2];
    const columnNumber = callsite[3];
    if (filterStackFrame(url, functionName, lineNumber, columnNumber)) {
      // Use a clone because the Flight protocol isn't yet resilient to deduping
      // objects in the debug info. TODO: Support deduping stacks.
      const clone: ReactCallSite = callsite.slice(0) as any;
      clone[1] = url;
      filteredStack.push(clone);
    }
  }
  return filteredStack;
}

function hasUnfilteredFrame(request: Request, stack: ReactStackTrace): boolean {
  const filterStackFrame = request.filterStackFrame;
  for (let i = 0; i < stack.length; i++) {
    const callsite = stack[i];
    const functionName = callsite[0];
    const url = devirtualizeURL(callsite[1]);
    const lineNumber = callsite[2];
    const columnNumber = callsite[3];
    // Ignore async stack frames because they're not "real". We'd expect to have at least
    // one non-async frame if we're actually executing inside a first party function.
    // Otherwise we might just be in the resume of a third party function that resumed
    // inside a first party stack.
    const isAsync = callsite[6];
    if (
      !isAsync &&
      filterStackFrame(url, functionName, lineNumber, columnNumber) &&
      // Ignore anonymous stack frames like internals. They are also not in first party
      // code even though it might be useful to include them in the final stack.
      url !== ''
    ) {
      return true;
    }
  }
  return false;
}

function isPromiseAwaitInternal(url: string, functionName: string): boolean {
  // Various internals of the JS VM can await internally on a Promise. If those are at
  // the top of the stack then we don't want to consider them as internal frames. The
  // true "await" conceptually is the thing that called the helper.
  // Ideally we'd also include common third party helpers for this.
  if (url === 'node:internal/async_hooks') {
    // Ignore the stack frames from the async hooks themselves.
    return true;
  }
  if (url !== '') {
    return false;
  }
  // V8 used to name the frames of static methods on the Promise constructor
  // "Function.x" but newer versions name them "Promise.x". We match both.
  switch (functionName) {
    case 'Promise.then':
    case 'Promise.catch':
    case 'Promise.finally':
    case 'Function.reject':
    case 'Promise.reject':
    case 'Function.resolve':
    case 'Promise.resolve':
    case 'Function.all':
    case 'Promise.all':
    case 'Function.allSettled':
    case 'Promise.allSettled':
    case 'Function.any':
    case 'Promise.any':
    case 'Function.race':
    case 'Promise.race':
    case 'Function.try':
    case 'Promise.try':
    case 'Function.withResolvers':
    case 'Promise.withResolvers':
      return true;
    default:
      return false;
  }
}

export function isAwaitInUserspace(
  request: Request,
  stack: ReactStackTrace,
): boolean {
  let firstFrame = 0;
  while (
    stack.length > firstFrame &&
    isPromiseAwaitInternal(stack[firstFrame][1], stack[firstFrame][0])
  ) {
    // Skip the internal frame that awaits itself.
    firstFrame++;
  }
  if (stack.length > firstFrame) {
    // Check if the very first stack frame that awaited this Promise was in user space.
    // TODO: This doesn't take into account wrapper functions such as our fake .then()
    // in FlightClient which will always be considered third party awaits if you call
    // .then directly.
    const filterStackFrame = request.filterStackFrame;
    const callsite = stack[firstFrame];
    const functionName = callsite[0];
    const url = devirtualizeURL(callsite[1]);
    const lineNumber = callsite[2];
    const columnNumber = callsite[3];
    return (
      filterStackFrame(url, functionName, lineNumber, columnNumber) &&
      url !== ''
    );
  }
  return false;
}

initAsyncDebugInfo();

// A tee reads each row as it's emitted, so a log that the tee's reader replays
// runs while the server queues the log's row, with that log's request. The
// replay isn't the request's own log, so it isn't recorded again. A log from
// another request, or one made while serializing the log, is recorded as
// usual.
let requestEmittingConsoleToTee: null | Request = null;

function patchConsole(consoleInst: typeof console, methodName: string) {
  const descriptor = Object.getOwnPropertyDescriptor(consoleInst, methodName);
  if (
    descriptor &&
    (descriptor.configurable || descriptor.writable) &&
    typeof descriptor.value === 'function'
  ) {
    const originalMethod = descriptor.value;
    const originalName = Object.getOwnPropertyDescriptor(
      // $FlowFixMe[incompatible-type]: We should be able to get descriptors from any function.
      originalMethod,
      'name',
    );
    const wrapperMethod = function (this: typeof console) {
      const request = resolveRequest();
      if (methodName === 'assert' && arguments[0]) {
        // assert doesn't emit anything unless first argument is falsy so we can skip it.
      } else if (
        enableFlightTee &&
        request !== null &&
        request === requestEmittingConsoleToTee
      ) {
        // The tee's reader is replaying the log that's being emitted.
      } else if (request !== null && hasPendingTask(request)) {
        // Extract the stack. Not all console logs print the full stack but they have at
        // least the line it was called from. We could optimize transfer by keeping just
        // one stack frame but keeping it simple for now and include all frames.
        const stack = filterStackTrace(
          request,
          parseStackTracePrivate(new Error('react-stack-top-frame'), 1) || [],
        );
        request.pendingDebugChunks++;
        const owner: null | ReactComponentInfo = resolveOwner();
        const args = Array.from(arguments);
        // Extract the env if this is a console log that was replayed from another env.
        let env = unbadgeConsole(methodName, args);
        if (env === null) {
          // Otherwise add the current environment.
          env = (0, request.environmentName)();
        }

        emitConsoleChunk(request, methodName, owner, env, stack, args);
      }
      // $FlowFixMe[incompatible-call]
      // $FlowFixMe[incompatible-type]
      return originalMethod.apply(this, arguments);
    };
    if (originalName) {
      Object.defineProperty(
        wrapperMethod,
        // $FlowFixMe[cannot-write] yes it is
        'name',
        originalName,
      );
    }
    Object.defineProperty(consoleInst, methodName, {
      value: wrapperMethod,
    });
  }
}

// $FlowFixMe[invalid-compare]
if (__DEV__ && typeof console === 'object' && console !== null) {
  // Instrument console to capture logs for replaying on the client.
  patchConsole(console, 'assert');
  patchConsole(console, 'debug');
  patchConsole(console, 'dir');
  patchConsole(console, 'dirxml');
  patchConsole(console, 'error');
  patchConsole(console, 'group');
  patchConsole(console, 'groupCollapsed');
  patchConsole(console, 'groupEnd');
  patchConsole(console, 'info');
  patchConsole(console, 'log');
  patchConsole(console, 'table');
  patchConsole(console, 'trace');
  patchConsole(console, 'warn');
}

function getCurrentStackInDEV(): string {
  if (__DEV__) {
    const owner: null | ReactComponentInfo = resolveOwner();
    if (owner === null) {
      return '';
    }
    return getOwnerStackByComponentInfoInDev(owner);
  }
  return '';
}

const ObjectPrototype = Object.prototype;

const stringify = JSON.stringify;

type ReactJSONValue =
  | string
  | boolean
  | number
  | null
  | $ReadOnlyArray<ReactClientValue>
  | ReactClientObject;

// Serializable values
export type ReactClientValue =
  // Server Elements and Lazy Components are unwrapped on the Server
  | React$Element<component(...props: any)>
  | LazyComponent<ReactClientValue, any>
  // References are passed by their value
  | ClientReference<any>
  | ServerReference<any>
  // The rest are passed as is. Sub-types can be passed in but lose their
  // subtype, so the receiver can only accept once of these.
  | React$Element<string>
  | React$Element<ClientReference<any> & any>
  | ReactComponentInfo
  | ReactErrorInfo
  | string
  | boolean
  | number
  | symbol
  | null
  | void
  | bigint
  | ReadableStream
  | $AsyncIterable<ReactClientValue, ReactClientValue, void>
  | $AsyncIterator<ReactClientValue, ReactClientValue, void>
  | Iterable<ReactClientValue>
  | Iterator<ReactClientValue>
  | Array<ReactClientValue>
  | Map<ReactClientValue, ReactClientValue>
  | Set<ReactClientValue>
  | FormData
  | $ArrayBufferView
  | ArrayBuffer
  | Date
  | ReactClientObject
  | Promise<ReactClientValue>; // Thenable<ReactClientValue>

type ReactClientObject = {+[key: string]: ReactClientValue};

// task status
const PENDING = 0;
const COMPLETED = 1;
const ABORTED = 3;
const ERRORED = 4;
const RENDERING = 5;

type Task = {
  id: number,
  status: 0 | 1 | 3 | 4 | 5,
  model: ReactClientValue,
  ping: () => void,
  keyPath: ReactKey, // parent server component keys
  implicitSlot: boolean, // true if the root server component of this sequence had a null key
  formatContext: FormatContext, // an approximate parent context from host components
  thenableState: ThenableState | null,
  unit: null | Unit,
  timed: boolean, // Profiling-only. Whether we need to track the completion time of this task.
  time: number, // Profiling-only. The last time stamp emitted for this task.
  environmentName: string, // DEV-only. Used to track if the environment for this task changed.
  debugOwner: null | ReactComponentInfo, // DEV-only
  debugStack: null | Error, // DEV-only
  debugTask: null | ConsoleTask, // DEV-only
};

// Units track reusable work, such as Flight tasks and cache entries.
// We associate ledger writes with these units so reusing a result also reuses
// the writes made while producing it.
//
// Units form a graph through their creators and reuse references. The client
// uses this graph to determine which writes belong to each captured ledger.
// Capturing an existing result creates a unit for its new position, even
// though the underlying work is reused.
type Unit = {
  request: Request,
  // Shares the task's row ID when the unit belongs to a Flight task.
  id: number,
  creator: null | Unit,
  // Ledger totals captured at this unit. These shadow enclosing captures
  // of the same ledger.
  totals: null | Array<number>,
  declared: boolean,
  dirtyDeltas: null | Map<Ledger<empty>, LedgerCell>,
  dirtyReferences: null | number | Set<number>,
};

// A source total, the unit carrying its entries into this response, and what
// has been emitted so far: a scalar cell, or a position in the source's Set
// entries.
type ForwardedTotal = {
  source: LedgerTotalRecord,
  carrier: Unit,
  emitted: LedgerCell,
  emittedEntries: number,
};

type RequestLedgers = {
  dirtyUnits: Array<Unit>,
  // Maps ledger types and total handles to their declaration row IDs.
  declarations: null | Map<Ledger<empty> | LedgerTotal, number>,
  // Totals that may still receive entries from their source responses.
  forwardedTotals: null | Array<ForwardedTotal>,
};

interface Reference {}

// An object's reference may include a path within a row. We also keep the
// containing row's ID so that reusing the object can reuse its ledger entries.
type WrittenObjectEntry = {
  id: number,
  reference: string,
};

type ReactClientReference = Reference & ReactClientValue;

type DeferredDebugStore = {
  retained: Map<number, ReactClientReference | string>,
  existing: Map<ReactClientReference | string, number>,
};

const __PROTO__ = '__proto__';

const OPENING = 10;
const OPEN = 11;
const ABORTING = 12;
const CLOSING = 13;
const CLOSED = 14;

const RENDER = 20;
const PRERENDER = 21;

// Marker pushed before a [headerChunk, contentChunk] pair in
// completedRegularChunks / completedDebugChunks to signal that the next two
// entries must be written atomically — see emitTextChunk and
// emitTypedArrayChunk for why, and flushCompletedChunks for how it's read.
const NEXT_TWO_CHUNKS_ARE_ATOMIC: symbol = Symbol();

export type Request = {
  status: 10 | 11 | 12 | 13 | 14,
  type: 20 | 21,
  flushScheduled: boolean,
  fatalError: mixed,
  destination: null | Destination,
  bundlerConfig: ClientManifest,
  cache: Map<Function, mixed>,
  cacheController: AbortController,
  nextChunkId: number,
  pendingChunks: number,
  hints: Hints,
  abortableTasks: Set<Task>,
  pingedTasks: Array<Task>,
  completedImportChunks: Array<Chunk>,
  completedHintChunks: Array<Chunk>,
  completedLedgerChunks: Array<Chunk>,
  // Text and TypedArray rows are pushed as a NEXT_TWO_CHUNKS_ARE_ATOMIC
  // sentinel followed by their [headerChunk, contentChunk] pair, so that
  // flushCompletedChunks can write the pair atomically and never strand the
  // content chunk on a backpressure break.
  completedRegularChunks: Array<
    Chunk | BinaryChunk | typeof NEXT_TWO_CHUNKS_ARE_ATOMIC,
  >,
  completedErrorChunks: Array<Chunk>,
  // The number of NEXT_TWO_CHUNKS_ARE_ATOMIC sentinels in
  // completedRegularChunks, so the tee can count the queued chunks without
  // scanning the queue on every flush.
  completedRegularChunkPairs: number,
  writtenSymbols: Map<symbol, number>,
  writtenClientReferences: Map<ClientReferenceKey, number>,
  writtenServerReferences: Map<ServerReference<any>, number>,
  writtenObjects: WeakMap<Reference, WrittenObjectEntry>,
  // The stream items that were written as rows of their own.
  streamItemRows: null | Set<number>,
  // The error that the last failed stream item was reported with.
  reportedItemError: null | {error: mixed, digest: string},
  writtenImportStrings: Map<string, string>,
  // The combined length of the keys in writtenImportStrings.
  writtenImportStringsSize: number,
  temporaryReferences: void | TemporaryReferenceSet,
  identifierPrefix: string,
  identifierCount: number,
  taintCleanupQueue: Array<string | bigint>,
  ledgers: null | RequestLedgers,
  rootUnit: null | Unit,
  onError: (error: mixed) => ?string,
  onAllReady: () => void,
  onFatalError: mixed => void,
  // Runs a callback in the async context the request was started in, with the
  // request's own store set. Null until startWork, and where request storage
  // isn't supported.
  requestContext: null | RequestContext,
  // A Flight Client in the same process that also receives every row as it's
  // emitted. Null when there's no tee, or once it's closed.
  tee: null | FlightTee,
  // The tee's methods, read once when it connects.
  teeDispatcher: null | FlightTeeDispatcher,
  // Profiling-only
  timeOrigin: number,
  abortTime: number,
  // DEV-only
  pendingDebugChunks: number,
  // See completedRegularChunks for why some entries are preceded by the
  // NEXT_TWO_CHUNKS_ARE_ATOMIC sentinel.
  completedDebugChunks: Array<
    Chunk | BinaryChunk | typeof NEXT_TWO_CHUNKS_ARE_ATOMIC,
  >,
  // See completedRegularChunkPairs.
  completedDebugChunkPairs: number,
  debugDestination: null | Destination,
  environmentName: () => string,
  filterStackFrame: (
    url: string,
    functionName: string,
    lineNumber: number,
    columnNumber: number,
  ) => boolean,
  didWarnForKey: null | WeakSet<ReactComponentInfo>,
  writtenDebugObjects: WeakMap<Reference, string>,
  deferredDebugObjects: null | DeferredDebugStore,
};

const {
  TaintRegistryObjects,
  TaintRegistryValues,
  TaintRegistryByteLengths,
  TaintRegistryPendingRequests,
} = ReactSharedInternals;

function throwTaintViolation(message: string) {
  // eslint-disable-next-line react-internal/prod-error-codes
  throw new Error(message);
}

function throwIfTaintedObject(value: Object) {
  const tainted = TaintRegistryObjects.get(value);
  if (tainted !== undefined) {
    throwTaintViolation(tainted);
  }
}

function throwIfTaintedValue(value: string | bigint) {
  const tainted = TaintRegistryValues.get(value);
  if (tainted !== undefined) {
    throwTaintViolation(tainted.message);
  }
}

function cleanupTaintQueue(request: Request): void {
  const cleanupQueue = request.taintCleanupQueue;
  TaintRegistryPendingRequests.delete(cleanupQueue);
  for (let i = 0; i < cleanupQueue.length; i++) {
    const entryValue = cleanupQueue[i];
    const entry = TaintRegistryValues.get(entryValue);
    if (entry !== undefined) {
      if (entry.count === 1) {
        TaintRegistryValues.delete(entryValue);
      } else {
        entry.count--;
      }
    }
  }
  cleanupQueue.length = 0;
}

export type RequestContext = <R>(
  callback: (request: Request) => R,
  request: Request,
) => R;

function defaultErrorHandler(error: mixed) {
  console['error'](error);
  // Don't transform to our wrapper
}

function RequestInstance(
  this: $FlowFixMe,
  type: 20 | 21,
  model: ReactClientValue,
  bundlerConfig: ClientManifest,
  onError: void | ((error: mixed) => ?string),
  onAllReady: () => void,
  onFatalError: (error: mixed) => void,
  identifierPrefix?: string,
  temporaryReferences: void | TemporaryReferenceSet,
  debugStartTime: void | number, // Profiling-only
  environmentName: void | string | (() => string), // DEV-only
  filterStackFrame: void | ((url: string, functionName: string) => boolean), // DEV-only
  keepDebugAlive: boolean, // DEV-only
) {
  if (
    ReactSharedInternals.A !== null &&
    ReactSharedInternals.A !== DefaultAsyncDispatcher
  ) {
    throw new Error(
      'Currently React only supports one RSC renderer at a time.',
    );
  }
  ReactSharedInternals.A = DefaultAsyncDispatcher;
  if (enableFlightLedgers) {
    // $FlowFixMe[constant-condition]
    if (supportsRequestStorage) {
      DefaultAsyncDispatcher.units = DefaultUnitCacheHooks;
    }
  }
  if (__DEV__) {
    // Unlike Fizz or Fiber, we don't reset this and just keep it on permanently.
    // This lets it act more like the AsyncDispatcher so that we can get the
    // stack asynchronously too.
    ReactSharedInternals.getCurrentStack = getCurrentStackInDEV;
  }

  const abortSet: Set<Task> = new Set();
  const pingedTasks: Array<Task> = [];
  const cleanupQueue: Array<string | bigint> = [];
  if (enableTaint) {
    TaintRegistryPendingRequests.add(cleanupQueue);
  }
  const hints = createHints();
  this.type = type;
  this.status = OPENING;
  this.flushScheduled = false;
  this.fatalError = null;
  this.destination = null;
  this.bundlerConfig = bundlerConfig;
  this.cache = new Map();
  this.cacheController = new AbortController();
  this.nextChunkId = 0;
  this.pendingChunks = 0;
  this.hints = hints;
  this.abortableTasks = abortSet;
  this.pingedTasks = pingedTasks;
  this.completedImportChunks = [] as Array<Chunk>;
  this.completedHintChunks = [] as Array<Chunk>;
  if (enableFlightLedgers) {
    this.completedLedgerChunks = [] as Array<Chunk>;
  }
  this.completedRegularChunks = [] as Array<
    Chunk | BinaryChunk | typeof NEXT_TWO_CHUNKS_ARE_ATOMIC,
  >;
  this.completedErrorChunks = [] as Array<Chunk>;
  this.completedRegularChunkPairs = 0;
  this.writtenSymbols = new Map();
  this.writtenClientReferences = new Map();
  this.writtenServerReferences = new Map();
  this.writtenObjects = new WeakMap();
  this.streamItemRows = null;
  this.reportedItemError = null;
  this.writtenImportStrings = new Map();
  this.writtenImportStringsSize = 0;
  this.temporaryReferences = temporaryReferences;
  this.identifierPrefix = identifierPrefix || '';
  this.identifierCount = 1;
  this.taintCleanupQueue = cleanupQueue;
  this.ledgers = null;
  this.rootUnit = null;
  this.onError = onError === undefined ? defaultErrorHandler : onError;
  this.onAllReady = onAllReady;
  this.onFatalError = onFatalError;
  this.requestContext = null;
  this.tee = null;
  this.teeDispatcher = null;

  if (__DEV__) {
    this.pendingDebugChunks = 0;
    this.completedDebugChunks = [] as Array<
      Chunk | BinaryChunk | typeof NEXT_TWO_CHUNKS_ARE_ATOMIC,
    >;
    this.completedDebugChunkPairs = 0;
    this.debugDestination = null;
    this.environmentName =
      environmentName === undefined
        ? () => 'Server'
        : typeof environmentName !== 'function'
          ? () => environmentName
          : environmentName;
    this.filterStackFrame =
      filterStackFrame === undefined
        ? defaultFilterStackFrame
        : filterStackFrame;
    this.didWarnForKey = null;
    this.writtenDebugObjects = new WeakMap();
    this.deferredDebugObjects = keepDebugAlive
      ? {
          retained: new Map(),
          existing: new Map(),
        }
      : null;
  }

  let timeOrigin: number;
  if (enableProfilerTimer) {
    // We start by serializing the time origin. Any future timestamps will be
    // emitted relatively to this origin. Instead of using performance.timeOrigin
    // as this origin, we use the timestamp at the start of the request.
    // This avoids leaking unnecessary information like how long the server has
    // been running and allows for more compact representation of each timestamp.
    // The time origin is stored as an offset in the time space of this environment.
    if (typeof debugStartTime === 'number') {
      // We expect `startTime` to be an absolute timestamp, so relativize it to match the other case.
      timeOrigin = this.timeOrigin =
        debugStartTime -
        // $FlowFixMe[prop-missing]
        performance.timeOrigin;
    } else {
      timeOrigin = this.timeOrigin = performance.now();
    }
    emitTimeOriginChunk(
      this,
      timeOrigin +
        // $FlowFixMe[prop-missing]
        performance.timeOrigin,
    );
    this.abortTime = -0.0;
  } else {
    timeOrigin = 0;
  }

  const rootTask = createTask(
    this,
    model,
    null,
    false,
    createRootFormatContext(),
    abortSet,
    timeOrigin,
    null,
    null,
    null,
  );
  pingedTasks.push(rootTask);
}

// Connects a tee created by a Flight Client in the same process. It has to be
// called right after the request is created, before any work starts.
export function attachTee(request: Request, tee: FlightTee): void {
  if (!enableFlightTee) {
    return;
  }
  if (tee._version !== FLIGHT_TEE_VERSION) {
    throw new Error(
      'The tee was created by a different version of React than the one ' +
        'rendering. The Flight Client and Server must be the same version.',
    );
  }
  const teeDispatcher = tee._dispatcher;
  if (!teeDispatcher.c(tee)) {
    throw new Error(
      'The tee is already being written to by another render. A tee can ' +
        'only be passed to one render.',
    );
  }
  request.tee = tee;
  request.teeDispatcher = teeDispatcher;
  if (__DEV__ && enableProfilerTimer) {
    // The time origin row was emitted when the request was created.
    teeDispatcher.w(
      tee,
      serializeTimeOriginRow(
        request.timeOrigin +
          // $FlowFixMe[prop-missing]
          performance.timeOrigin,
      ),
    );
  }
}

function teeWireRow(request: Request, row: string): void {
  if (!enableFlightTee) {
    return;
  }
  const tee = request.tee;
  const teeDispatcher = request.teeDispatcher;
  if (tee !== null && teeDispatcher !== null) {
    teeDispatcher.w(tee, row);
  }
}

// The tee gets every row when it's emitted, so it closes once nothing is left
// to emit, even if the rows haven't been written yet. A prerender's rows wait
// until its prelude is read, or a destination can stop flowing.
function closeTeeIfComplete(request: Request): void {
  if (!enableFlightTee) {
    return;
  }
  const tee = request.tee;
  const teeDispatcher = request.teeDispatcher;
  if (tee === null || teeDispatcher === null) {
    return;
  }
  // Every chunk that counts as pending and is still queued. The pair
  // sentinels don't count.
  const queued =
    request.completedImportChunks.length +
    request.completedRegularChunks.length -
    request.completedRegularChunkPairs +
    request.completedErrorChunks.length;
  if (request.pendingChunks !== queued) {
    return;
  }
  if (__DEV__) {
    // What the server holds back for a debug channel also counts as pending,
    // but the tee has no debug channel to ask for it through, so it doesn't
    // wait for it.
    const deferredDebugObjects = request.deferredDebugObjects;
    const queuedDebug =
      request.completedDebugChunks.length -
      request.completedDebugChunkPairs +
      (deferredDebugObjects !== null ? deferredDebugObjects.retained.size : 0);
    if (request.pendingDebugChunks !== queuedDebug) {
      return;
    }
  }
  request.tee = null;
  request.teeDispatcher = null;
  teeDispatcher.C(tee);
}

export function createRequest(
  model: ReactClientValue,
  bundlerConfig: ClientManifest,
  onError: void | ((error: mixed) => ?string),
  identifierPrefix: void | string,
  temporaryReferences: void | TemporaryReferenceSet,
  debugStartTime: void | number, // Profiling-only
  environmentName: void | string | (() => string), // DEV-only
  filterStackFrame: void | ((url: string, functionName: string) => boolean), // DEV-only
  keepDebugAlive: boolean, // DEV-only
): Request {
  if (__DEV__) {
    resetOwnerStackLimit();
  }

  // $FlowFixMe[invalid-constructor]: the shapes are exact here but Flow doesn't like constructors
  return new RequestInstance(
    RENDER,
    model,
    bundlerConfig,
    onError,
    noop,
    noop,
    identifierPrefix,
    temporaryReferences,
    debugStartTime,
    environmentName,
    filterStackFrame,
    keepDebugAlive,
  );
}

export function createPrerenderRequest(
  model: ReactClientValue,
  bundlerConfig: ClientManifest,
  onAllReady: () => void,
  onFatalError: () => void,
  onError: void | ((error: mixed) => ?string),
  identifierPrefix: void | string,
  temporaryReferences: void | TemporaryReferenceSet,
  debugStartTime: void | number, // Profiling-only
  environmentName: void | string | (() => string), // DEV-only
  filterStackFrame: void | ((url: string, functionName: string) => boolean), // DEV-only
  keepDebugAlive: boolean, // DEV-only
): Request {
  if (__DEV__) {
    resetOwnerStackLimit();
  }

  // $FlowFixMe[invalid-constructor]: the shapes are exact here but Flow doesn't like constructors
  return new RequestInstance(
    PRERENDER,
    model,
    bundlerConfig,
    onError,
    onAllReady,
    onFatalError,
    identifierPrefix,
    temporaryReferences,
    debugStartTime,
    environmentName,
    filterStackFrame,
    keepDebugAlive,
  );
}

let currentRequest: null | Request = null;

// Work outside a task, like a weak thenable settling, a hint, a log or a Ledger
// write, can add to a render only while the render still has a task pending.
// Once the last task completes, the render's rows are fixed, however long the
// destination takes to write them. So the rows don't depend on how fast the
// destination drains, and a tee, which closes once every row is emitted, gets
// the same rows as the bytes.
function hasPendingTask(request: Request): boolean {
  return request.abortableTasks.size > 0;
}

export function resolveRequest(): null | Request {
  if (currentRequest) return currentRequest;
  // $FlowFixMe[constant-condition]
  if (supportsRequestStorage) {
    if (enableFlightLedgers) {
      const store = unitStorage.getStore();
      if (store !== undefined) {
        return store.request;
      }
    } else {
      const store = requestStorage.getStore();
      if (store) return store;
    }
  }
  return null;
}

function runWithRequest<A, R>(
  request: Request,
  callback: (Request, A) => R,
  argument: A,
): R {
  const previousDispatcher = ReactSharedInternals.H;
  const previousRequest = currentRequest;
  const previousHooksRequest = switchHooksRequest(request);
  ReactSharedInternals.H = HooksDispatcher;
  currentRequest = request;
  try {
    return callback(request, argument);
  } finally {
    ReactSharedInternals.H = previousDispatcher;
    currentRequest = previousRequest;
    switchHooksRequest(previousHooksRequest);
  }
}

// With Ledgers enabled, the async context carries a unit so writes after an
// await can be attributed to the work that started them.
// TODO: Update the host config's storage type when removing the feature flag.
const unitStorage: AsyncLocalStorage<Unit | void> = requestStorage as any;
const captureUnitContext: (unit: Unit) => RequestContext =
  captureRequestContext as any;

// Avoid reading async storage during synchronous work.
let currentUnit: null | Unit = null;

function resolveRunningUnit(): null | Unit {
  if (currentUnit !== null) {
    return currentUnit;
  }
  // $FlowFixMe[constant-condition]
  if (supportsRequestStorage) {
    const store = unitStorage.getStore();
    if (store !== undefined) {
      return store;
    }
  }
  return null;
}

function currentUnitForRequest(request: Request): null | Unit {
  const unit = resolveRunningUnit();
  if (unit !== null && unit.request === request) {
    return unit;
  }
  // A nested request must not inherit the outer request's unit.
  return request.rootUnit;
}

function ensureRequestLedgers(request: Request): RequestLedgers {
  const ledgers = request.ledgers;
  if (ledgers !== null) {
    return ledgers;
  }
  return (request.ledgers = createRequestLedgers());
}

// Returns whether the entry changed the accumulated value.
function accumulateLedgerEntry(cell: LedgerCell, entry: mixed): boolean {
  switch (cell.kind) {
    case BIT_LEDGER: {
      if (cell.state) {
        return false;
      }
      cell.state = true;
      return true;
    }
    case MASK_LEDGER: {
      if (typeof entry !== 'number') {
        return false;
      }
      const state = cell.state;
      const next = (state | entry) >>> 0;
      if (next === state) {
        return false;
      }
      cell.state = next;
      return true;
    }
    case MIN_LEDGER: {
      if (typeof entry !== 'number') {
        return false;
      }
      const state = cell.state;
      if (state !== null && state <= entry) {
        return false;
      }
      cell.state = entry;
      return true;
    }
    case MAX_LEDGER: {
      if (typeof entry !== 'number') {
        return false;
      }
      const state = cell.state;
      if (state !== null && state >= entry) {
        return false;
      }
      cell.state = entry;
      return true;
    }
    default: {
      const state = cell.state;
      if (state.has(entry)) {
        return false;
      }
      state.add(entry);
      return true;
    }
  }
}

function createUnit(request: Request, creator: null | Unit, id: number): Unit {
  return {
    request,
    id,
    creator,
    totals: null,
    declared: false,
    dirtyDeltas: null,
    dirtyReferences: null,
  };
}

// The reused row may receive more ledger writes later. Record the reference
// now so captures can include those writes without rerunning the work.
function recordUnitReference(unit: null | Unit, row: number): void {
  if (unit === null) {
    return;
  }
  if (row === unit.id) {
    return;
  }
  const ledgers = ensureRequestLedgers(unit.request);
  // Avoid allocating a Set when only one row is reused within a work batch.
  const pending = unit.dirtyReferences;
  if (pending === null) {
    if (unit.dirtyDeltas === null) {
      ledgers.dirtyUnits.push(unit);
    }
    unit.dirtyReferences = row;
  } else if (typeof pending === 'number') {
    if (pending === row) {
      return;
    }
    const references: Set<number> = new Set();
    references.add(pending);
    references.add(row);
    unit.dirtyReferences = references;
  } else {
    if (pending.has(row)) {
      return;
    }
    pending.add(row);
  }
}

function writeLedgerEntry(unit: Unit, type: Ledger<empty>, entry: mixed): void {
  // Record writes even if no capture exists yet, or if the request is aborting.
  // Captures and reused values may still be serialized; the client determines
  // which writes contribute from the records that reach it.
  const ledgers = ensureRequestLedgers(unit.request);
  let dirty = unit.dirtyDeltas;
  let cell = dirty === null ? undefined : dirty.get(type);
  if (cell === undefined) {
    cell = createLedgerCell(type);
    if (!accumulateLedgerEntry(cell, entry)) {
      // A no-op first entry leaves nothing pending.
      return;
    }
    if (dirty === null) {
      // A unit is in dirtyUnits exactly when it has pending deltas or references.
      if (unit.dirtyReferences === null) {
        ledgers.dirtyUnits.push(unit);
      }
      unit.dirtyDeltas = dirty = new Map();
    }
    dirty.set(type, cell);
    return;
  }
  accumulateLedgerEntry(cell, entry);
}

// A write is emitted when the render phase that follows it completes. Any data
// that depends on the write is serialized by a task that completes after it, so
// the write always precedes that data. A late write from work whose output never
// reaches the response may be dropped if no render phase follows it.
export function addToLedger(type: Ledger<empty>, entry: mixed): void {
  const unit = resolveRunningUnit();
  if (unit === null || !hasPendingTask(unit.request)) {
    // Ledger writes outside a Flight render, or after its last task, are
    // ignored.
    return;
  }
  if (enableTaint && (typeof entry === 'string' || typeof entry === 'bigint')) {
    // Throw to the writer, the way a tainted prop errors the component that
    // renders it. Completion checks again before the entry is emitted.
    throwIfTaintedValue(entry);
  }
  writeLedgerEntry(unit, type, entry);
}

function createRequestLedgers(): RequestLedgers {
  return {
    dirtyUnits: [],
    declarations: null,
    forwardedTotals: null,
  };
}

// Give the captured input its own unit so its writes can be distinguished
// from the surrounding render. The wrapper itself is omitted from the output.
function outlineLedgerData(
  request: Request,
  task: Task,
  data: LedgerDataObject<ReactClientValue>,
): ReactJSONValue {
  const ledgers = ensureRequestLedgers(request);
  const totals = [];
  for (let i = 0; i < data.totals.length; i++) {
    totals.push(ensureLedgerTotalDeclared(request, ledgers, data.totals[i]));
  }
  const input = data.input;
  if (
    input !== null &&
    typeof input === 'object' &&
    // Reuse is only safe when the surrounding component keys don't affect
    // how the input is serialized.
    task.keyPath === null &&
    !task.implicitSlot
  ) {
    const existingEntry = request.writtenObjects.get(input);
    // A negative id is only reserved for a stream item, so there may be no
    // row to refer to.
    if (existingEntry !== undefined && existingEntry.id >= 0) {
      // The data is already serialized, but this capture still needs a unit
      // to associate the reused work's ledger writes with this position.
      const reuseUnit = createUnit(
        request,
        currentUnitForRequest(request),
        request.nextChunkId++,
      );
      reuseUnit.totals = totals;
      recordUnitReference(reuseUnit, existingEntry.id);
      return existingEntry.reference;
    }
  }
  const newTask = createTask(
    request,
    input,
    task.keyPath,
    task.implicitSlot,
    task.formatContext,
    request.abortableTasks,
    enableProfilerTimer ? task.time : 0,
    __DEV__ ? task.debugOwner : null,
    __DEV__ ? task.debugStack : null,
    __DEV__ ? task.debugTask : null,
  );
  const unit = newTask.unit;
  if (unit !== null) {
    // Establish the capture before rendering starts, since rendering may
    // flush this unit's declaration.
    unit.totals = totals;
  }
  retryTask(request, newTask);
  if (newTask.status === COMPLETED) {
    // Preserve the input's synchronous availability when it didn't suspend.
    return serializeByValueID(newTask.id);
  }
  // Match renderModel: only a React node can be reduced to a lazy reference
  // that errors or suspends where it's rendered. Any other value refers to the
  // row directly, so an error rejects the containing model, as it would if the
  // input were passed without a capture.
  const wasReactNode =
    typeof input === 'object' &&
    input !== null &&
    ((input as any).$$typeof === REACT_ELEMENT_TYPE ||
      (input as any).$$typeof === REACT_LAZY_TYPE);
  if (wasReactNode) {
    return serializeLazyID(newTask.id);
  }
  return serializeByValueID(newTask.id);
}

function readEntryUnit(u: mixed): Unit {
  return u as any;
}

const DefaultUnitCacheHooks: UnitCacheHooks = {
  hit(unit: mixed): void {
    const entryUnit = readEntryUnit(unit);
    const running = resolveRunningUnit();
    if (running === null) {
      return;
    }
    if (running.request !== entryUnit.request) {
      return;
    }
    recordUnitReference(running, entryUnit.id);
  },
  miss<T>(
    cacheEntry: {u: mixed, ...},
    fn: (...Array<mixed>) => T,
    args: Array<mixed>,
  ): T {
    const outer = resolveRunningUnit();
    if (outer === null) {
      return applyCachedFunction(fn, args);
    }
    const request = outer.request;
    let entryUnit: Unit;
    if (cacheEntry.u === null) {
      cacheEntry.u = entryUnit = createUnit(
        request,
        outer,
        request.nextChunkId++,
      );
    } else {
      // A recursive call can reach this entry before the first call returns.
      // Both calls must record their writes on the same unit.
      entryUnit = readEntryUnit(cacheEntry.u);
      // The reentrant call's writes land on the existing unit, but its result
      // feeds the caller, so the caller must reference that unit.
      recordUnitReference(outer, entryUnit.id);
    }
    const prevUnit = currentUnit;
    currentUnit = entryUnit;
    try {
      return unitStorage.run(entryUnit, applyCachedFunction, fn, args);
    } finally {
      currentUnit = prevUnit;
    }
  },
};

function applyCachedFunction<T>(
  fn: (...Array<mixed>) => T,
  args: Array<mixed>,
): T {
  return fn.apply(null, args);
}

function isTypedArray(value: any): boolean {
  if (value instanceof ArrayBuffer) {
    return true;
  }
  if (value instanceof Int8Array) {
    return true;
  }
  if (value instanceof Uint8Array) {
    return true;
  }
  if (value instanceof Uint8ClampedArray) {
    return true;
  }
  if (value instanceof Int16Array) {
    return true;
  }
  if (value instanceof Uint16Array) {
    return true;
  }
  if (value instanceof Int32Array) {
    return true;
  }
  if (value instanceof Uint32Array) {
    return true;
  }
  if (value instanceof Float32Array) {
    return true;
  }
  if (value instanceof Float64Array) {
    return true;
  }
  if (value instanceof BigInt64Array) {
    return true;
  }
  if (value instanceof BigUint64Array) {
    return true;
  }
  if (value instanceof DataView) {
    return true;
  }
  return false;
}

function serializeDebugThenable(
  request: Request,
  counter: {objectLimit: number},
  thenable: Thenable<any>,
): string {
  // Like serializeThenable but for renderDebugModel
  request.pendingDebugChunks++;
  const id = request.nextChunkId++;
  const ref = serializePromiseID(id);
  request.writtenDebugObjects.set(thenable, ref);

  switch (thenable.status) {
    case 'fulfilled': {
      emitOutlinedDebugModelChunk(request, id, counter, thenable.value);
      return ref;
    }
    case 'rejected': {
      const x = thenable.reason;
      // We don't log these errors since they didn't actually throw into Flight.
      const digest = '';
      emitErrorChunk(request, id, digest, x, true, null);
      return ref;
    }
  }

  if (request.status === ABORTING) {
    // Ensure that we have time to emit the halt chunk if we're sync aborting.
    emitDebugHaltChunk(request, id);
    return ref;
  }

  const deferredDebugObjects = request.deferredDebugObjects;
  if (deferredDebugObjects !== null) {
    // For Promises that are not yet resolved, we always defer them. They are async anyway so it's
    // safe to defer them. This also ensures that we don't eagerly call .then() on a Promise that
    // otherwise wouldn't have initialized. It also ensures that we don't "handle" a rejection
    // that otherwise would have triggered unhandled rejection.
    deferredDebugObjects.retained.set(id, thenable as any);
    const deferredRef = '$Y@' + id.toString(16);
    // We can now refer to the deferred object in the future.
    request.writtenDebugObjects.set(thenable, deferredRef);
    return deferredRef;
  }

  let cancelled = false;

  thenable.then(
    value => {
      if (cancelled) {
        return;
      }
      cancelled = true;
      if (request.status === ABORTING) {
        emitDebugHaltChunk(request, id);
        completeWork(request);
        enqueueFlush(request);
        return;
      }
      if (
        (isArray(value) && value.length > 200) ||
        (isTypedArray(value) && value.byteLength > 1000)
      ) {
        // If this should be deferred, but we don't have a debug channel installed
        // it would get omitted. We can't omit outlined models but we can avoid
        // resolving the Promise at all by halting it.
        emitDebugHaltChunk(request, id);
        completeWork(request);
        enqueueFlush(request);
        return;
      }
      emitOutlinedDebugModelChunk(request, id, counter, value);
      completeWork(request);
      enqueueFlush(request);
    },
    reason => {
      if (cancelled) {
        return;
      }
      cancelled = true;
      if (request.status === ABORTING) {
        emitDebugHaltChunk(request, id);
        completeWork(request);
        enqueueFlush(request);
        return;
      }
      // We don't log these errors since they didn't actually throw into Flight.
      const digest = '';
      emitErrorChunk(request, id, digest, reason, true, null);
      completeWork(request);
      enqueueFlush(request);
    },
  );

  // We don't use scheduleMicrotask here because it doesn't actually schedule a microtask
  // in all our configs which is annoying.
  Promise.resolve().then(() => {
    // If we don't resolve the Promise within a microtask. Leave it as hanging since we
    // don't want to block the render forever on a Promise that might never resolve.
    if (cancelled) {
      return;
    }
    cancelled = true;
    emitDebugHaltChunk(request, id);
    completeWork(request);
    enqueueFlush(request);
    // Clean up the request so we don't leak this forever.
    request = null as any;
    counter = null as any;
  });

  return ref;
}

function emitRequestedDebugThenable(
  request: Request,
  id: number,
  counter: {objectLimit: number},
  thenable: Thenable<any>,
): void {
  thenable.then(
    value => {
      if (request.status === ABORTING) {
        emitDebugHaltChunk(request, id);
        completeWork(request);
        enqueueFlush(request);
        return;
      }
      emitOutlinedDebugModelChunk(request, id, counter, value);
      completeWork(request);
      enqueueFlush(request);
    },
    reason => {
      if (request.status === ABORTING) {
        emitDebugHaltChunk(request, id);
        completeWork(request);
        enqueueFlush(request);
        return;
      }
      // We don't log these errors since they didn't actually throw into Flight.
      const digest = '';
      emitErrorChunk(request, id, digest, reason, true, null);
      completeWork(request);
      enqueueFlush(request);
    },
  );
}

function createThenableTask(
  request: Request,
  task: Task,
  thenable: Thenable<any>,
): Task {
  return createTask(
    request,
    thenable as any, // will be replaced by the value before we retry. used for debug info.
    task.keyPath, // the server component sequence continues through Promise-as-a-child.
    task.implicitSlot,
    task.formatContext,
    request.abortableTasks,
    enableProfilerTimer ? task.time : 0,
    __DEV__ ? task.debugOwner : null,
    __DEV__ ? task.debugStack : null,
    __DEV__ ? task.debugTask : null,
  );
}

function serializeThenable(
  request: Request,
  task: Task,
  thenable: Thenable<any>,
): number {
  switch (thenable.status) {
    case 'fulfilled': {
      const newTask = createThenableTask(request, task, thenable);
      forwardDebugInfoFromThenable(request, newTask, thenable, null, null);
      // We have the resolved value, we can go ahead and schedule it for serialization.
      newTask.model = thenable.value;
      pingTask(request, newTask);
      return newTask.id;
    }
    case 'rejected': {
      const newTask = createThenableTask(request, task, thenable);
      forwardDebugInfoFromThenable(request, newTask, thenable, null, null);
      const x = thenable.reason;
      erroredTask(request, newTask, x);
      return newTask.id;
    }
    case 'pending_weak': {
      if (enableFlightWeakThenables) {
        // A weak-pending thenable doesn't block the stream from closing, so
        // we don't create a task for it yet. We only reserve an id for its
        // reference. If it settles while another task is still pending, we
        // create the task at that point, the same as if we had serialized
        // an already settled thenable.
        //
        // Delivery is driven by the thenable's notification. If the last
        // task completes before the listeners are notified, the value is
        // dropped and the reference is left unfulfilled, even if the
        // destination hasn't been written yet. A thenable that notifies its
        // listeners synchronously (unlike a native Promise, which notifies
        // in a microtask) is guaranteed delivery of any value it settles
        // with before the last task completes.
        const id = request.nextChunkId++;
        // The parent task is mutated as serialization continues, so we
        // snapshot the context that the new task needs if it's created
        // later.
        const keyPath = task.keyPath;
        const implicitSlot = task.implicitSlot;
        const formatContext = task.formatContext;
        const lastTimestamp = enableProfilerTimer ? task.time : 0;
        const debugOwner = __DEV__ ? task.debugOwner : null;
        const debugStack = __DEV__ ? task.debugStack : null;
        const debugTask = __DEV__ ? task.debugTask : null;
        // The thenable may be settled by unrelated work, so the new task's
        // unit must descend from the unit that serialized the reference.
        const creatorUnit = resolveCreatorUnit(request);
        let settled = false;
        thenable.then(
          (value: any) => {
            if (settled || request.status > OPEN || !hasPendingTask(request)) {
              // Too late. The render's last task completed (or the request
              // was aborted), so the reference stays unfulfilled.
              return;
            }
            settled = true;
            const newTask = createTaskWithID(
              request,
              id,
              value,
              keyPath,
              implicitSlot,
              formatContext,
              request.abortableTasks,
              lastTimestamp,
              debugOwner,
              debugStack,
              debugTask,
              creatorUnit,
            );
            forwardDebugInfoFromCurrentContext(request, newTask, thenable);
            pingTask(request, newTask);
          },
          (reason: mixed) => {
            if (settled || request.status > OPEN || !hasPendingTask(request)) {
              return;
            }
            settled = true;
            const newTask = createTaskWithID(
              request,
              id,
              thenable as any, // never rendered. used for debug info.
              keyPath,
              implicitSlot,
              formatContext,
              request.abortableTasks,
              lastTimestamp,
              debugOwner,
              debugStack,
              debugTask,
              creatorUnit,
            );
            if (enableProfilerTimer) {
              // If this is async we need to time when this task finishes.
              newTask.timed = true;
            }
            erroredTask(request, newTask, reason);
            completeWork(request);
            enqueueFlush(request);
          },
        );
        return id;
      }
      // Fallthrough
    }
    default: {
      const newTask = createThenableTask(request, task, thenable);
      if (request.status === ABORTING) {
        // We can no longer accept any resolved values
        request.abortableTasks.delete(newTask);
        if (request.type === PRERENDER) {
          haltTask(newTask, request);
          finishHaltedTask(newTask, request);
        } else {
          const errorId: number = request.fatalError as any;
          abortTask(newTask, request, errorId);
          finishAbortedTask(newTask, request, errorId);
        }
        return newTask.id;
      }
      if (typeof thenable.status !== 'string') {
        // Only instrument the thenable if the status if not defined. If
        // it's defined, but an unknown value, assume it's been instrumented by
        // some custom userspace implementation. We treat it as "pending".
        const pendingThenable: PendingThenable<mixed> = thenable as any;
        pendingThenable.status = 'pending';
        pendingThenable.then(
          fulfilledValue => {
            if (thenable.status === 'pending') {
              const fulfilledThenable: FulfilledThenable<mixed> =
                thenable as any;
              fulfilledThenable.status = 'fulfilled';
              fulfilledThenable.value = fulfilledValue;
            }
          },
          (error: mixed) => {
            if (thenable.status === 'pending') {
              const rejectedThenable: RejectedThenable<mixed> = thenable as any;
              rejectedThenable.status = 'rejected';
              rejectedThenable.reason = error;
            }
          },
        );
      }
      thenable.then(
        value => {
          forwardDebugInfoFromCurrentContext(request, newTask, thenable);
          newTask.model = value;
          pingTask(request, newTask);
        },
        reason => {
          if (newTask.status === PENDING) {
            if (enableProfilerTimer) {
              // If this is async we need to time when this task finishes.
              newTask.timed = true;
            }
            // We expect that the only status it might be otherwise is ABORTED.
            // When we abort we emit chunks in each pending task slot and don't need
            // to do so again here.
            erroredTask(request, newTask, reason);
            completeWork(request);
            enqueueFlush(request);
          }
        },
      );
      return newTask.id;
    }
  }
}

function serializeReadableStream(
  request: Request,
  task: Task,
  stream: ReadableStream,
): string {
  // Detect if this is a BYOB stream. BYOB streams should be able to be read as bytes on the
  // receiving side. It also implies that different chunks can be split up or merged as opposed
  // to a readable stream that happens to have Uint8Array as the type which might expect it to be
  // received in the same slices.
  // $FlowFixMe[prop-missing]: This is a Node.js extension.
  let supportsBYOB: void | boolean = stream.supportsBYOB;
  if (supportsBYOB === undefined) {
    try {
      // $FlowFixMe[extra-arg]: This argument is accepted.
      stream.getReader({mode: 'byob'}).releaseLock();
      supportsBYOB = true;
    } catch (x) {
      supportsBYOB = false;
    }
  }
  // At this point supportsBYOB is guaranteed to be a boolean.
  const isByteStream: boolean = supportsBYOB;

  const reader = stream.getReader();

  // This task won't actually be retried. We just use it to attempt synchronous renders.
  const streamTask = createTask(
    request,
    task.model,
    // The items are not in the place of the Server Component that returned
    // the stream, so its keys are not theirs.
    null,
    false,
    task.formatContext,
    request.abortableTasks,
    enableProfilerTimer ? task.time : 0,
    __DEV__ ? task.debugOwner : null,
    __DEV__ ? task.debugStack : null,
    __DEV__ ? task.debugTask : null,
  );

  // The task represents the Stop row. This adds a Start row.
  request.pendingChunks++;
  const startStreamRow =
    streamTask.id.toString(16) + ':' + (isByteStream ? 'r' : 'R') + '\n';
  queueRegularRow(request, startStreamRow);

  function progress(entry: {done: boolean, value: ReactClientValue, ...}) {
    if (streamTask.status !== PENDING) {
      return;
    }

    if (entry.done) {
      streamTask.status = COMPLETED;
      const endStreamRow = streamTask.id.toString(16) + ':C\n';
      queueRegularRow(request, endStreamRow);
      request.abortableTasks.delete(streamTask);
      request.cacheController.signal.removeEventListener('abort', abortStream);
      completeWork(request);
      enqueueFlush(request);
      callOnAllReadyIfReady(request);
    } else {
      try {
        streamTask.model = entry.value;
        if (isByteStream) {
          // Chunks of byte streams are always Uint8Array instances.
          const chunk: Uint8Array = streamTask.model as any;
          emitTypedArrayChunk(request, streamTask.id, 'b', chunk, false);
        } else {
          tryStreamTask(request, streamTask);
        }
        // The row is counted once it has been written. If writing it throws,
        // there is no row and nothing to count.
        request.pendingChunks++;
        completeWork(request);
        enqueueFlush(request);
        reader.read().then(progress, error);
      } catch (x) {
        error(x);
      }
    }
  }
  function error(reason: mixed) {
    if (streamTask.status !== PENDING) {
      return;
    }
    request.cacheController.signal.removeEventListener('abort', abortStream);
    erroredTask(request, streamTask, reason);
    completeWork(request);
    enqueueFlush(request);

    // $FlowFixMe[incompatible-type] should be able to pass mixed
    // $FlowFixMe[incompatible-use]
    reader.cancel(reason).then(error, error);
  }
  function abortStream() {
    if (streamTask.status !== PENDING) {
      return;
    }
    const signal = request.cacheController.signal;
    signal.removeEventListener('abort', abortStream);
    const reason = signal.reason;
    if (request.type === PRERENDER) {
      request.abortableTasks.delete(streamTask);
      haltTask(streamTask, request);
      finishHaltedTask(streamTask, request);
    } else {
      // TODO: Make this use abortTask() instead.
      erroredTask(request, streamTask, reason);
      completeWork(request);
      enqueueFlush(request);
    }
    // $FlowFixMe[incompatible-use] should be able to pass mixed
    reader.cancel(reason).then(error, error);
  }

  if (request.cacheController.signal.aborted) {
    abortStream();
  } else {
    request.cacheController.signal.addEventListener('abort', abortStream);
    reader.read().then(progress, error);
  }
  const reference = serializeByValueID(streamTask.id);
  // The stream is read once, so any other place that holds it gets the row
  // it was already written to.
  writeToDedupeMap(request, stream, streamTask.id, reference);
  return reference;
}

function serializeAsyncIterable(
  request: Request,
  task: Task,
  iterable: $AsyncIterable<ReactClientValue, ReactClientValue, void>,
  iterator: $AsyncIterator<ReactClientValue, ReactClientValue, void>,
): string {
  // Generators/Iterators are Iterables but they're also their own iterator
  // functions. If that's the case, we treat them as single-shot. Otherwise,
  // we assume that this iterable might be a multi-shot and allow it to be
  // iterated more than once on the client.
  const isIterator = iterable === iterator;

  // This task won't actually be retried. We just use it to attempt synchronous renders.
  const streamTask = createTask(
    request,
    task.model,
    // The items are not in the place of the Server Component that returned
    // the stream, so its keys are not theirs.
    null,
    false,
    task.formatContext,
    request.abortableTasks,
    enableProfilerTimer ? task.time : 0,
    __DEV__ ? task.debugOwner : null,
    __DEV__ ? task.debugStack : null,
    __DEV__ ? task.debugTask : null,
  );

  if (__DEV__) {
    const debugInfo: ?ReactDebugInfo = (iterable as any)._debugInfo;
    if (debugInfo) {
      forwardDebugInfo(request, streamTask, debugInfo);
    }
  }

  // The task represents the Stop row. This adds a Start row.
  request.pendingChunks++;
  const startStreamRow =
    streamTask.id.toString(16) + ':' + (isIterator ? 'x' : 'X') + '\n';
  queueRegularRow(request, startStreamRow);

  function progress(
    entry:
      | {done: false, +value: ReactClientValue, ...}
      | {done: true, +value: ReactClientValue, ...},
  ) {
    if (streamTask.status !== PENDING) {
      return;
    }

    if (entry.done) {
      streamTask.status = COMPLETED;
      let endStreamRow;
      if (entry.value === undefined) {
        endStreamRow = streamTask.id.toString(16) + ':C\n';
      } else {
        // Unlike streams, the last value may not be undefined. If it's not
        // we outline it and encode a reference to it in the closing instruction.
        try {
          const chunkId = outlineModel(request, entry.value);
          endStreamRow =
            streamTask.id.toString(16) +
            ':C' +
            stringify(serializeByValueID(chunkId)) +
            '\n';
        } catch (x) {
          error(x);
          return;
        }
      }
      queueRegularRow(request, endStreamRow);
      request.abortableTasks.delete(streamTask);
      request.cacheController.signal.removeEventListener(
        'abort',
        abortIterable,
      );
      completeWork(request);
      enqueueFlush(request);
      callOnAllReadyIfReady(request);
    } else {
      try {
        streamTask.model = entry.value;
        tryStreamTask(request, streamTask);
        // The row is counted once it has been written. If writing it throws,
        // there is no row and nothing to count.
        request.pendingChunks++;
        completeWork(request);
        enqueueFlush(request);
        if (__DEV__) {
          callIteratorInDEV(iterator, progress, error);
        } else {
          iterator.next().then(progress, error);
        }
      } catch (x) {
        error(x);
        return;
      }
    }
  }
  function error(reason: mixed) {
    if (streamTask.status !== PENDING) {
      return;
    }
    request.cacheController.signal.removeEventListener('abort', abortIterable);
    erroredTask(request, streamTask, reason);
    completeWork(request);
    enqueueFlush(request);
    if (typeof (iterator as any).throw === 'function') {
      // The iterator protocol doesn't necessarily include this but a generator do.
      // $FlowFixMe[prop-missing] should be able to pass mixed
      iterator.throw(reason).then(noop, noop);
    }
  }
  function abortIterable() {
    if (streamTask.status !== PENDING) {
      return;
    }
    const signal = request.cacheController.signal;
    signal.removeEventListener('abort', abortIterable);
    const reason = signal.reason;
    if (request.type === PRERENDER) {
      request.abortableTasks.delete(streamTask);
      haltTask(streamTask, request);
      finishHaltedTask(streamTask, request);
    } else {
      // TODO: Make this use abortTask() instead.
      erroredTask(request, streamTask, signal.reason);
      completeWork(request);
      enqueueFlush(request);
    }
    if (typeof (iterator as any).throw === 'function') {
      // TODO: Premature exits should call return() on the iterator if it exists
      // to allow cleanup. See https://tc39.es/ecma262/multipage/control-abstraction-objects.html#table-async-iterator-optional
      // The iterator protocol doesn't necessarily include this but a generator do.
      // $FlowFixMe[prop-missing] should be able to pass mixed
      iterator.throw(reason).then(noop, noop);
    }
  }
  if (request.cacheController.signal.aborted) {
    abortIterable();
  } else {
    request.cacheController.signal.addEventListener('abort', abortIterable);
    if (__DEV__) {
      callIteratorInDEV(iterator, progress, error);
    } else {
      iterator.next().then(progress, error);
    }
  }
  const reference = serializeByValueID(streamTask.id);
  // The iterator is read once, so any other place that holds the iterable
  // gets the row it was already written to.
  writeToDedupeMap(request, iterable, streamTask.id, reference);
  return reference;
}

export function emitHint<Code: HintCode>(
  request: Request,
  code: Code,
  model: HintModel<Code>,
): void {
  if (!hasPendingTask(request)) {
    return;
  }
  emitHintChunk(request, code, model);
  completeWork(request);
  enqueueFlush(request);
}

export function getHints(request: Request): Hints {
  return request.hints;
}

export function getCache(request: Request): Map<Function, mixed> {
  return request.cache;
}

function readThenable<T>(thenable: Thenable<T>): T {
  if (thenable.status === 'fulfilled') {
    return thenable.value;
  } else if (thenable.status === 'rejected') {
    throw thenable.reason;
  }
  throw thenable;
}

function createLazyWrapperAroundWakeable(
  request: Request,
  task: Task,
  wakeable: Wakeable,
) {
  // This is a temporary fork of the `use` implementation until we accept
  // promises everywhere.
  const thenable: Thenable<mixed> = wakeable as any;
  switch (thenable.status) {
    case 'fulfilled': {
      forwardDebugInfoFromThenable(request, task, thenable, null, null);
      return thenable.value;
    }
    case 'rejected':
      forwardDebugInfoFromThenable(request, task, thenable, null, null);
      break;
    default: {
      if (typeof thenable.status === 'string') {
        // Only instrument the thenable if the status if not defined. If
        // it's defined, but an unknown value, assume it's been instrumented by
        // some custom userspace implementation. We treat it as "pending".
        break;
      }
      const pendingThenable: PendingThenable<mixed> = thenable as any;
      pendingThenable.status = 'pending';
      pendingThenable.then(
        fulfilledValue => {
          forwardDebugInfoFromCurrentContext(request, task, thenable);
          if (thenable.status === 'pending') {
            const fulfilledThenable: FulfilledThenable<mixed> = thenable as any;
            fulfilledThenable.status = 'fulfilled';
            fulfilledThenable.value = fulfilledValue;
          }
        },
        (error: mixed) => {
          forwardDebugInfoFromCurrentContext(request, task, thenable);
          if (thenable.status === 'pending') {
            const rejectedThenable: RejectedThenable<mixed> = thenable as any;
            rejectedThenable.status = 'rejected';
            rejectedThenable.reason = error;
          }
        },
      );
      break;
    }
  }
  const lazyType: LazyComponent<any, Thenable<any>> = {
    $$typeof: REACT_LAZY_TYPE,
    _payload: thenable,
    _init: readThenable,
  };
  return lazyType;
}

function callWithDebugContextInDEV<A, T>(
  request: Request,
  task: Task,
  callback: A => T,
  arg: A,
): T {
  // We don't have a Server Component instance associated with this callback and
  // the nearest context is likely a Client Component being serialized. We create
  // a fake owner during this callback so we can get the stack trace from it.
  // This also gets sent to the client as the owner for the replaying log.
  const componentDebugInfo: ReactComponentInfo = {
    name: '',
    env: task.environmentName,
    key: null,
    owner: task.debugOwner,
  };
  // $FlowFixMe[cannot-write]
  componentDebugInfo.stack =
    task.debugStack === null
      ? null
      : filterStackTrace(request, parseStackTrace(task.debugStack, 1));
  // $FlowFixMe[cannot-write]
  componentDebugInfo.debugStack = task.debugStack;
  // $FlowFixMe[cannot-write]
  componentDebugInfo.debugTask = task.debugTask;
  const debugTask = task.debugTask;
  // We don't need the async component storage context here so we only set the
  // synchronous tracking of owner.
  setCurrentOwner(componentDebugInfo);
  try {
    if (debugTask) {
      return debugTask.run(callback.bind(null, arg));
    }
    return callback(arg);
  } finally {
    setCurrentOwner(null);
  }
}

const voidHandler = () => {};

function processServerComponentReturnValue(
  request: Request,
  task: Task,
  Component: any,
  result: any,
): any {
  // A Server Component's return value has a few special properties due to being
  // in the return position of a Component. We convert them here.
  if (
    typeof result !== 'object' ||
    result === null ||
    isClientReference(result)
  ) {
    return result;
  }

  if (typeof result.then === 'function') {
    // When the return value is in children position we can resolve it immediately,
    // to its value without a wrapper if it's synchronously available.
    const thenable: Thenable<any> = result;
    if (__DEV__) {
      // If the thenable resolves to an element, then it was in a static position,
      // the return value of a Server Component. That doesn't need further validation
      // of keys. The Server Component itself would have had a key.
      thenable.then(resolvedValue => {
        if (
          typeof resolvedValue === 'object' &&
          resolvedValue !== null &&
          resolvedValue.$$typeof === REACT_ELEMENT_TYPE
        ) {
          resolvedValue._store.validated = 1;
        }
      }, voidHandler);
    }
    // TODO: Once we accept Promises as children on the client, we can just return
    // the thenable here.
    return createLazyWrapperAroundWakeable(request, task, result);
  }

  if (__DEV__) {
    if ((result as any).$$typeof === REACT_ELEMENT_TYPE) {
      // If the server component renders to an element, then it was in a static position.
      // That doesn't need further validation of keys. The Server Component itself would
      // have had a key.
      (result as any)._store.validated = 1;
    }
  }

  // Normally we'd serialize an Iterator/AsyncIterator as a single-shot which is not compatible
  // to be rendered as a React Child. However, because we have the function to recreate
  // an iterable from rendering the element again, we can effectively treat it as multi-
  // shot. Therefore we treat this as an Iterable/AsyncIterable, whether it was one or not, by
  // adding a wrapper so that this component effectively renders down to an AsyncIterable.
  const iteratorFn = getIteratorFn(result);
  if (iteratorFn) {
    const iterableChild = result;
    const multiShot = {
      [Symbol.iterator]: function () {
        const iterator = iteratorFn.call(iterableChild);
        if (__DEV__) {
          // If this was an Iterator but not a GeneratorFunction we warn because
          // it might have been a mistake. Technically you can make this mistake with
          // GeneratorFunctions and even single-shot Iterables too but it's extra
          // tempting to try to return the value from a generator.
          if (iterator === iterableChild) {
            const isGeneratorComponent =
              // $FlowFixMe[method-unbinding]
              Object.prototype.toString.call(Component) ===
                '[object GeneratorFunction]' &&
              // $FlowFixMe[method-unbinding]
              Object.prototype.toString.call(iterableChild) ===
                '[object Generator]';
            if (!isGeneratorComponent) {
              callWithDebugContextInDEV(request, task, () => {
                console.error(
                  'Returning an Iterator from a Server Component is not supported ' +
                    'since it cannot be looped over more than once. ',
                );
              });
            }
          }
        }
        return iterator as any;
      },
    };
    if (__DEV__) {
      (multiShot as any)._debugInfo = iterableChild._debugInfo;
    }
    return multiShot;
  }
  if (
    typeof (result as any)[ASYNC_ITERATOR] === 'function' &&
    (typeof ReadableStream !== 'function' ||
      !(result instanceof ReadableStream))
  ) {
    const iterableChild = result;
    const multishot = {
      [ASYNC_ITERATOR]: function () {
        const iterator = (iterableChild as any)[ASYNC_ITERATOR]();
        if (__DEV__) {
          // If this was an AsyncIterator but not an AsyncGeneratorFunction we warn because
          // it might have been a mistake. Technically you can make this mistake with
          // AsyncGeneratorFunctions and even single-shot AsyncIterables too but it's extra
          // tempting to try to return the value from a generator.
          if (iterator === iterableChild) {
            const isGeneratorComponent =
              // $FlowFixMe[method-unbinding]
              Object.prototype.toString.call(Component) ===
                '[object AsyncGeneratorFunction]' &&
              // $FlowFixMe[method-unbinding]
              Object.prototype.toString.call(iterableChild) ===
                '[object AsyncGenerator]';
            if (!isGeneratorComponent) {
              callWithDebugContextInDEV(request, task, () => {
                console.error(
                  'Returning an AsyncIterator from a Server Component is not supported ' +
                    'since it cannot be looped over more than once. ',
                );
              });
            }
          }
        }
        return iterator;
      },
    };
    if (__DEV__) {
      (multishot as any)._debugInfo = iterableChild._debugInfo;
    }
    return multishot;
  }
  return result;
}

function renderFunctionComponent<Props>(
  request: Request,
  task: Task,
  key: ReactKey,
  Component: (p: Props, arg: void) => any,
  props: Props,
  validated: number, // DEV-only
): ReactJSONValue {
  // Reset the task's thenable state before continuing, so that if a later
  // component suspends we can reuse the same task object. If the same
  // component suspends again, the thenable state will be restored.
  const prevThenableState = task.thenableState;
  task.thenableState = null;

  let result;

  let componentDebugInfo: ReactComponentInfo;
  if (__DEV__) {
    if (!canEmitDebugInfo) {
      // We don't have a chunk to assign debug info. We need to outline this
      // component to assign it an ID.
      return outlineTask(request, task);
    } else if (prevThenableState !== null) {
      // This is a replay and we've already emitted the debug info of this component
      // in the first pass. We skip emitting a duplicate line.
      // As a hack we stashed the previous component debug info on this object in DEV.
      componentDebugInfo = (prevThenableState as any)._componentDebugInfo;
    } else {
      // This is a new component in the same task so we can emit more debug info.
      const componentDebugID = task.id;
      const componentName =
        (Component as any).displayName || Component.name || '';
      const componentEnv = (0, request.environmentName)();
      request.pendingChunks++;
      componentDebugInfo = {
        name: componentName,
        env: componentEnv,
        key: key,
        owner: task.debugOwner,
      } as ReactComponentInfo;
      // $FlowFixMe[cannot-write]
      componentDebugInfo.stack =
        task.debugStack === null
          ? null
          : filterStackTrace(request, parseStackTrace(task.debugStack, 1));
      // $FlowFixMe[cannot-write]
      componentDebugInfo.props = props;
      // $FlowFixMe[cannot-write]
      componentDebugInfo.debugStack = task.debugStack;
      // $FlowFixMe[cannot-write]
      componentDebugInfo.debugTask = task.debugTask;

      // We outline this model eagerly so that we can refer to by reference as an owner.
      // If we had a smarter way to dedupe we might not have to do this if there ends up
      // being no references to this as an owner.

      outlineComponentInfo(request, componentDebugInfo);

      // Track when we started rendering this component.
      if (enableProfilerTimer) {
        advanceTaskTime(request, task, performance.now());
      }

      emitDebugChunk(request, componentDebugID, componentDebugInfo);

      // We've emitted the latest environment for this task so we track that.
      task.environmentName = componentEnv;

      if (validated === 2) {
        warnForMissingKey(request, key, componentDebugInfo, task.debugTask);
      }
    }
    prepareToUseHooksForComponent(prevThenableState, componentDebugInfo);
    // $FlowFixMe[constant-condition]
    if (supportsComponentStorage) {
      // Run the component in an Async Context that tracks the current owner.
      if (task.debugTask) {
        result = task.debugTask.run(
          // $FlowFixMe[method-unbinding]
          componentStorage.run.bind(
            componentStorage,
            componentDebugInfo,
            callComponentInDEV,
            Component,
            props,
            componentDebugInfo,
          ),
        );
      } else {
        result = componentStorage.run(
          componentDebugInfo,
          callComponentInDEV,
          Component,
          props,
          componentDebugInfo,
        );
      }
    } else {
      if (task.debugTask) {
        result = task.debugTask.run(
          callComponentInDEV.bind(null, Component, props, componentDebugInfo),
        );
      } else {
        result = callComponentInDEV(Component, props, componentDebugInfo);
      }
    }
  } else {
    componentDebugInfo = null as any;
    prepareToUseHooksForComponent(prevThenableState, null);
    // The secondArg is always undefined in Server Components since refs error early.
    const secondArg = undefined;
    result = Component(props, secondArg);
  }

  if (request.status === ABORTING) {
    if (
      typeof result === 'object' &&
      // $FlowFixMe[invalid-compare]
      result !== null &&
      typeof result.then === 'function' &&
      !isClientReference(result)
    ) {
      result.then(voidHandler, voidHandler);
    }
    // If we aborted during rendering we should interrupt the render but
    // we don't need to provide an error because the renderer will encode
    // the abort error as the reason.
    // eslint-disable-next-line no-throw-literal
    throw null;
  }

  if (__DEV__ || enableProfilerTimer) {
    // Forward any debug information for any Promises that we use():ed during the render.
    // We do this at the end so that we don't keep doing this for each retry.
    const trackedThenables = getTrackedThenablesAfterRendering();
    if (trackedThenables !== null) {
      const stacks: Array<Error> = __DEV__
        ? (trackedThenables as any)._stacks ||
          ((trackedThenables as any)._stacks = [])
        : (null as any);
      for (let i = 0; i < trackedThenables.length; i++) {
        const stack = __DEV__ ? stacks[i] : null;
        forwardDebugInfoFromThenable(
          request,
          task,
          trackedThenables[i],
          __DEV__ ? componentDebugInfo : null,
          stack,
        );
      }
    }
  }

  // Apply special cases.
  result = processServerComponentReturnValue(request, task, Component, result);

  if (__DEV__) {
    // From this point on, the parent is the component we just rendered until we
    // hit another JSX element.
    task.debugOwner = componentDebugInfo;
    // Unfortunately, we don't have a stack frame for this position. Conceptually
    // it would be the location of the `return` inside component that just rendered.
    task.debugStack = null;
    task.debugTask = null;
  }

  // Track this element's key on the Server Component on the keyPath context..
  const prevKeyPath = task.keyPath;
  const prevImplicitSlot = task.implicitSlot;
  if (key !== null) {
    // Append the key to the path. Technically a null key should really add the child
    // index. We don't do that to hold the payload small and implementation simple.
    if (key === REACT_OPTIMISTIC_KEY || prevKeyPath === REACT_OPTIMISTIC_KEY) {
      // The optimistic key is viral. It turns the whole key into optimistic if any part is.
      task.keyPath = REACT_OPTIMISTIC_KEY;
    } else {
      task.keyPath = prevKeyPath === null ? key : prevKeyPath + ',' + key;
    }
  } else if (prevKeyPath === null) {
    // This sequence of Server Components has no keys. This means that it was rendered
    // in a slot that needs to assign an implicit key. Even if children below have
    // explicit keys, they should not be used for the outer most key since it might
    // collide with other slots in that set.
    task.implicitSlot = true;
  }
  const json = renderModelDestructive(request, task, emptyRoot, '', result);
  task.keyPath = prevKeyPath;
  task.implicitSlot = prevImplicitSlot;
  return json;
}

function warnForMissingKey(
  request: Request,
  key: ReactKey,
  componentDebugInfo: ReactComponentInfo,
  debugTask: null | ConsoleTask,
): void {
  if (__DEV__) {
    let didWarnForKey = request.didWarnForKey;
    if (didWarnForKey == null) {
      didWarnForKey = request.didWarnForKey = new WeakSet();
    }
    const parentOwner = componentDebugInfo.owner;
    if (parentOwner != null) {
      if (didWarnForKey.has(parentOwner)) {
        // We already warned for other children in this parent.
        return;
      }
      didWarnForKey.add(parentOwner);
    }

    // Call with the server component as the currently rendering component
    // for context.
    const logKeyError = () => {
      console.error(
        'Each child in a list should have a unique "key" prop.' +
          '%s%s See https://react.dev/link/warning-keys for more information.',
        '',
        '',
      );
    };

    // $FlowFixMe[constant-condition]
    if (supportsComponentStorage) {
      // Run the component in an Async Context that tracks the current owner.
      if (debugTask) {
        debugTask.run(
          // $FlowFixMe[method-unbinding]
          componentStorage.run.bind(
            componentStorage,
            componentDebugInfo,
            callComponentInDEV,
            logKeyError,
            null,
            componentDebugInfo,
          ),
        );
      } else {
        componentStorage.run(
          componentDebugInfo,
          callComponentInDEV,
          logKeyError,
          null,
          componentDebugInfo,
        );
      }
    } else {
      if (debugTask) {
        debugTask.run(
          callComponentInDEV.bind(null, logKeyError, null, componentDebugInfo),
        );
      } else {
        callComponentInDEV(logKeyError, null, componentDebugInfo);
      }
    }
  }
}

function renderFragment(
  request: Request,
  task: Task,
  children: $ReadOnlyArray<ReactClientValue>,
): ReactJSONValue {
  if (__DEV__) {
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (
        child !== null &&
        typeof child === 'object' &&
        child.$$typeof === REACT_ELEMENT_TYPE
      ) {
        const element: ReactElement = child as any;
        if (element.key === null && !element._store.validated) {
          element._store.validated = 2;
        }
      }
    }
  }

  if (task.keyPath !== null) {
    // We have a Server Component that specifies a key but we're now splitting
    // the tree using a fragment.
    const fragment = __DEV__
      ? [
          REACT_ELEMENT_TYPE,
          REACT_FRAGMENT_TYPE,
          task.keyPath,
          {children},
          null,
          null,
          0,
        ]
      : [REACT_ELEMENT_TYPE, REACT_FRAGMENT_TYPE, task.keyPath, {children}];
    if (!task.implicitSlot) {
      // If this was keyed inside a set. I.e. the outer Server Component was keyed
      // then we need to handle reorders of the whole set. To do this we need to wrap
      // this array in a keyed Fragment.
      return fragment;
    }
    // If the outer Server Component was implicit but then an inner one had a key
    // we don't actually need to be able to move the whole set around. It'll always be
    // in an implicit slot. The key only exists to be able to reset the state of the
    // children. We could achieve the same effect by passing on the keyPath to the next
    // set of components inside the fragment. This would also allow a keyless fragment
    // reconcile against a single child.
    // Unfortunately because of JSON.stringify, we can't call the recursive loop for
    // each child within this context because we can't return a set with already resolved
    // values. E.g. a string would get double encoded. Returning would pop the context.
    // So instead, we wrap it with an unkeyed fragment and inner keyed fragment.
    return [fragment];
  }
  // Since we're yielding here, that implicitly resets the keyPath context on the
  // way up. Which is what we want since we've consumed it. If this changes to
  // be recursive serialization, we need to reset the keyPath and implicitSlot,
  // before recursing here.
  if (__DEV__) {
    const debugInfo: ?ReactDebugInfo = (children as any)._debugInfo;
    if (debugInfo) {
      // If this came from Flight, forward any debug info into this new row.
      if (!canEmitDebugInfo) {
        // We don't have a chunk to assign debug info. We need to outline this
        // component to assign it an ID.
        return outlineTask(request, task);
      } else {
        // Forward any debug info we have the first time we see it.
        // We do this after init so that we have received all the debug info
        // from the server by the time we emit it.
        forwardDebugInfo(request, task, debugInfo);
      }
      // Since we're rendering this array again, create a copy that doesn't
      // have the debug info so we avoid outlining or emitting debug info again.
      children = Array.from(children);
    }
  }
  return children;
}

// Whether a value is written by renderFragment or renderAsyncFragment as
// itself, which is where the key of a Server Component around it is consumed.
function isFragmentLike(value: Object): boolean {
  if (isArray(value)) {
    return true;
  }
  if (typeof ReadableStream === 'function' && value instanceof ReadableStream) {
    return false;
  }
  return typeof value[ASYNC_ITERATOR] === 'function';
}

function renderAsyncFragment(
  request: Request,
  task: Task,
  children: $AsyncIterable<ReactClientValue, ReactClientValue, void>,
  getAsyncIterator: () => $AsyncIterator<any, any, any>,
): ReactJSONValue {
  if (task.keyPath !== null) {
    // We have a Server Component that specifies a key but we're now splitting
    // the tree using a fragment.
    const fragment = __DEV__
      ? [
          REACT_ELEMENT_TYPE,
          REACT_FRAGMENT_TYPE,
          task.keyPath,
          {children},
          null,
          null,
          0,
        ]
      : [REACT_ELEMENT_TYPE, REACT_FRAGMENT_TYPE, task.keyPath, {children}];
    if (!task.implicitSlot) {
      // If this was keyed inside a set. I.e. the outer Server Component was keyed
      // then we need to handle reorders of the whole set. To do this we need to wrap
      // this array in a keyed Fragment.
      return fragment;
    }
    // If the outer Server Component was implicit but then an inner one had a key
    // we don't actually need to be able to move the whole set around. It'll always be
    // in an implicit slot. The key only exists to be able to reset the state of the
    // children. We could achieve the same effect by passing on the keyPath to the next
    // set of components inside the fragment. This would also allow a keyless fragment
    // reconcile against a single child.
    // Unfortunately because of JSON.stringify, we can't call the recursive loop for
    // each child within this context because we can't return a set with already resolved
    // values. E.g. a string would get double encoded. Returning would pop the context.
    // So instead, we wrap it with an unkeyed fragment and inner keyed fragment.
    return [fragment];
  }

  // Since we're yielding here, that implicitly resets the keyPath context on the
  // way up. Which is what we want since we've consumed it. If this changes to
  // be recursive serialization, we need to reset the keyPath and implicitSlot,
  // before recursing here.
  const asyncIterator = getAsyncIterator.call(children);
  return serializeAsyncIterable(request, task, children, asyncIterator);
}

function renderClientElement(
  request: Request,
  task: Task,
  type: any,
  key: ReactKey,
  props: any,
  validated: number, // DEV-only
): ReactJSONValue {
  // We prepend the terminal client element that actually gets serialized with
  // the keys of any Server Components which are not serialized.
  const keyPath = task.keyPath;
  if (key === null) {
    key = keyPath;
  } else if (keyPath !== null) {
    if (keyPath === REACT_OPTIMISTIC_KEY || key === REACT_OPTIMISTIC_KEY) {
      // Optimistic key is viral and turns the whole key optimistic.
      key = REACT_OPTIMISTIC_KEY;
    } else {
      key = keyPath + ',' + key;
    }
  }
  let debugOwner = null;
  let debugStack = null;
  if (__DEV__) {
    debugOwner = task.debugOwner;
    if (debugOwner !== null) {
      // Ensure we outline this owner if it is the first time we see it.
      // So that we can refer to it directly.
      outlineComponentInfo(request, debugOwner);
    }
    if (task.debugStack !== null) {
      // Outline the debug stack so that we write to the completedDebugChunks instead.
      debugStack = filterStackTrace(
        request,
        parseStackTrace(task.debugStack, 1),
      );
      const id = outlineDebugModel(
        request,
        {objectLimit: debugStack.length * 2 + 1},
        debugStack,
      );
      // We also store this in the main dedupe set so that it can be referenced by inline React Elements.
      writeToDedupeMap(request, debugStack, id, serializeByValueID(id));
    }
  }
  const element = __DEV__
    ? [REACT_ELEMENT_TYPE, type, key, props, debugOwner, debugStack, validated]
    : [REACT_ELEMENT_TYPE, type, key, props];
  if (task.implicitSlot && key !== null) {
    // The root Server Component had no key so it was in an implicit slot.
    // If we had a key lower, it would end up in that slot with an explicit key.
    // We wrap the element in a fragment to give it an implicit key slot with
    // an inner explicit key.
    return [element];
  }
  // Since we're yielding here, that implicitly resets the keyPath context on the
  // way up. Which is what we want since we've consumed it. If this changes to
  // be recursive serialization, we need to reset the keyPath and implicitSlot,
  // before recursing here. We also need to reset it once we render into an array
  // or anything else too which we also get implicitly.
  return element;
}

// Determines if we're currently rendering at the top level of a task and therefore
// is safe to emit debug info associated with that task. Otherwise, if we're in
// a nested context, we need to first outline.
let canEmitDebugInfo: boolean = false;

// Approximate string length of the currently serializing row.
// Used to power outlining heuristics.
let serializedSize = 0;
const MAX_ROW_SIZE = 3200;

// Bundler metadata repeats the same chunk URLs across every client reference of
// a route, so strings in it at least this long get outlined and deduplicated
// when they repeat. The threshold is bounded away from zero because outlining
// something as short as an export name costs more than copying it.
const MIN_DEDUPLICATED_IMPORT_STRING_LENGTH = 16;

// Tracked strings are retained for the rest of the request, so their combined
// length is capped.
const MAX_DEDUPLICATED_IMPORT_STRINGS_SIZE = 32768;

function deferTask(request: Request, task: Task): ReactJSONValue {
  // Like outlineTask but instead the item is scheduled to be serialized
  // after its parent in the stream.
  const newTask = createTask(
    request,
    task.model, // the currently rendering element
    task.keyPath, // unlike outlineModel this one carries along context
    task.implicitSlot,
    task.formatContext,
    request.abortableTasks,
    enableProfilerTimer ? task.time : 0,
    __DEV__ ? task.debugOwner : null,
    __DEV__ ? task.debugStack : null,
    __DEV__ ? task.debugTask : null,
  );

  pingTask(request, newTask);
  return serializeLazyReference(request, task.model, newTask.id);
}

function outlineTask(request: Request, task: Task): ReactJSONValue {
  const newTask = createTask(
    request,
    task.model, // the currently rendering element
    task.keyPath, // unlike outlineModel this one carries along context
    task.implicitSlot,
    task.formatContext,
    request.abortableTasks,
    enableProfilerTimer ? task.time : 0,
    __DEV__ ? task.debugOwner : null,
    __DEV__ ? task.debugStack : null,
    __DEV__ ? task.debugTask : null,
  );

  retryTask(request, newTask);
  if (newTask.status === COMPLETED) {
    // We completed synchronously so we can refer to this by reference. This
    // makes it behaves the same as prod during deserialization.
    return serializeByValueID(newTask.id);
  }
  // This didn't complete synchronously so it wouldn't have even if we didn't
  // outline it, so this would reduce to a lazy reference even in prod.
  return serializeLazyReference(request, task.model, newTask.id);
}

function outlineHaltedTask(
  request: Request,
  task: Task,
  allowLazy: boolean,
): ReactJSONValue {
  // In the future if we track task state for resuming we'll maybe need to
  // construnct an actual task here but since we're never going to retry it
  // we just claim the id and serialize it according to the proper convention
  const taskId = request.nextChunkId++;
  if (allowLazy) {
    // We're halting in a position that can handle a lazy reference
    return serializeLazyID(taskId);
  } else {
    // We're halting in a position that needs a value reference
    return serializeByValueID(taskId);
  }
}

function renderElement(
  request: Request,
  task: Task,
  type: any,
  key: ReactKey,
  ref: mixed,
  props: any,
  validated: number, // DEV only
): ReactJSONValue {
  if (ref !== null && ref !== undefined) {
    // When the ref moves to the regular props object this will implicitly
    // throw for functions. We could probably relax it to a DEV warning for other
    // cases.
    // TODO: `ref` is now just a prop when `enableRefAsProp` is on. Should we
    // do what the above comment says?
    throw new Error(
      'Refs cannot be used in Server Components, nor passed to Client Components.',
    );
  }
  if (__DEV__) {
    jsxPropsParents.set(props, type);
    if (typeof props.children === 'object' && props.children !== null) {
      jsxChildrenParents.set(props.children, type);
    }
  }
  if (
    typeof type === 'function' &&
    !isClientReference(type) &&
    !isOpaqueTemporaryReference(type)
  ) {
    // This is a Server Component.
    return renderFunctionComponent(request, task, key, type, props, validated);
  } else if (type === REACT_FRAGMENT_TYPE && key === null) {
    // For key-less fragments, we add a small optimization to avoid serializing
    // it as a wrapper.
    if (__DEV__ && validated === 2) {
      // Create a fake owner node for the error stack.
      const componentDebugInfo: ReactComponentInfo = {
        name: 'Fragment',
        env: (0, request.environmentName)(),
        key: key,
        owner: task.debugOwner,
        stack:
          task.debugStack === null
            ? null
            : filterStackTrace(request, parseStackTrace(task.debugStack, 1)),
        props: props,
        debugStack: task.debugStack,
        debugTask: task.debugTask,
      };
      warnForMissingKey(request, key, componentDebugInfo, task.debugTask);
    }
    const prevImplicitSlot = task.implicitSlot;
    if (task.keyPath === null) {
      task.implicitSlot = true;
    }
    const json = renderModelDestructive(
      request,
      task,
      emptyRoot,
      '',
      props.children,
    );
    task.implicitSlot = prevImplicitSlot;
    return json;
  } else if (
    type != null &&
    typeof type === 'object' &&
    !isClientReference(type)
  ) {
    switch (type.$$typeof) {
      case REACT_LAZY_TYPE: {
        // If the lazy suspends, the task is retried from here. The thenable
        // state of the component that rendered before this is not for the
        // component that this lazy resolves to.
        finishUsingHooksForComponent();
        let wrappedType;
        if (__DEV__) {
          wrappedType = callLazyInitInDEV(type);
        } else {
          const payload = type._payload;
          const init = type._init;
          wrappedType = init(payload);
        }
        if (request.status === ABORTING) {
          // lazy initializers are user code and could abort during render
          // we don't wan to return any value resolved from the lazy initializer
          // if it aborts so we interrupt rendering here
          // eslint-disable-next-line no-throw-literal
          throw null;
        }
        return renderElement(
          request,
          task,
          wrappedType,
          key,
          ref,
          props,
          validated,
        );
      }
      case REACT_FORWARD_REF_TYPE: {
        return renderFunctionComponent(
          request,
          task,
          key,
          type.render,
          props,
          validated,
        );
      }
      case REACT_MEMO_TYPE: {
        return renderElement(
          request,
          task,
          type.type,
          key,
          ref,
          props,
          validated,
        );
      }
      case REACT_ELEMENT_TYPE: {
        // This is invalid but we'll let the client determine that it is.
        if (__DEV__) {
          // Disable the key warning that would happen otherwise because this
          // element gets serialized inside an array. We'll error later anyway.
          type._store.validated = 1;
        }
      }
    }
  } else if (typeof type === 'string') {
    const parentFormatContext = task.formatContext;
    const newFormatContext = getChildFormatContext(
      parentFormatContext,
      type,
      props,
    );
    if (parentFormatContext !== newFormatContext && props.children != null) {
      // We've entered a new context. We need to create another Task which has
      // the new context set up since it's not safe to push/pop in the middle of
      // a tree. Additionally this means that any deduping within this tree now
      // assumes the new context even if it's reused outside in a different context.
      // We'll rely on this to dedupe the value later as we discover it again
      // inside the returned element's tree.
      outlineModelWithFormatContext(request, props.children, newFormatContext);
    }
  }
  // For anything else, try it on the client instead.
  // We don't know if the client will support it or not. This might error on the
  // client or error during serialization but the stack will point back to the
  // server.
  return renderClientElement(request, task, type, key, props, validated);
}

function visitAsyncNode(
  request: Request,
  task: Task,
  node: AsyncSequence,
  visited: Map<
    AsyncSequence | ReactDebugInfo,
    void | null | PromiseNode | IONode,
  >,
  cutOff: number,
): void | null | PromiseNode | IONode {
  // Collect the previous chain iteratively instead of recursively to avoid
  // stack overflow on deep chains. We process from deepest to shallowest so
  // each node has its previousIONode available.
  const chain: Array<AsyncSequence> = [];
  let current: AsyncSequence | null = node;

  while (current !== null) {
    if (visited.has(current)) {
      break;
    }
    chain.push(current);
    current = current.previous;
  }

  let previousIONode: void | null | PromiseNode | IONode =
    current !== null ? visited.get(current) : null;

  // Process from deepest to shallowest (reverse order).
  for (let i = chain.length - 1; i >= 0; i--) {
    const n = chain[i];
    // Set it as visited early in case we see the node again before returning.
    visited.set(n, null);

    const result = visitAsyncNodeImpl(
      request,
      task,
      n,
      visited,
      cutOff,
      previousIONode,
    );

    if (result !== null) {
      // If we ended up with a value, let's use that value for future visits.
      visited.set(n, result);
    }

    if (result === undefined) {
      // Undefined is used as a signal that we found a suitable aborted node
      // and we don't have to find further aborted nodes.
      return undefined;
    }

    previousIONode = result;
  }

  return previousIONode;
}

function visitAsyncNodeImpl(
  request: Request,
  task: Task,
  node: AsyncSequence,
  visited: Map<
    AsyncSequence | ReactDebugInfo,
    void | null | PromiseNode | IONode,
  >,
  cutOff: number,
  previousIONode: void | null | PromiseNode | IONode,
): void | null | PromiseNode | IONode {
  if (node.end >= 0 && node.end <= request.timeOrigin) {
    // This was already resolved when we started this render. It must have been either something
    // that's part of a start up sequence or externally cached data. We exclude that information.
    // The technique for debugging the effects of uncached data on the render is to simply uncache it.
    return null;
  }

  // `found` represents the return value of the following switch statement.
  // We can't use multiple `return` statements in the switch statement
  // since that prevents Closure compiler from inlining `visitAsyncImpl`
  // thus doubling the call stack size.
  let found: void | null | PromiseNode | IONode;
  switch (node.tag) {
    case IO_NODE: {
      found = node;
      break;
    }
    case UNRESOLVED_PROMISE_NODE: {
      found = previousIONode;
      break;
    }
    case PROMISE_NODE: {
      const awaited = node.awaited;
      let match: void | null | PromiseNode | IONode = previousIONode;
      const promise = node.promise.deref();
      if (awaited !== null) {
        const ioNode = visitAsyncNode(request, task, awaited, visited, cutOff);
        if (ioNode === undefined) {
          // Undefined is used as a signal that we found a suitable aborted node and we don't have to find
          // further aborted nodes.
          found = undefined;
          break;
        } else if (ioNode !== null) {
          // This Promise was blocked on I/O. That's a signal that this Promise is interesting to log.
          // We don't log it yet though. We return it to be logged by the point where it's awaited.
          // The ioNode might be another PromiseNode in the case where none of the AwaitNode had
          // unfiltered stacks.
          if (ioNode.tag === PROMISE_NODE) {
            // If the ioNode was a Promise, then that means we found one in user space since otherwise
            // we would've returned an IO node. We assume this has the best stack.
            // Note: This might also be a Promise with a displayName but potentially a worse stack.
            // We could potentially favor the outer Promise if it has a stack but not the inner.
            match = ioNode;
          } else if (
            (node.stack !== null && hasUnfilteredFrame(request, node.stack)) ||
            (promise !== undefined &&
              // $FlowFixMe[prop-missing]
              typeof promise.displayName === 'string' &&
              (ioNode.stack === null ||
                !hasUnfilteredFrame(request, ioNode.stack)))
          ) {
            // If this Promise has a stack trace then we favor that over the I/O node since we're
            // mainly dealing with Promises as the abstraction.
            // If it has no stack but at least has a displayName and the io doesn't have a better
            // stack anyway, then also use this Promise instead since at least it has a name.
            match = node;
          } else {
            // If this Promise was created inside only third party code, then try to use
            // the inner I/O node instead. This could happen if third party calls into first
            // party to perform some I/O.
            match = ioNode;
          }
        } else if (request.status === ABORTING) {
          if (node.start < request.abortTime && node.end > request.abortTime) {
            // We aborted this render. If this Promise spanned the abort time it was probably the
            // Promise that was aborted. This won't necessarily have I/O associated with it but
            // it's a point of interest.
            if (
              (node.stack !== null &&
                hasUnfilteredFrame(request, node.stack)) ||
              (promise !== undefined &&
                // $FlowFixMe[prop-missing]
                typeof promise.displayName === 'string')
            ) {
              match = node;
            }
          }
        }
      }
      // We need to forward after we visit awaited nodes because what ever I/O we requested that's
      // the thing that generated this node and its virtual children.
      if (promise !== undefined) {
        const debugInfo = promise._debugInfo;
        if (debugInfo != null && !visited.has(debugInfo)) {
          visited.set(debugInfo, null);
          forwardDebugInfo(request, task, debugInfo);
        }
      }
      found = match;
      break;
    }
    case UNRESOLVED_AWAIT_NODE: {
      found = previousIONode;
      break;
    }
    case AWAIT_NODE: {
      const awaited = node.awaited;
      let match: void | null | PromiseNode | IONode = previousIONode;
      if (awaited !== null) {
        const ioNode = visitAsyncNode(request, task, awaited, visited, cutOff);
        if (ioNode === undefined) {
          // Undefined is used as a signal that we found a suitable aborted node and we don't have to find
          // further aborted nodes.
          found = undefined;
          break;
        } else if (ioNode !== null) {
          const startTime: number = node.start;
          const endTime: number = node.end;
          if (startTime < cutOff) {
            // We started awaiting this node before we started rendering this sequence.
            // This means that this particular await was never part of the current sequence.
            // If we have another await higher up in the chain it might have a more actionable stack
            // from the perspective of this component. If we end up here from the "previous" path,
            // then this gets I/O ignored, which is what we want because it means it was likely
            // just part of a previous component's rendering.
            match = ioNode;
            if (
              node.stack !== null &&
              isAwaitInUserspace(request, node.stack)
            ) {
              // This await happened earlier but it was done in user space. This is the first time
              // that user space saw the value of the I/O. We know we'll emit the I/O eventually
              // but if we do it now we can override the promise value of the I/O entry to the
              // one observed by this await which will be a better value than the internals of
              // the I/O entry. If it's still alive that is.
              const promise =
                awaited.promise === null ? undefined : awaited.promise.deref();
              if (promise !== undefined) {
                serializeIONode(request, ioNode, awaited.promise);
              }
            }
          } else {
            if (
              node.stack === null ||
              !isAwaitInUserspace(request, node.stack)
            ) {
              // If this await was fully filtered out, then it was inside third party code
              // such as in an external library. We return the I/O node and try another await.
              match = ioNode;
            } else if (
              request.status === ABORTING &&
              startTime > request.abortTime
            ) {
              // This was awaited after aborting so we skip it.
            } else {
              // We found a user space await.

              // Outline the IO node.
              // The ioNode is where the I/O was initiated, but after that it could have been
              // processed through various awaits in the internals of the third party code.
              // Therefore we don't use the inner most Promise as the conceptual value but the
              // Promise that was ultimately awaited by the user space await.
              serializeIONode(request, ioNode, awaited.promise);

              // If we ever visit this I/O node again, skip it because we already emitted this
              // exact entry and we don't need two awaits on the same thing.
              visited.set(ioNode, null);

              // Ensure the owner is already outlined.
              if (node.owner != null) {
                outlineComponentInfo(request, node.owner);
              }

              // We log the environment at the time when the last promise pigned ping which may
              // be later than what the environment was when we actually started awaiting.
              const env = (0, request.environmentName)();
              advanceTaskTime(request, task, startTime);
              // Then emit a reference to us awaiting it in the current task.
              request.pendingChunks++;
              emitDebugChunk(request, task.id, {
                awaited: ioNode as any as ReactIOInfo, // This is deduped by this reference.
                env: env,
                owner: node.owner,
                stack:
                  node.stack === null
                    ? null
                    : filterStackTrace(request, node.stack),
              });
              // Mark the end time of the await. If we're aborting then we don't emit this
              // to signal that this never resolved inside this render.
              markOperationEndTime(request, task, endTime);
              if (request.status === ABORTING) {
                // Undefined is used as a signal that we found a suitable aborted node and we don't have to find
                // further aborted nodes.
                match = undefined;
              }
            }
          }
        }
      }
      // We need to forward after we visit awaited nodes because what ever I/O we requested that's
      // the thing that generated this node and its virtual children.
      const promise = node.promise.deref();
      if (promise !== undefined) {
        const debugInfo = promise._debugInfo;
        if (debugInfo != null && !visited.has(debugInfo)) {
          visited.set(debugInfo, null);
          forwardDebugInfo(request, task, debugInfo);
        }
      }
      found = match;
      break;
    }
    default: {
      // eslint-disable-next-line react-internal/prod-error-codes
      throw new Error('Unknown AsyncSequence tag. This is a bug in React.');
    }
  }
  return found;
}

function emitAsyncSequence(
  request: Request,
  task: Task,
  node: AsyncSequence,
  alreadyForwardedDebugInfo: ?ReactDebugInfo,
  owner: null | ReactComponentInfo,
  stack: null | Error,
): void {
  const visited: Map<
    AsyncSequence | ReactDebugInfo,
    void | null | PromiseNode | IONode,
  > = new Map();
  if (__DEV__ && alreadyForwardedDebugInfo) {
    visited.set(alreadyForwardedDebugInfo, null);
  }
  const awaitedNode = visitAsyncNode(request, task, node, visited, task.time);
  if (awaitedNode === undefined) {
    // Undefined is used as a signal that we found an aborted await and that's good enough
    // anything derived from that aborted node might be irrelevant.
  } else if (awaitedNode !== null) {
    // Nothing in user space (unfiltered stack) awaited this.
    serializeIONode(request, awaitedNode, awaitedNode.promise);
    request.pendingChunks++;
    // We log the environment at the time when we ping which may be later than what the
    // environment was when we actually started awaiting.
    const env = (0, request.environmentName)();
    // If we don't have any thing awaited, the time we started awaiting was internal
    // when we yielded after rendering. The current task time is basically that.
    const debugInfo: ReactAsyncInfo = {
      awaited: awaitedNode as any as ReactIOInfo, // This is deduped by this reference.
      env: env,
    };
    if (__DEV__) {
      if (owner === null && stack === null) {
        // We have no location for the await. We can use the JSX callsite of the parent
        // as the await if this was just passed as a prop.
        if (task.debugOwner !== null) {
          // $FlowFixMe[cannot-write]
          debugInfo.owner = task.debugOwner;
        }
        if (task.debugStack !== null) {
          // $FlowFixMe[cannot-write]
          debugInfo.stack = filterStackTrace(
            request,
            parseStackTrace(task.debugStack, 1),
          );
        }
      } else {
        if (owner != null) {
          // $FlowFixMe[cannot-write]
          debugInfo.owner = owner;
        }
        if (stack != null) {
          // $FlowFixMe[cannot-write]
          debugInfo.stack = filterStackTrace(
            request,
            parseStackTrace(stack, 1),
          );
        }
      }
    }
    // We don't have a start time for this await but in case there was no start time emitted
    // we need to include something. TODO: We should maybe ideally track the time when we
    // called .then() but without updating the task.time field since that's used for the cutoff.
    advanceTaskTime(request, task, task.time);
    emitDebugChunk(request, task.id, debugInfo);
    // Mark the end time of the await. If we're aborting then we don't emit this
    // to signal that this never resolved inside this render.
    // If we're currently aborting, then this never resolved into user space.
    markOperationEndTime(request, task, awaitedNode.end);
  }
}

function pingTask(request: Request, task: Task): void {
  if (enableProfilerTimer) {
    // If this was async we need to emit the time when it completes.
    task.timed = true;
  }
  const pingedTasks = request.pingedTasks;
  pingedTasks.push(task);
  if (pingedTasks.length === 1) {
    request.flushScheduled = request.destination !== null;
    // A ping comes from whoever resolved the thenable, which can be another
    // request or a stream callback. Native promises resume in the context of
    // the .then() call, but other thenables don't, so the retry runs in the
    // request's own context instead of the caller's.
    if (request.type === PRERENDER || request.status === OPENING) {
      scheduleMicrotask(() => runInRequestContext(request, performWork));
    } else {
      scheduleWork(() => runInRequestContext(request, performWork));
    }
  }
}

function createTask(
  request: Request,
  model: ReactClientValue,
  keyPath: ReactKey,
  implicitSlot: boolean,
  formatContext: FormatContext,
  abortSet: Set<Task>,
  lastTimestamp: number, // Profiling-only
  debugOwner: null | ReactComponentInfo, // DEV-only
  debugStack: null | Error, // DEV-only
  debugTask: null | ConsoleTask, // DEV-only
): Task {
  return createTaskWithID(
    request,
    request.nextChunkId++,
    model,
    keyPath,
    implicitSlot,
    formatContext,
    abortSet,
    lastTimestamp,
    debugOwner,
    debugStack,
    debugTask,
    resolveCreatorUnit(request),
  );
}

function resolveCreatorUnit(request: Request): null | Unit {
  // $FlowFixMe[constant-condition]
  if (enableFlightLedgers && supportsRequestStorage) {
    return currentUnitForRequest(request);
  }
  return null;
}

function createTaskWithID(
  request: Request,
  id: number,
  model: ReactClientValue,
  keyPath: ReactKey,
  implicitSlot: boolean,
  formatContext: FormatContext,
  abortSet: Set<Task>,
  lastTimestamp: number, // Profiling-only
  debugOwner: null | ReactComponentInfo, // DEV-only
  debugStack: null | Error, // DEV-only
  debugTask: null | ConsoleTask, // DEV-only
  creatorUnit: null | Unit,
): Task {
  request.pendingChunks++;
  if (typeof model === 'object' && model !== null) {
    // If we're about to write this into a new task we can assign it an ID early so that
    // any other references can refer to the value we're about to write.
    if (keyPath !== null || implicitSlot) {
      // If we're in some kind of context we can't necessarily reuse this object depending
      // what parent components are used.
    } else {
      writeToDedupeMap(request, model, id, serializeByValueID(id));
    }
  }
  let unit = null;
  // $FlowFixMe[constant-condition]
  if (enableFlightLedgers && supportsRequestStorage) {
    if (request.rootUnit === null) {
      // The request's first task is its root.
      unit = request.rootUnit = createUnit(request, null, id);
    } else {
      unit = createUnit(request, creatorUnit, id);
    }
  }
  const task: Task = {
    id,
    status: PENDING,
    model,
    keyPath,
    implicitSlot,
    formatContext: formatContext,
    ping: () => pingTask(request, task),
    thenableState: null,
    unit,
  } as Omit<
    Task,
    | 'timed'
    | 'time'
    | 'environmentName'
    | 'debugOwner'
    | 'debugStack'
    | 'debugTask',
  > as any;
  if (enableProfilerTimer) {
    task.timed = false;
    task.time = lastTimestamp;
  }
  if (__DEV__) {
    task.environmentName = request.environmentName();
    task.debugOwner = debugOwner;
    task.debugStack = debugStack;
    task.debugTask = debugTask;
  }
  abortSet.add(task);
  return task;
}

function resolveModel(
  request: Request,
  task: Task,
  parent:
    | {+[key: string | number]: ReactClientValue}
    | $ReadOnlyArray<ReactClientValue>,
  parentPropertyName: string,
  value: ReactClientValue,
): ReactJSONValue {
  // Replicate JSON.stringify's toJSON semantics: if the value has a toJSON
  // method, call it first. In practice this only matters for Date objects whose
  // toJSON calls toISOString. Custom toJSON objects are not supported and will
  // trigger a DEV warning below.
  let jsonValue: ReactClientValue = value;
  if (
    value !== null &&
    typeof value === 'object' &&
    // Registered objects are opaque, including objects with a toJSON method.
    !(enableFlightObjectReferences && isServerReference(value)) &&
    // $FlowFixMe[method-unbinding]
    typeof value.toJSON === 'function'
  ) {
    // $FlowFixMe[incompatible-use]
    jsonValue = value.toJSON(parentPropertyName);
  }

  if (__DEV__) {
    // $FlowFixMe[incompatible-use]
    const originalValue = parent[parentPropertyName];
    if (
      typeof originalValue === 'object' &&
      originalValue !== jsonValue &&
      !(originalValue instanceof Date)
    ) {
      // Call with the server component as the currently rendering component
      // for context.
      callWithDebugContextInDEV(request, task, () => {
        if (ArrayBuffer.isView(originalValue)) {
          // Binary data such as a Node.js Buffer carries a toJSON method, so it
          // is serialized through that method rather than as binary. A plain
          // Uint8Array or ArrayBuffer has no toJSON and is serialized as
          // binary.
          console.error(
            'Binary data with a toJSON method, such as a Node.js Buffer, is ' +
              'serialized through toJSON instead of as binary. Pass a ' +
              'Uint8Array or ArrayBuffer to send binary data.%s',
            describeObjectForErrorMessage(parent, parentPropertyName),
          );
        } else if (objectName(originalValue) !== 'Object') {
          const jsxParentType = jsxChildrenParents.get(parent);
          if (typeof jsxParentType === 'string') {
            console.error(
              '%s objects cannot be rendered as text children. Try formatting it using toString().%s',
              objectName(originalValue),
              describeObjectForErrorMessage(parent, parentPropertyName),
            );
          } else {
            console.error(
              'Only plain objects can be passed to Client Components from Server Components. ' +
                '%s objects are not supported.%s',
              objectName(originalValue),
              describeObjectForErrorMessage(parent, parentPropertyName),
            );
          }
        } else {
          console.error(
            'Only plain objects can be passed to Client Components from Server Components. ' +
              'Objects with toJSON methods are not supported. Convert it manually ' +
              'to a simple value before passing it to props.%s',
            describeObjectForErrorMessage(parent, parentPropertyName),
          );
        }
      });
    }
  }

  const rendered = renderModel(
    request,
    task,
    parent,
    parentPropertyName,
    jsonValue,
  );

  if (enableFlightTee && rowTee !== null && rowTeeDispatcher !== null) {
    return resolveRenderedForTee(
      request,
      task,
      value,
      rendered,
      rowTee,
      rowTeeDispatcher,
    );
  }

  if (rendered === null || typeof rendered !== 'object') {
    return rendered;
  }

  if (isArray(rendered)) {
    const resolved: Array<ReactJSONValue> = [];
    for (let i = 0; i < rendered.length; i++) {
      resolved[i] = resolveModel(request, task, rendered, '' + i, rendered[i]);
    }
    return resolved;
  }

  // Use `{}` for fast properties; `__proto__` is handled below because simple
  // assignment would hit Object.prototype's setter instead of creating a key.
  const resolved: {[key: string]: ReactJSONValue} = {} as any;
  for (const key in rendered) {
    if (hasOwnProperty.call(rendered, key)) {
      const resolvedValue = resolveModel(
        request,
        task,
        rendered,
        key,
        rendered[key],
      );
      if (key === __PROTO__) {
        // Match JSON's ordinary data-property semantics for this legacy key.
        Object.defineProperty(resolved, key, {
          value: resolvedValue,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      } else {
        resolved[key] = resolvedValue;
      }
    }
  }
  return resolved;
}

// ---- The value path of a tee ----
//
// While a model row is built for a tee, `resolveModel` returns the row's wire
// value as usual, and also leaves the value the tee's reader gets for the same
// node in `teeValue`. The reader's value has to be what parsing the bytes
// would give.
//
// Neither output shares an object or array with the server. The reader gets a
// copy of each one, made from the walk's single read of each of its
// properties, and the wire value is that same copy until one of its children
// needs a different wire value than reader value, such as an element or a
// string that encodes a value. So everything SSR or the bytes see was read
// once and checked by `renderModel`, which is where taint is checked: a getter
// is read once, and what the bytes don't carry (a symbol key, a non-enumerable
// property, the `input` of a regex match) never reaches SSR. Like parsing, the
// reader's copy leaves out own `__proto__` keys, and is a plain object or
// array even for an array subclass or an object from another realm. Strings that encode a value are decoded with the client's
// decoder, and elements are created by the client's element code.
//
// A `$` string can't be decoded where it's returned, because decoding needs
// the parent it goes in. The child leaves NEEDS_DECODE, and the parent decodes
// the string into its copy.

// The tee of the row being built and its dispatcher, or null outside of one.
let rowTee: null | FlightTee = null;
let rowTeeDispatcher: null | FlightTeeDispatcher = null;
let teeValue: mixed = null;
const NEEDS_DECODE = {};

function resolveRenderedForTee(
  request: Request,
  task: Task,
  value: ReactClientValue,
  rendered: ReactJSONValue,
  tee: FlightTee,
  teeDispatcher: FlightTeeDispatcher,
): ReactJSONValue {
  if (typeof rendered === 'string') {
    if (rendered.length > 0 && rendered[0] === '$') {
      if (typeof value === 'number' || value === undefined) {
        // NaN, Infinity, -0 and undefined decode to themselves.
        teeValue = value;
      } else if (
        typeof value === 'string' &&
        rendered.length > 1 &&
        rendered[1] === '$'
      ) {
        // An escaped string. Other encodings of a string, like an error for a
        // tainted one, are decoded.
        teeValue = value;
      } else {
        teeValue = NEEDS_DECODE;
      }
    } else {
      teeValue = rendered;
    }
    return rendered;
  }
  if (rendered === null || typeof rendered !== 'object') {
    teeValue = rendered;
    return rendered;
  }
  if (isArray(rendered)) {
    // Read the first item once, as the walk without a tee does, since it can
    // be a getter on the user's array.
    const first = rendered[0];
    if (first === REACT_ELEMENT_TYPE) {
      return resolveElementForTee(request, task, rendered, tee, teeDispatcher);
    }
    return copyArrayForTee(request, task, rendered, first, tee, teeDispatcher);
  }
  return copyObjectForTee(request, task, rendered, tee, teeDispatcher);
}

function resolveElementForTee(
  request: Request,
  task: Task,
  rendered: $ReadOnlyArray<ReactClientValue>,
  tee: FlightTee,
  teeDispatcher: FlightTeeDispatcher,
): ReactJSONValue {
  // Same as the client's '$' at key '0'.
  teeDispatcher.e(tee);
  const length = rendered.length;
  const resolved: Array<ReactJSONValue> = new Array(length);
  resolved[0] = resolveModel(request, task, rendered, '0', rendered[0]);
  let type: mixed = null;
  let key: mixed = null;
  let props: mixed = null;
  let owner: mixed = null;
  let stack: mixed = null;
  let validated: mixed = 0;
  for (let i = 1; i < length; i++) {
    const slot = '' + i;
    const resolvedChild = resolveModel(
      request,
      task,
      rendered,
      slot,
      rendered[i],
    );
    resolved[i] = resolvedChild;
    let child = teeValue;
    if (child === NEEDS_DECODE) {
      child = teeDispatcher.d(
        tee,
        tee._elementFields,
        slot,
        resolvedChild as any,
      );
    }
    switch (i) {
      case 1:
        type = child;
        break;
      case 2:
        key = child;
        break;
      case 3:
        props = child;
        break;
      case 4:
        owner = child;
        break;
      case 5:
        stack = child;
        break;
      case 6:
        validated = child;
        break;
    }
  }
  teeValue = teeDispatcher.m(
    tee,
    type,
    key,
    props,
    owner,
    stack,
    validated as any,
  );
  return resolved;
}

function copyArrayForTee(
  request: Request,
  task: Task,
  rendered: $ReadOnlyArray<ReactClientValue>,
  first: ReactClientValue,
  tee: FlightTee,
  teeDispatcher: FlightTeeDispatcher,
): ReactJSONValue {
  const length = rendered.length;
  const copy: Array<any> = new Array(length);
  // The wire value is the copy until an item's wire value differs from the
  // reader's.
  let resolved: null | Array<ReactJSONValue> = null;
  for (let i = 0; i < length; i++) {
    const resolvedChild = resolveModel(
      request,
      task,
      rendered,
      '' + i,
      i === 0 ? first : rendered[i],
    );
    let teeChild = teeValue;
    if (teeChild === NEEDS_DECODE) {
      teeChild = teeDispatcher.d(tee, copy, '' + i, resolvedChild as any);
    }
    copy[i] = teeChild;
    if (resolved !== null) {
      resolved[i] = resolvedChild;
    } else if (resolvedChild !== teeChild) {
      resolved = new Array(length);
      for (let j = 0; j < i; j++) {
        resolved[j] = copy[j];
      }
      resolved[i] = resolvedChild;
    }
  }
  teeValue = copy;
  return resolved === null ? copy : resolved;
}

function copyObjectForTee(
  request: Request,
  task: Task,
  rendered: {+[key: string]: ReactClientValue},
  tee: FlightTee,
  teeDispatcher: FlightTeeDispatcher,
): ReactJSONValue {
  // Only the enumerable string keys the wire carries, each read once.
  const keys = Object.keys(rendered);
  // Use `{}` for fast properties.
  const copy: {[key: string]: mixed} = {} as any;
  // The wire value is the copy until a property's wire value differs from the
  // reader's. Until then every key is in the copy.
  let resolved: null | {[key: string]: ReactJSONValue} = null;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    let resolvedChild;
    let teeChild;
    if (key === __PROTO__) {
      // The client drops own `__proto__` keys without reading what's under
      // them, so only the wire walks it. The wire keeps the key, so it needs
      // its own copy from here on.
      const prevRowTee = rowTee;
      rowTee = null;
      try {
        resolvedChild = resolveModel(
          request,
          task,
          rendered,
          key,
          rendered[key],
        );
      } finally {
        rowTee = prevRowTee;
      }
      teeChild = NEEDS_DECODE;
    } else {
      resolvedChild = resolveModel(request, task, rendered, key, rendered[key]);
      teeChild = teeValue;
      if (teeChild === NEEDS_DECODE) {
        teeChild = teeDispatcher.d(tee, copy, key, resolvedChild as any);
      }
      // Undefined is a value too. The client keeps its property.
      copy[key] = teeChild;
    }
    if (resolved === null) {
      if (resolvedChild === teeChild) {
        continue;
      }
      resolved = {} as any;
      for (let j = 0; j < i; j++) {
        const k = keys[j];
        resolved[k] = copy[k] as any;
      }
    }
    setOwnKey(resolved, key, resolvedChild);
  }
  teeValue = copy;
  return resolved === null ? (copy as any) : resolved;
}

// Sets a key on a copy, including an own `__proto__` key, which simple
// assignment would turn into a prototype instead.
function setOwnKey(
  object: {[key: string]: ReactJSONValue},
  key: string,
  value: ReactJSONValue,
): void {
  if (key === __PROTO__) {
    // Match JSON's ordinary data-property semantics for this legacy key.
    Object.defineProperty(object, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    object[key] = value;
  }
}

// Emits a model row that the tee builds by value. `value` is what the row's
// task rendered.
function emitModelRowForTee(
  request: Request,
  task: Task,
  value: ReactClientValue,
  tee: FlightTee,
  teeDispatcher: FlightTeeDispatcher,
): void {
  const row = teeDispatcher.b(tee, task.id);
  if (row === null) {
    emitModelRowForWire(request, task, value);
    return;
  }
  const prevRowTee = rowTee;
  const prevRowTeeDispatcher = rowTeeDispatcher;
  const prevTeeValue = teeValue;
  rowTee = tee;
  rowTeeDispatcher = teeDispatcher;
  let json: string;
  let teeRowValue;
  try {
    const root = {'': value};
    const resolved = resolveModel(request, task, root, '', value);
    teeRowValue = teeValue;
    if (teeRowValue === NEEDS_DECODE) {
      teeRowValue = teeDispatcher.d(tee, {'': resolved}, '', resolved as any);
    }
    // $FlowFixMe[incompatible-type] stringify can return null for undefined but we never do
    json = stringify(resolved);
  } catch (x) {
    teeDispatcher.a(tee, row);
    throw x;
  } finally {
    rowTee = prevRowTee;
    rowTeeDispatcher = prevRowTeeDispatcher;
    // Don't hold on to the last value the walk set.
    teeValue = prevTeeValue;
  }
  teeDispatcher.f(tee, row, teeRowValue);
  pushModelChunk(request, task.id, json);
}

function writeToDedupeMap(
  request: Request,
  value: Reference,
  id: number,
  reference: string,
): WrittenObjectEntry {
  const entry = {id, reference};
  request.writtenObjects.set(value, entry);
  return entry;
}

function serializeByValueID(id: number): string {
  return '$' + id.toString(16);
}

function serializeLazyID(id: number): string {
  return '$L' + id.toString(16);
}

function serializeLazyReference(
  request: Request,
  model: ReactClientValue,
  id: number,
): string {
  const lazyReference = serializeLazyID(id);
  // createTask registered the element by the new task's id. A later occurrence
  // of the same element would otherwise make the model holding it wait for the
  // component to render, even though it is reduced to a lazy here. Point those
  // occurrences at the lazy reference too.
  if (
    typeof model === 'object' &&
    model !== null &&
    ((model as any).$$typeof === REACT_ELEMENT_TYPE ||
      (model as any).$$typeof === REACT_LAZY_TYPE)
  ) {
    const entry = request.writtenObjects.get(model);
    if (entry !== undefined && entry.reference === serializeByValueID(id)) {
      writeToDedupeMap(request, model, id, lazyReference);
    }
  }
  return lazyReference;
}

function serializePromiseID(id: number): string {
  return '$@' + id.toString(16);
}

function serializeWeakPromiseID(id: number): string {
  return '$w' + id.toString(16);
}

function serializeServerReferenceID(id: number): string {
  return '$h' + id.toString(16);
}

function serializeServerObjectReferenceID(id: number): string {
  return '$H' + id.toString(16);
}

function serializeSymbolReference(name: string): string {
  return '$S' + name;
}

function serializeDeferredObject(
  request: Request,
  value: ReactClientReference | string,
): string {
  const deferredDebugObjects = request.deferredDebugObjects;
  if (deferredDebugObjects !== null) {
    // This client supports a long lived connection. We can assign this object
    // an ID to be lazy loaded later.
    // This keeps the connection alive until we ask for it or release it.
    request.pendingDebugChunks++;
    const id = request.nextChunkId++;
    deferredDebugObjects.existing.set(value, id);
    deferredDebugObjects.retained.set(id, value);
    return '$Y' + id.toString(16);
  }
  return '$Y';
}

function serializeNumber(number: number): string | number {
  if (Number.isFinite(number)) {
    if (number === 0 && 1 / number === -Infinity) {
      return '$-0';
    } else {
      return number;
    }
  } else {
    if (number === Infinity) {
      return '$Infinity';
    } else if (number === -Infinity) {
      return '$-Infinity';
    } else {
      return '$NaN';
    }
  }
}

function serializeUndefined(): string {
  return '$undefined';
}

function serializeDate(date: Date): string {
  // JSON.stringify automatically calls Date.prototype.toJSON which calls toISOString.
  // We need only tack on a $D prefix.
  return '$D' + date.toJSON();
}

function serializeDateFromDateJSON(dateJSON: string): string {
  // JSON.stringify automatically calls Date.prototype.toJSON which calls toISOString.
  // We need only tack on a $D prefix.
  return '$D' + dateJSON;
}

function serializeBigInt(n: bigint): string {
  return '$n' + n.toString(10);
}

function serializeRowHeader(tag: string, id: number) {
  return id.toString(16) + ':' + tag;
}

function encodeReferenceRow(id: number, reference: string): string {
  const json = stringify(reference);
  return id.toString(16) + ':' + json + '\n';
}

function serializeClientReference(
  request: Request,
  parent:
    | {+[propertyName: string | number]: ReactClientValue}
    | $ReadOnlyArray<ReactClientValue>,
  parentPropertyName: string,
  clientReference: ClientReference<any>,
): string {
  const clientReferenceKey: ClientReferenceKey =
    getClientReferenceKey(clientReference);
  const writtenClientReferences = request.writtenClientReferences;
  const existingId = writtenClientReferences.get(clientReferenceKey);
  if (existingId !== undefined) {
    if (parent[0] === REACT_ELEMENT_TYPE && parentPropertyName === '1') {
      // If we're encoding the "type" of an element, we can refer
      // to that by a lazy reference instead of directly since React
      // knows how to deal with lazy values. This lets us suspend
      // on this component rather than its parent until the code has
      // loaded.
      return serializeLazyID(existingId);
    }
    return serializeByValueID(existingId);
  }
  try {
    const clientReferenceMetadata: ClientReferenceMetadata =
      resolveClientReferenceMetadata(request.bundlerConfig, clientReference);
    // Stringify before claiming a chunk id so a throw can't leave it pending.
    const json = stringifyImportMetadata(
      request,
      clientReferenceMetadata,
      false,
    );
    request.pendingChunks++;
    const importId = request.nextChunkId++;
    emitImportChunk(request, importId, json, false);
    writtenClientReferences.set(clientReferenceKey, importId);
    if (parent[0] === REACT_ELEMENT_TYPE && parentPropertyName === '1') {
      // If we're encoding the "type" of an element, we can refer
      // to that by a lazy reference instead of directly since React
      // knows how to deal with lazy values. This lets us suspend
      // on this component rather than its parent until the code has
      // loaded.
      return serializeLazyID(importId);
    }
    return serializeByValueID(importId);
  } catch (x) {
    request.pendingChunks++;
    const errorId = request.nextChunkId++;
    const digest = logRecoverableError(request, x, null);
    emitErrorChunk(request, errorId, digest, x, false, null);
    return serializeByValueID(errorId);
  }
}

function serializeDebugClientReference(
  request: Request,
  parent:
    | {+[propertyName: string | number]: ReactClientValue}
    | $ReadOnlyArray<ReactClientValue>,
  parentPropertyName: string,
  clientReference: ClientReference<any>,
): string {
  // Like serializeDebugClientReference but it doesn't dedupe in the regular set
  // and it writes to completedDebugChunk instead of imports.
  const clientReferenceKey: ClientReferenceKey =
    getClientReferenceKey(clientReference);
  const writtenClientReferences = request.writtenClientReferences;
  const existingId = writtenClientReferences.get(clientReferenceKey);
  if (existingId !== undefined) {
    if (parent[0] === REACT_ELEMENT_TYPE && parentPropertyName === '1') {
      // If we're encoding the "type" of an element, we can refer
      // to that by a lazy reference instead of directly since React
      // knows how to deal with lazy values. This lets us suspend
      // on this component rather than its parent until the code has
      // loaded.
      return serializeLazyID(existingId);
    }
    return serializeByValueID(existingId);
  }
  try {
    const clientReferenceMetadata: ClientReferenceMetadata =
      resolveClientReferenceMetadata(request.bundlerConfig, clientReference);
    const json = stringifyImportMetadata(
      request,
      clientReferenceMetadata,
      true,
    );
    request.pendingDebugChunks++;
    const importId = request.nextChunkId++;
    emitImportChunk(request, importId, json, true);
    if (parent[0] === REACT_ELEMENT_TYPE && parentPropertyName === '1') {
      // If we're encoding the "type" of an element, we can refer
      // to that by a lazy reference instead of directly since React
      // knows how to deal with lazy values. This lets us suspend
      // on this component rather than its parent until the code has
      // loaded.
      return serializeLazyID(importId);
    }
    return serializeByValueID(importId);
  } catch (x) {
    request.pendingDebugChunks++;
    const errorId = request.nextChunkId++;
    const digest = logRecoverableError(request, x, null);
    emitErrorChunk(request, errorId, digest, x, true, null);
    return serializeByValueID(errorId);
  }
}

function outlineModel(request: Request, value: ReactClientValue): number {
  return outlineModelWithFormatContext(
    request,
    value,
    // For deduped values we don't know which context it will be reused in
    // so we have to assume that it's the root context.
    createRootFormatContext(),
  );
}

function outlineModelWithFormatContext(
  request: Request,
  value: ReactClientValue,
  formatContext: FormatContext,
): number {
  const newTask = createTask(
    request,
    value,
    null, // The way we use outlining is for reusing an object.
    false, // It makes no sense for that use case to be contextual.
    formatContext, // Except for FormatContext we optimistically use it.
    request.abortableTasks,
    enableProfilerTimer
      ? performance.now() // TODO: This should really inherit the time from the task.
      : 0,
    null, // TODO: Currently we don't associate any debug information with
    null, // this object on the server. If it ends up erroring, it won't
    null, // have any context on the server but can on the client.
  );
  retryTask(request, newTask);
  if (newTask.status !== COMPLETED) {
    serializeLazyReference(request, value, newTask.id);
  }
  return newTask.id;
}

function serializeServerReference(
  request: Request,
  serverReference: ServerReference<any>,
): string {
  const isObjectReference =
    enableFlightObjectReferences && typeof serverReference === 'object';
  const writtenServerReferences = request.writtenServerReferences;
  const existingId = writtenServerReferences.get(serverReference);
  if (existingId !== undefined) {
    return isObjectReference
      ? serializeServerObjectReferenceID(existingId)
      : serializeServerReferenceID(existingId);
  }

  const id = getServerReferenceId(request.bundlerConfig, serverReference);
  let serverReferenceMetadata: {
    id: ServerReferenceId,
    bound?: null | Promise<Array<any>>,
    name?: string, // DEV-only
    env?: string, // DEV-only
    location?: ReactFunctionLocation, // DEV-only
  };
  if (isObjectReference) {
    // Objects share the manifest lookup with functions, but have no bound
    // arguments or function debug metadata.
    serverReferenceMetadata = {id};
  } else {
    const boundArgs: null | Array<any> = getServerReferenceBoundArguments(
      request.bundlerConfig,
      serverReference,
    );
    const bound = boundArgs === null ? null : Promise.resolve(boundArgs);

    let location: null | ReactFunctionLocation = null;
    if (__DEV__) {
      const error = getServerReferenceLocation(
        request.bundlerConfig,
        serverReference,
      );
      // $FlowFixMe[constant-condition]
      if (error) {
        const frames = parseStackTrace(error, 1);
        if (frames.length > 0) {
          const firstFrame = frames[0];
          location = [
            firstFrame[0],
            firstFrame[1],
            firstFrame[2], // The line and col of the callsite represents the
            firstFrame[3], // enclosing line and col of the function.
          ];
        }
      }
    }

    serverReferenceMetadata =
      __DEV__ && location !== null
        ? {
            id,
            bound,
            name:
              typeof serverReference === 'function' ? serverReference.name : '',
            env: (0, request.environmentName)(),
            location,
          }
        : {
            id,
            bound,
          };
  }
  const metadataId = outlineModel(request, serverReferenceMetadata);
  writtenServerReferences.set(serverReference, metadataId);
  return isObjectReference
    ? serializeServerObjectReferenceID(metadataId)
    : serializeServerReferenceID(metadataId);
}

function serializeTemporaryReference(
  request: Request,
  reference: string,
): string {
  return '$T' + reference;
}

function serializeLargeTextString(request: Request, text: string): string {
  request.pendingChunks++;
  const textId = request.nextChunkId++;
  emitTextChunk(request, textId, text, false);
  return serializeByValueID(textId);
}

function serializeDebugLargeTextString(request: Request, text: string): string {
  request.pendingDebugChunks++;
  const textId = request.nextChunkId++;
  emitTextChunk(request, textId, text, true);
  return serializeByValueID(textId);
}

function serializeMap(
  request: Request,
  map: Map<ReactClientValue, ReactClientValue>,
): string {
  const entries = Array.from(map);
  const id = outlineModel(request, entries);
  return '$Q' + id.toString(16);
}

function serializeFormData(request: Request, formData: FormData): string {
  const entries = Array.from(formData.entries());
  const id = outlineModel(request, entries as any);
  return '$K' + id.toString(16);
}

function serializeDebugFormData(request: Request, formData: FormData): string {
  const entries = Array.from(formData.entries());
  const id = outlineDebugModel(
    request,
    {objectLimit: entries.length * 2 + 1},
    entries as any,
  );
  return '$K' + id.toString(16);
}

function serializeSet(request: Request, set: Set<ReactClientValue>): string {
  const entries = Array.from(set);
  const id = outlineModel(request, entries);
  return '$W' + id.toString(16);
}

function serializeDebugMap(
  request: Request,
  counter: {objectLimit: number},
  map: Map<ReactClientValue, ReactClientValue>,
): string {
  // Like serializeMap but for renderDebugModel.
  const entries = Array.from(map);
  // The Map itself doesn't take up any space but the outlined object does.
  counter.objectLimit++;
  for (let i = 0; i < entries.length; i++) {
    // Outline every object entry in case we run out of space to serialize them.
    // Because we can't mark these values as limited.
    const entry = entries[i];
    doNotLimit.add(entry);
    const key = entry[0];
    const value = entry[1];
    if (typeof key === 'object' && key !== null) {
      doNotLimit.add(key);
    }
    if (typeof value === 'object' && value !== null) {
      doNotLimit.add(value);
    }
  }
  const id = outlineDebugModel(request, counter, entries);
  return '$Q' + id.toString(16);
}

function serializeDebugSet(
  request: Request,
  counter: {objectLimit: number},
  set: Set<ReactClientValue>,
): string {
  // Like serializeMap but for renderDebugModel.
  const entries = Array.from(set);
  // The Set itself doesn't take up any space but the outlined object does.
  counter.objectLimit++;
  for (let i = 0; i < entries.length; i++) {
    // Outline every object entry in case we run out of space to serialize them.
    // Because we can't mark these values as limited.
    const entry = entries[i];
    if (typeof entry === 'object' && entry !== null) {
      doNotLimit.add(entry);
    }
  }
  const id = outlineDebugModel(request, counter, entries);
  return '$W' + id.toString(16);
}

function serializeIterator(
  request: Request,
  iterator: Iterator<ReactClientValue>,
): string {
  const itemsId = outlineModel(request, Array.from(iterator));
  // The marker makes a new iterator wherever it is read. Write it to a row of
  // its own, so that every place that has this iterator gets the same one.
  request.pendingChunks++;
  const id = request.nextChunkId++;
  emitModelChunk(request, id, stringify('$i' + itemsId.toString(16)));
  const reference = serializeByValueID(id);
  writeToDedupeMap(request, iterator, id, reference);
  return reference;
}

function serializeTypedArray(
  request: Request,
  tag: string,
  typedArray: $ArrayBufferView,
  source: Reference,
): string {
  request.pendingChunks++;
  const bufferId = request.nextChunkId++;
  emitTypedArrayChunk(request, bufferId, tag, typedArray, false);
  const reference = serializeByValueID(bufferId);
  // Every other place that has this value refers to this row. Writing a large
  // typed array takes its buffer, so its bytes can't be written a second time.
  writeToDedupeMap(request, source, bufferId, reference);
  return reference;
}

function serializeDebugTypedArray(
  request: Request,
  tag: string,
  typedArray: $ArrayBufferView,
): string {
  if (typedArray.byteLength > 1000 && !doNotLimit.has(typedArray)) {
    // Defer large typed arrays.
    return serializeDeferredObject(request, typedArray);
  }
  request.pendingDebugChunks++;
  const bufferId = request.nextChunkId++;
  emitTypedArrayChunk(request, bufferId, tag, typedArray, true);
  return serializeByValueID(bufferId);
}

function serializeDebugBlob(request: Request, blob: Blob): string {
  const model: Array<string | Uint8Array> = [blob.type];
  const reader = blob.stream().getReader();
  request.pendingDebugChunks++;
  const id = request.nextChunkId++;
  function progress(
    entry: {done: false, value: Uint8Array} | {done: true, value: void},
  ): Promise<void> | void {
    if (entry.done) {
      emitOutlinedDebugModelChunk(
        request,
        id,
        {objectLimit: model.length + 2},
        model,
      );
      completeWork(request);
      enqueueFlush(request);
      return;
    }
    // TODO: Emit the chunk early and refer to it later by dedupe.
    model.push(entry.value);
    // $FlowFixMe[incompatible-type]
    return reader.read().then(progress).catch(error);
  }
  function error(reason: mixed) {
    const digest = '';
    emitErrorChunk(request, id, digest, reason, true, null);
    completeWork(request);
    enqueueFlush(request);
    // $FlowFixMe[incompatible-type] should be able to pass mixed
    reader.cancel(reason).then(noop, noop);
  }
  // $FlowFixMe[incompatible-type]
  reader.read().then(progress).catch(error);
  return '$B' + id.toString(16);
}

function serializeBlob(request: Request, blob: Blob): string {
  const model: Array<string | Uint8Array> = [blob.type];
  const newTask = createTask(
    request,
    model,
    null,
    false,
    createRootFormatContext(),
    request.abortableTasks,
    enableProfilerTimer
      ? performance.now() // TODO: This should really inherit the time from the task.
      : 0,
    null, // TODO: Currently we don't associate any debug information with
    null, // this object on the server. If it ends up erroring, it won't
    null, // have any context on the server but can on the client.
  );

  const reader = blob.stream().getReader();

  function progress(
    entry: {done: false, value: Uint8Array} | {done: true, value: void},
  ): Promise<void> | void {
    if (newTask.status !== PENDING) {
      return;
    }
    if (entry.done) {
      request.cacheController.signal.removeEventListener('abort', abortBlob);
      pingTask(request, newTask);
      return;
    }
    // TODO: Emit the chunk early and refer to it later by dedupe.
    model.push(entry.value);
    // $FlowFixMe[incompatible-type]
    return reader.read().then(progress).catch(error);
  }
  function error(reason: mixed) {
    if (newTask.status !== PENDING) {
      return;
    }
    request.cacheController.signal.removeEventListener('abort', abortBlob);
    erroredTask(request, newTask, reason);
    completeWork(request);
    enqueueFlush(request);
    // $FlowFixMe[incompatible-type] should be able to pass mixed
    // $FlowFixMe[incompatible-use]
    reader.cancel(reason).then(error, error);
  }
  function abortBlob() {
    if (newTask.status !== PENDING) {
      return;
    }
    const signal = request.cacheController.signal;
    signal.removeEventListener('abort', abortBlob);
    const reason = signal.reason;
    if (request.type === PRERENDER) {
      request.abortableTasks.delete(newTask);
      haltTask(newTask, request);
      finishHaltedTask(newTask, request);
    } else {
      // TODO: Make this use abortTask() instead.
      erroredTask(request, newTask, reason);
      completeWork(request);
      enqueueFlush(request);
    }
    // $FlowFixMe[incompatible-use] should be able to pass mixed
    reader.cancel(reason).then(error, error);
  }

  if (request.cacheController.signal.aborted) {
    abortBlob();
  } else {
    request.cacheController.signal.addEventListener('abort', abortBlob);

    // $FlowFixMe[incompatible-type]
    reader.read().then(progress).catch(error);
  }

  return '$B' + newTask.id.toString(16);
}

function escapeStringValue(value: string): string {
  if (value[0] === '$') {
    // We need to escape $ prefixed strings since we use those to encode
    // references to IDs and as special symbol values.
    return '$' + value;
  } else {
    return value;
  }
}

const surrogateCodeUnit = /[\uD800-\uDFFF]/;

// Strings that are written as text chunks are encoded as UTF-8 bytes, and that
// encoding can't represent an unpaired surrogate: it replaces it with U+FFFD,
// which silently changes the value. Those strings have to be written to the
// JSON payload instead, since JSON.stringify escapes unpaired surrogates as
// \ud800-style sequences and JSON.parse restores them.
function isWellFormedString(value: string): boolean {
  if (typeof (value as any).isWellFormed === 'function') {
    // Native in Node 20+ and other current runtimes, and much faster.
    return (value as any).isWellFormed();
  }
  const start = value.search(surrogateCodeUnit);
  if (start === -1) {
    // Fast path: the overwhelming majority of strings don't contain any
    // surrogate code units at all.
    return true;
  }
  for (let i = start; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0xd800 || code > 0xdfff) {
      continue;
    }
    if (code > 0xdbff) {
      // A low surrogate that isn't preceded by a high surrogate.
      return false;
    }
    const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
    if (next < 0xdc00 || next > 0xdfff) {
      // A high surrogate that isn't followed by a low surrogate.
      return false;
    }
    // Skip the low surrogate of a valid pair.
    i++;
  }
  return true;
}

function serializeImportString(request: Request, value: string): string {
  // No maximum length because import strings are short and repeat often.
  // Deduping model strings too would need one to skip very long strings.
  if (value.length < MIN_DEDUPLICATED_IMPORT_STRING_LENGTH) {
    return escapeStringValue(value);
  }
  const writtenStrings = request.writtenImportStrings;
  const existing = writtenStrings.get(value);
  if (existing !== undefined) {
    return existing;
  }
  const size = request.writtenImportStringsSize + value.length;
  if (size > MAX_DEDUPLICATED_IMPORT_STRINGS_SIZE) {
    // The map is full. Strings already outlined keep deduping; new ones are
    // written out every time.
    return escapeStringValue(value);
  }
  request.writtenImportStringsSize = size;
  // Chunk names are almost always shared, so the first occurrence is outlined
  // right away instead of waiting for a repeat.
  request.pendingChunks++;
  const outlinedId = request.nextChunkId++;
  // $FlowFixMe[incompatible-type] stringify can return null
  const json: string = stringify(escapeStringValue(value));
  // The client reads import metadata synchronously, so this row has to have
  // been written by the time the referencing row arrives. Import chunks are
  // flushed ahead of regular ones, which regular chunks can't guarantee.
  queueImportRow(request, outlinedId.toString(16) + ':' + json + '\n');
  const ref = serializeByValueID(outlinedId);
  writtenStrings.set(value, ref);
  return ref;
}

let modelRoot: null | ReactClientValue = false;

// A stream item is written inside its stream's row, so it has no id that a
// reference could name. We reserve an id for each item, and only write the
// item as a row of its own if something ends up referring to it.
type StreamItem = {
  entryId: number,
  isReferenced: boolean,
  // An iterator inside an item can settle synchronously and write its own item.
  parent: null | StreamItem,
};

let streamItem: null | StreamItem = null;
// The task of the stream whose item is being written.
let streamItemTask: null | Task = null;

function tryReferToStreamItemEntry(
  request: Request,
  task: Task,
  entry: WrittenObjectEntry,
  value: Reference,
): boolean {
  let item = streamItem;
  while (item !== null) {
    if (entry.id === item.entryId) {
      if ((value as any) !== modelRoot) {
        item.isReferenced = true;
      }
      return true;
    }
    item = item.parent;
  }
  const rows = request.streamItemRows;
  if (rows !== null && rows.has(entry.id)) {
    return true;
  }
  if (task === streamItemTask) {
    // This was written inline in an earlier item, and that copy can't be
    // referred to. Outline it now, so that later items can refer to this row.
    // This only dedupes from the third time on. Deduping from the second time
    // would mean giving every item a row, which the client would have to keep.
    outlineModel(request, value as any);
    // outlineModel registered the value again. Use that entry, because for an
    // element whose component hasn't finished, the reference is lazy.
    const outlinedEntry = request.writtenObjects.get(value);
    if (outlinedEntry !== undefined) {
      entry.id = outlinedEntry.id;
      entry.reference = outlinedEntry.reference;
    }
    return true;
  }
  // Outside of a stream item, we write this again and remember it by path.
  return false;
}

function renderModel(
  request: Request,
  task: Task,
  parent:
    | {+[key: string | number]: ReactClientValue}
    | $ReadOnlyArray<ReactClientValue>,
  key: string,
  value: ReactClientValue,
): ReactJSONValue {
  // First time we're serializing the key, we should add it to the size.
  serializedSize += key.length;

  const prevKeyPath = task.keyPath;
  const prevImplicitSlot = task.implicitSlot;
  try {
    return renderModelDestructive(request, task, parent, key, value);
  } catch (thrownValue) {
    // If the suspended/errored value was an element or lazy it can be reduced
    // to a lazy reference, so that it doesn't error the parent.
    const model = task.model;
    const wasReactNode =
      typeof model === 'object' &&
      model !== null &&
      ((model as any).$$typeof === REACT_ELEMENT_TYPE ||
        (model as any).$$typeof === REACT_LAZY_TYPE);

    if (request.status === ABORTING) {
      task.status = ABORTED;
      if (request.type === PRERENDER) {
        // This will create a new task and refer to it in this slot
        // the new task won't be retried because we are aborting
        return outlineHaltedTask(request, task, wasReactNode);
      }
      const errorId = request.fatalError as any;
      if (wasReactNode) {
        return serializeLazyID(errorId);
      }
      return serializeByValueID(errorId);
    }

    const x =
      thrownValue === SuspenseException
        ? // This is a special type of exception used for Suspense. For historical
          // reasons, the rest of the Suspense implementation expects the thrown
          // value to be a thenable, because before `use` existed that was the
          // (unstable) API for suspending. This implementation detail can change
          // later, once we deprecate the old API in favor of `use`.
          getSuspendedThenable()
        : thrownValue;

    // $FlowFixMe[invalid-compare]
    if (typeof x === 'object' && x !== null) {
      // $FlowFixMe[method-unbinding]
      if (typeof x.then === 'function') {
        // Something suspended, we'll need to create a new task and resolve it later.
        const newTask = createTask(
          request,
          task.model,
          task.keyPath,
          task.implicitSlot,
          task.formatContext,
          request.abortableTasks,
          enableProfilerTimer ? task.time : 0,
          __DEV__ ? task.debugOwner : null,
          __DEV__ ? task.debugStack : null,
          __DEV__ ? task.debugTask : null,
        );
        const ping = newTask.ping;
        (x as any).then(ping, ping);
        newTask.thenableState = getThenableStateAfterSuspending();

        // Restore the context. We assume that this will be restored by the inner
        // functions in case nothing throws so we don't use "finally" here.
        task.keyPath = prevKeyPath;
        task.implicitSlot = prevImplicitSlot;

        if (wasReactNode) {
          return serializeLazyReference(request, task.model, newTask.id);
        }
        return serializeByValueID(newTask.id);
      }
    }

    // Restore the context. We assume that this will be restored by the inner
    // functions in case nothing throws so we don't use "finally" here.
    task.keyPath = prevKeyPath;
    task.implicitSlot = prevImplicitSlot;

    // Something errored. We'll still send everything we have up until this point.
    request.pendingChunks++;
    const errorId = request.nextChunkId++;
    const digest = logRecoverableError(request, x, task);
    emitErrorChunk(
      request,
      errorId,
      digest,
      x,
      false,
      __DEV__ ? task.debugOwner : null,
    );
    if (wasReactNode) {
      // We'll replace this element with a lazy reference that throws on the client
      // once it gets rendered.
      return serializeLazyID(errorId);
    }
    // If we don't know if it was a React Node we render a direct reference and let
    // the client deal with it.
    return serializeByValueID(errorId);
  }
}

function renderModelDestructive(
  request: Request,
  task: Task,
  parent:
    | {+[propertyName: string | number]: ReactClientValue}
    | $ReadOnlyArray<ReactClientValue>,
  parentPropertyName: string,
  value: ReactClientValue,
): ReactJSONValue {
  // Set the currently rendering model
  task.model = value;

  if (__DEV__) {
    if (parentPropertyName === __PROTO__) {
      callWithDebugContextInDEV(request, task, () => {
        console.error(
          'Expected not to serialize an object with own property `__proto__`. When parsed this property will be omitted.%s',
          describeObjectForErrorMessage(parent, parentPropertyName),
        );
      });
    }
  }

  // Special Symbol, that's very common.
  if (value === REACT_ELEMENT_TYPE) {
    return '$';
  }

  if (value === null) {
    return null;
  }

  if (typeof value === 'object') {
    switch ((value as any).$$typeof) {
      case REACT_ELEMENT_TYPE: {
        let elementEntry = null;
        const writtenObjects = request.writtenObjects;
        if (task.keyPath !== null || task.implicitSlot) {
          // If we're in some kind of context we can't reuse the result of this render or
          // previous renders of this element. We only reuse elements if they're not wrapped
          // by another Server Component.
        } else {
          const existingEntry = writtenObjects.get(value);
          if (
            existingEntry !== undefined &&
            (existingEntry.id >= 0 ||
              tryReferToStreamItemEntry(request, task, existingEntry, value))
          ) {
            if (modelRoot === value) {
              // This is the ID we're currently emitting so we need to write it
              // once but if we discover it again, we refer to it by id.
              modelRoot = null;
            } else {
              // We've already emitted this as an outlined object, so we can refer to that by its
              // existing ID. An element that suspended is remembered by a lazy reference, so
              // referring to it does not wait for it. See serializeLazyReference.
              // An entry that is only reserved for a stream item has no unit
              // of its own. The item is written by its stream's task.
              if (enableFlightLedgers && existingEntry.id >= 0) {
                recordUnitReference(resolveRunningUnit(), existingEntry.id);
              }
              return existingEntry.reference;
            }
          } else {
            const parentEntry = writtenObjects.get(parent);
            if (parentEntry !== undefined) {
              // If the parent has a reference, we can refer to this object indirectly
              // through the property name inside that parent.
              elementEntry = writeToDedupeMap(
                request,
                value,
                parentEntry.id,
                parentEntry.reference +
                  ':' +
                  escapePathSegment(parentPropertyName),
              );
            }
          }
        }

        const element: ReactElement = value as any;

        if (serializedSize > MAX_ROW_SIZE) {
          return deferTask(request, task);
        }

        if (__DEV__) {
          const debugInfo: ?ReactDebugInfo = (value as any)._debugInfo;
          if (debugInfo) {
            // If this came from Flight, forward any debug info into this new row.
            if (!canEmitDebugInfo) {
              // We don't have a chunk to assign debug info. We need to outline this
              // component to assign it an ID.
              return outlineTask(request, task);
            } else {
              // Forward any debug info we have the first time we see it.
              forwardDebugInfo(request, task, debugInfo);
            }
          }
        }

        const props = element.props;
        // TODO: We should get the ref off the props object right before using
        // it.
        const refProp = props.ref;
        const ref = refProp !== undefined ? refProp : null;

        // Attempt to render the Server Component.

        if (__DEV__) {
          task.debugOwner = element._owner;
          task.debugStack = element._debugStack;
          task.debugTask = element._debugTask;
          if (
            element._owner === undefined ||
            element._debugStack === undefined ||
            element._debugTask === undefined
          ) {
            let key = '';
            if (element.key !== null && element.key !== REACT_OPTIMISTIC_KEY) {
              key = ' key="' + element.key + '"';
            }

            console.error(
              'Attempted to render <%s%s> without development properties. ' +
                'This is not supported. It can happen if:' +
                '\n- The element is created with a production version of React but rendered in development.' +
                '\n- The element was cloned with a custom function instead of `React.cloneElement`.\n' +
                'The props of this element may help locate this element: %o',
              element.type,
              key,
              element.props,
            );
          }
          // TODO: Pop this. Since we currently don't have a point where we can pop the stack
          // this debug information will be used for errors inside sibling properties that
          // are not elements. Leading to the wrong attribution on the server. We could fix
          // that if we switch to a proper stack instead of resolveModel's recursive walk.
          // Attribution on the client is still correct since it has a pop.
        }

        const newChild = renderElement(
          request,
          task,
          element.type,
          // $FlowFixMe[incompatible-call] the key of an element is null | string | ReactOptimisticKey
          element.key,
          ref,
          props,
          __DEV__ ? element._store.validated : 0,
        );
        if (
          typeof newChild === 'object' &&
          newChild !== null &&
          elementEntry !== null
        ) {
          // If this element renders another object, we can now refer to that object through
          // the same location as this element.
          if (!writtenObjects.has(newChild)) {
            writtenObjects.set(newChild, elementEntry);
          }
        }
        return newChild;
      }
      case REACT_LAZY_TYPE: {
        if (serializedSize > MAX_ROW_SIZE) {
          return deferTask(request, task);
        }

        // Reset the task's thenable state before continuing. If there was one, it was
        // from suspending the lazy before.
        task.thenableState = null;
        finishUsingHooksForComponent();

        const lazy: LazyComponent<any, any> = value as any;
        let resolvedModel;
        if (__DEV__) {
          resolvedModel = callLazyInitInDEV(lazy);
        } else {
          const payload = lazy._payload;
          const init = lazy._init;
          resolvedModel = init(payload);
        }
        if (request.status === ABORTING) {
          // lazy initializers are user code and could abort during render
          // we don't wan to return any value resolved from the lazy initializer
          // if it aborts so we interrupt rendering here
          // eslint-disable-next-line no-throw-literal
          throw null;
        }
        if (__DEV__) {
          const debugInfo: ?ReactDebugInfo = lazy._debugInfo;
          if (debugInfo) {
            // If this came from Flight, forward any debug info into this new row.
            if (!canEmitDebugInfo) {
              // We don't have a chunk to assign debug info. We need to outline this
              // component to assign it an ID.
              return outlineTask(request, task);
            } else {
              // Forward any debug info we have the first time we see it.
              // We do this after init so that we have received all the debug info
              // from the server by the time we emit it.
              forwardDebugInfo(request, task, debugInfo);
            }
          }
        }
        return renderModelDestructive(
          request,
          task,
          parent,
          parentPropertyName,
          resolvedModel,
        );
      }
      case REACT_LEDGER_DATA_TYPE: {
        if (enableFlightLedgers) {
          return outlineLedgerData(request, task, value as any);
        }
        break;
      }
      // Handle ledger totals before the generic thenable path, which would
      // try to unwrap them on the server.
      case REACT_LEDGER_TOTAL_TYPE: {
        if (enableFlightLedgers) {
          return serializeLedgerTotal(request, value as any);
        }
        break;
      }
      case REACT_LEGACY_ELEMENT_TYPE: {
        throw new Error(
          'A React Element from an older version of React was rendered. ' +
            'This is not supported. It can happen if:\n' +
            '- Multiple copies of the "react" package is used.\n' +
            '- A library pre-bundled an old copy of "react" or "react/jsx-runtime".\n' +
            '- A compiler tries to "inline" JSX instead of using the runtime.',
        );
      }
    }

    if (isClientReference(value)) {
      return serializeClientReference(
        request,
        parent,
        parentPropertyName,
        value as any,
      );
    }

    if (enableFlightObjectReferences && isServerReference(value)) {
      // An object registered as a Server Reference. This must be checked
      // before the thenable case below so that a reference that happens to
      // be a Promise is serialized by reference instead of being awaited.
      return serializeServerReference(request, value as any);
    }

    if (request.temporaryReferences !== undefined) {
      const tempRef = resolveTemporaryReference(
        request.temporaryReferences,
        value,
      );
      if (tempRef !== undefined) {
        return serializeTemporaryReference(request, tempRef);
      }
    }

    if (enableTaint) {
      throwIfTaintedObject(value);
    }

    const writtenObjects = request.writtenObjects;
    const existingEntry = writtenObjects.get(value);
    // $FlowFixMe[method-unbinding]
    if (typeof value.then === 'function') {
      // A weak-pending thenable may never emit, so its reference is marked
      // on the wire ($w instead of $@). That way the client knows to leave
      // it forever pending, instead of erroring it, if the stream closes
      // first.
      if (existingEntry !== undefined) {
        if (task.keyPath !== null || task.implicitSlot) {
          // If we're in some kind of context we can't reuse the result of this render or
          // previous renders of this element. We only reuse Promises if they're not wrapped
          // by another Server Component.
          const promiseId = serializeThenable(request, task, value as any);
          return enableFlightWeakThenables &&
            (value as any).status === 'pending_weak'
            ? serializeWeakPromiseID(promiseId)
            : serializePromiseID(promiseId);
        } else if (modelRoot === value) {
          // This is the ID we're currently emitting so we need to write it
          // once but if we discover it again, we refer to it by id.
          modelRoot = null;
        } else {
          // We've seen this promise before, so we can just refer to the same result.
          if (enableFlightLedgers) {
            recordUnitReference(resolveRunningUnit(), existingEntry.id);
          }
          return existingEntry.reference;
        }
      }
      // We assume that any object with a .then property is a "Thenable" type,
      // or a Promise type. Either of which can be represented by a Promise.
      const promiseId = serializeThenable(request, task, value as any);
      const promiseReference =
        enableFlightWeakThenables && (value as any).status === 'pending_weak'
          ? serializeWeakPromiseID(promiseId)
          : serializePromiseID(promiseId);
      if (task.keyPath === null && !task.implicitSlot) {
        // What this row resolves to depends on the context it was written in,
        // so it is only remembered when there is none. This is the same rule
        // as for an element.
        writeToDedupeMap(request, value, promiseId, promiseReference);
      }
      return promiseReference;
    }

    if (task.keyPath !== null && isFragmentLike(value)) {
      // A keyed Server Component that renders an array is written as a
      // Fragment with that key around the array. A reference to the array has
      // no key, so it can't be written in place of the Fragment, and the
      // place of the Fragment is not the place of the array. The children of
      // the Fragment are written without the context, and that is where the
      // array is referred to or remembered.
    } else if (
      existingEntry !== undefined &&
      (existingEntry.id >= 0 ||
        tryReferToStreamItemEntry(request, task, existingEntry, value))
    ) {
      if (modelRoot === value) {
        if (
          // A negative id means this is the stream item that is being written.
          existingEntry.id >= 0 &&
          existingEntry.reference !== serializeByValueID(task.id)
        ) {
          // Turns out that we already have this root at a different reference.
          // Use that after all.
          if (enableFlightLedgers) {
            recordUnitReference(resolveRunningUnit(), existingEntry.id);
          }
          return existingEntry.reference;
        }
        // This is the ID we're currently emitting so we need to write it
        // once but if we discover it again, we refer to it by id.
        modelRoot = null;
      } else {
        // We've already emitted this as an outlined object, so we can
        // just refer to that by its existing ID.
        // An entry that is only reserved for a stream item has no unit of
        // its own. The item is written by its stream's task.
        if (enableFlightLedgers && existingEntry.id >= 0) {
          recordUnitReference(resolveRunningUnit(), existingEntry.id);
        }
        return existingEntry.reference;
      }
    } else {
      const parentEntry = writtenObjects.get(parent);
      if (parentEntry !== undefined) {
        // If the parent has a reference, we can refer to this object indirectly
        // through the property name inside that parent.
        let propertyName = escapePathSegment(parentPropertyName);
        if (isArray(parent) && parent[0] === REACT_ELEMENT_TYPE) {
          // For elements, we've converted it to an array but we'll have converted
          // it back to an element before we read the references so the property
          // needs to be aliased.
          switch (parentPropertyName) {
            case '1':
              propertyName = 'type';
              break;
            case '2':
              propertyName = 'key';
              break;
            case '3':
              propertyName = 'props';
              break;
            case '4':
              propertyName = '_owner';
              break;
          }
        }
        writeToDedupeMap(
          request,
          value,
          parentEntry.id,
          parentEntry.reference + ':' + propertyName,
        );
      }
    }

    if (isArray(value)) {
      return renderFragment(request, task, value);
    }

    if (value instanceof Map) {
      return serializeMap(request, value);
    }
    if (value instanceof Set) {
      return serializeSet(request, value);
    }
    // TODO: FormData is not available in old Node. Remove the typeof later.
    if (typeof FormData === 'function' && value instanceof FormData) {
      return serializeFormData(request, value);
    }
    if (value instanceof Error) {
      return serializeErrorValue(request, value);
    }
    if (value instanceof ArrayBuffer) {
      return serializeTypedArray(request, 'A', new Uint8Array(value), value);
    }
    if (value instanceof Int8Array) {
      // char
      return serializeTypedArray(request, 'O', value, value);
    }
    if (value instanceof Uint8Array) {
      // unsigned char
      return serializeTypedArray(request, 'o', value, value);
    }
    if (value instanceof Uint8ClampedArray) {
      // unsigned clamped char
      return serializeTypedArray(request, 'U', value, value);
    }
    if (value instanceof Int16Array) {
      // sort
      return serializeTypedArray(request, 'S', value, value);
    }
    if (value instanceof Uint16Array) {
      // unsigned short
      return serializeTypedArray(request, 's', value, value);
    }
    if (value instanceof Int32Array) {
      // long
      return serializeTypedArray(request, 'L', value, value);
    }
    if (value instanceof Uint32Array) {
      // unsigned long
      return serializeTypedArray(request, 'l', value, value);
    }
    if (value instanceof Float32Array) {
      // float
      return serializeTypedArray(request, 'G', value, value);
    }
    if (value instanceof Float64Array) {
      // double
      return serializeTypedArray(request, 'g', value, value);
    }
    if (value instanceof BigInt64Array) {
      // number
      return serializeTypedArray(request, 'M', value, value);
    }
    if (value instanceof BigUint64Array) {
      // unsigned number
      // We use "m" instead of "n" since JSON can start with "null"
      return serializeTypedArray(request, 'm', value, value);
    }
    if (value instanceof DataView) {
      return serializeTypedArray(request, 'V', value, value);
    }
    // TODO: Blob is not available in old Node. Remove the typeof check later.
    if (typeof Blob === 'function' && value instanceof Blob) {
      return serializeBlob(request, value);
    }

    const iteratorFn = getIteratorFn(value);
    if (iteratorFn) {
      // TODO: Should we serialize the return value as well like we do for AsyncIterables?
      const iterator = iteratorFn.call(value);
      if (iterator === value) {
        // Iterator, not Iterable
        return serializeIterator(request, iterator as any);
      }
      return renderFragment(request, task, Array.from(iterator as any));
    }

    // TODO: Blob is not available in old Node. Remove the typeof check later.
    if (
      typeof ReadableStream === 'function' &&
      value instanceof ReadableStream
    ) {
      return serializeReadableStream(request, task, value);
    }
    const getAsyncIterator: void | (() => $AsyncIterator<any, any, any>) = (
      value as any
    )[ASYNC_ITERATOR];
    if (typeof getAsyncIterator === 'function') {
      // We treat AsyncIterables as a Fragment and as such we might need to key them.
      return renderAsyncFragment(request, task, value as any, getAsyncIterator);
    }

    // We put the Date check low b/c most of the time Date's will already have been serialized
    // before we process it in this function but when rendering a Date() as a top level it can
    // end up being a Date instance here. This is rare so we deprioritize it by putting it deep
    // in this function
    if (value instanceof Date) {
      return serializeDate(value);
    }

    // Verify that this is a simple plain object.
    const proto = getPrototypeOf(value);
    if (
      proto !== ObjectPrototype &&
      (proto === null || getPrototypeOf(proto) !== null)
    ) {
      throw new Error(
        'Only plain objects, and a few built-ins, can be passed to Client Components ' +
          'from Server Components. Classes or null prototypes are not supported.' +
          describeObjectForErrorMessage(parent, parentPropertyName),
      );
    }
    if (__DEV__) {
      if (objectName(value) !== 'Object') {
        callWithDebugContextInDEV(request, task, () => {
          console.error(
            'Only plain objects can be passed to Client Components from Server Components. ' +
              '%s objects are not supported.%s',
            objectName(value),
            describeObjectForErrorMessage(parent, parentPropertyName),
          );
        });
      } else if (!isSimpleObject(value)) {
        callWithDebugContextInDEV(request, task, () => {
          console.error(
            'Only plain objects can be passed to Client Components from Server Components. ' +
              'Classes or other objects with methods are not supported.%s',
            describeObjectForErrorMessage(parent, parentPropertyName),
          );
        });
      } else if (Object.getOwnPropertySymbols) {
        const symbols = Object.getOwnPropertySymbols(value);
        if (symbols.length > 0) {
          callWithDebugContextInDEV(request, task, () => {
            console.error(
              'Only plain objects can be passed to Client Components from Server Components. ' +
                'Objects with symbol properties like %s are not supported.%s',
              symbols[0].description,
              describeObjectForErrorMessage(parent, parentPropertyName),
            );
          });
        }
      }
    }

    // $FlowFixMe[incompatible-type]
    return value;
  }

  if (typeof value === 'string') {
    if (enableTaint) {
      throwIfTaintedValue(value);
    }
    serializedSize += value.length;
    // TODO: Maybe too clever. If we support URL there's no similar trick.
    if (value[value.length - 1] === 'Z') {
      // Possibly a Date, whose toJSON automatically calls toISOString
      // $FlowFixMe[incompatible-use]
      const originalValue = parent[parentPropertyName];
      if (originalValue instanceof Date) {
        return serializeDateFromDateJSON(value);
      }
    }
    // $FlowFixMe[invalid-compare]
    const isLargeString = value.length >= 1024 && byteLengthOfChunk !== null;
    // Unpaired surrogates don't survive the UTF-8 encoding of a text chunk, so
    // those strings stay in the JSON payload where they can be escaped.
    if (isLargeString && isWellFormedString(value)) {
      // For large strings, we encode them outside the JSON payload so that we
      // don't have to double encode and double parse the strings. This can also
      // be more compact in case the string has a lot of escaped characters.
      return serializeLargeTextString(request, value);
    }
    return escapeStringValue(value);
  }

  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'number') {
    return serializeNumber(value);
  }

  if (typeof value === 'undefined') {
    return serializeUndefined();
  }

  if (typeof value === 'function') {
    if (isClientReference(value)) {
      return serializeClientReference(
        request,
        parent,
        parentPropertyName,
        value as any,
      );
    }
    if (isServerReference(value)) {
      return serializeServerReference(request, value as any);
    }
    if (request.temporaryReferences !== undefined) {
      const tempRef = resolveTemporaryReference(
        request.temporaryReferences,
        value,
      );
      if (tempRef !== undefined) {
        return serializeTemporaryReference(request, tempRef);
      }
    }

    if (enableTaint) {
      throwIfTaintedObject(value);
    }

    if (isOpaqueTemporaryReference(value)) {
      throw new Error(
        'Could not reference an opaque temporary reference. ' +
          'This is likely due to misconfiguring the temporaryReferences options ' +
          'on the server.',
      );
    } else if (/^on[A-Z]/.test(parentPropertyName)) {
      throw new Error(
        'Event handlers cannot be passed to Client Component props.' +
          describeObjectForErrorMessage(parent, parentPropertyName) +
          '\nIf you need interactivity, consider converting part of this to a Client Component.',
      );
    } else if (
      __DEV__ &&
      (jsxChildrenParents.has(parent) ||
        (jsxPropsParents.has(parent) && parentPropertyName === 'children'))
    ) {
      const componentName = value.displayName || value.name || 'Component';
      throw new Error(
        'Functions are not valid as a child of Client Components. This may happen if ' +
          'you return ' +
          componentName +
          ' instead of <' +
          componentName +
          ' /> from render. ' +
          'Or maybe you meant to call this function rather than return it.' +
          describeObjectForErrorMessage(parent, parentPropertyName),
      );
    } else {
      throw new Error(
        'Functions cannot be passed directly to Client Components ' +
          'unless you explicitly expose it by marking it with "use server". ' +
          'Or maybe you meant to call this function rather than return it.' +
          describeObjectForErrorMessage(parent, parentPropertyName),
      );
    }
  }

  if (typeof value === 'symbol') {
    const writtenSymbols = request.writtenSymbols;
    const existingId = writtenSymbols.get(value);
    if (existingId !== undefined) {
      return serializeByValueID(existingId);
    }
    // $FlowFixMe[incompatible-type] `description` might be undefined
    const name: string = value.description;

    if (Symbol.for(name) !== value) {
      throw new Error(
        'Only global symbols received from Symbol.for(...) can be passed to Client Components. ' +
          `The symbol Symbol.for(${
            // $FlowFixMe[incompatible-type] `description` might be undefined
            value.description
          }) cannot be found among global symbols.` +
          describeObjectForErrorMessage(parent, parentPropertyName),
      );
    }

    request.pendingChunks++;
    const symbolId = request.nextChunkId++;
    emitSymbolChunk(request, symbolId, name);
    writtenSymbols.set(value, symbolId);
    return serializeByValueID(symbolId);
  }

  if (typeof value === 'bigint') {
    if (enableTaint) {
      throwIfTaintedValue(value);
    }
    return serializeBigInt(value);
  }

  throw new Error(
    `Type ${typeof value} is not supported in Client Component props.` +
      describeObjectForErrorMessage(parent, parentPropertyName),
  );
}

function logRecoverableError(
  request: Request,
  error: mixed,
  task: Task | null, // DEV-only
): string {
  const prevRequest = currentRequest;
  const prevUnit = currentUnit;
  // We clear the request context so that console.logs inside the callback doesn't
  // get forwarded to the client.
  currentRequest = null;
  currentUnit = null;
  let errorDigest;
  try {
    const onError = request.onError;
    if (__DEV__ && task !== null) {
      // $FlowFixMe[constant-condition]
      if (supportsRequestStorage) {
        errorDigest = requestStorage.run(
          undefined,
          callWithDebugContextInDEV,
          request,
          task,
          onError,
          error,
        );
      } else {
        errorDigest = callWithDebugContextInDEV(request, task, onError, error);
      }
      // $FlowFixMe[constant-condition]
    } else if (supportsRequestStorage) {
      // Exit the request context while running callbacks.
      errorDigest = requestStorage.run(undefined, onError, error);
    } else {
      errorDigest = onError(error);
    }
  } finally {
    currentRequest = prevRequest;
    currentUnit = prevUnit;
  }
  if (errorDigest != null && typeof errorDigest !== 'string') {
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      `onError returned something with a type other than "string". onError should return a string and may return null or undefined but must not return anything else. It received something of type "${typeof errorDigest}" instead`,
    );
  }
  return errorDigest || '';
}

function fatalError(request: Request, error: mixed): void {
  const onFatalError = request.onFatalError;
  onFatalError(error);
  if (enableTaint) {
    cleanupTaintQueue(request);
  }
  // This is called outside error handling code such as if an error happens in React internals.
  if (request.destination !== null) {
    request.status = CLOSED;
    closeWithError(request.destination, error);
  } else {
    request.status = CLOSING;
    request.fatalError = error;
  }
  if (enableFlightTee) {
    const tee = request.tee;
    const teeDispatcher = request.teeDispatcher;
    if (tee !== null && teeDispatcher !== null) {
      request.tee = null;
      request.teeDispatcher = null;
      teeDispatcher.X(tee, error);
    }
  }
  const abortReason = new Error(
    'The render was aborted due to a fatal error.',
    {
      cause: error,
    },
  );
  request.cacheController.abort(abortReason);
}

function serializeErrorValue(request: Request, error: Error): string {
  if (__DEV__) {
    let name: string = 'Error';
    let message: string;
    let stack: ReactStackTrace;
    let env = (0, request.environmentName)();
    try {
      name = error.name;
      // eslint-disable-next-line react-internal/safe-string-coercion
      message = String(error.message);
      stack = filterStackTrace(request, parseStackTrace(error, 0));
      const errorEnv = (error as any).environmentName;
      if (typeof errorEnv === 'string') {
        // This probably came from another FlightClient as a pass through.
        // Keep the environment name.
        env = errorEnv;
      }
    } catch (x) {
      message = 'An error occurred but serializing the error message failed.';
      stack = [];
    }
    const errorInfo: ReactErrorInfoDev = {name, message, stack, env};
    if ('cause' in error) {
      const cause: ReactClientValue = error.cause as any;
      // The cause is written inside an array, so that it is written like any
      // other value. If it was written before, the array refers to it.
      const causeId = outlineModel(request, [cause]);
      errorInfo.cause = serializeByValueID(causeId) + ':0';
    }
    if (
      typeof AggregateError !== 'undefined' &&
      error instanceof AggregateError
    ) {
      const errors: ReactClientValue = error.errors as any;
      const errorsId = outlineModel(request, errors);
      errorInfo.errors = serializeByValueID(errorsId);
    }
    const id = outlineModel(request, errorInfo);
    return '$Z' + id.toString(16);
  } else {
    // In prod we don't emit any information about this Error object to avoid
    // unintentional leaks. Since this doesn't actually throw on the server
    // we don't go through onError and so don't register any digest neither.
    return '$Z';
  }
}

function serializeDebugErrorValue(
  request: Request,
  counter: {objectLimit: number},
  error: Error,
): string {
  if (__DEV__) {
    let name: string = 'Error';
    let message: string;
    let stack: ReactStackTrace;
    let env = (0, request.environmentName)();
    try {
      name = error.name;
      // eslint-disable-next-line react-internal/safe-string-coercion
      message = String(error.message);
      stack = filterStackTrace(request, parseStackTrace(error, 0));
      const errorEnv = (error as any).environmentName;
      if (typeof errorEnv === 'string') {
        // This probably came from another FlightClient as a pass through.
        // Keep the environment name.
        env = errorEnv;
      }
    } catch (x) {
      message = 'An error occurred but serializing the error message failed.';
      stack = [];
    }
    const errorInfo: ReactErrorInfoDev = {name, message, stack, env};
    if ('cause' in error) {
      counter.objectLimit--;
      const cause: ReactClientValue = error.cause as any;
      // See serializeErrorValue.
      const causeId = outlineDebugModel(request, counter, [cause]);
      errorInfo.cause = serializeByValueID(causeId) + ':0';
    }
    if (
      typeof AggregateError !== 'undefined' &&
      error instanceof AggregateError
    ) {
      counter.objectLimit--;
      const errors: ReactClientValue = error.errors as any;
      const errorsId = outlineDebugModel(request, counter, errors);
      errorInfo.errors = serializeByValueID(errorsId);
    }
    // +1 compared to the stack alone since errorInfo itself also counts
    // against the limit.
    const id = outlineDebugModel(
      request,
      {objectLimit: stack.length * 2 + 2},
      errorInfo,
    );
    return '$Z' + id.toString(16);
  } else {
    // In prod we don't emit any information about this Error object to avoid
    // unintentional leaks. Since this doesn't actually throw on the server
    // we don't go through onError and so don't register any digest neither.
    return '$Z';
  }
}

// Each queue has one function that queues a row on it, which also hands the
// row to the tee.

function queueRegularRow(request: Request, row: string): void {
  request.completedRegularChunks.push(stringToChunk(row));
  teeWireRow(request, row);
}

function queueImportRow(request: Request, row: string): void {
  request.completedImportChunks.push(stringToChunk(row));
  teeWireRow(request, row);
}

function queueErrorRow(request: Request, row: string): void {
  request.completedErrorChunks.push(stringToChunk(row));
  teeWireRow(request, row);
}

function queueDebugRow(request: Request, row: string): void {
  request.completedDebugChunks.push(stringToChunk(row));
  teeWireRow(request, row);
}

// Queues a row whose header and content are separate chunks, behind a
// NEXT_TWO_CHUNKS_ARE_ATOMIC sentinel, so that flushCompletedChunks writes the
// two together. Otherwise, if the destination's backpressure flips between
// the two writes, the content chunk would be stranded at the front of the
// queue and the next drain would emit Import or Hint chunks between the
// header and the content — and the Flight Client would frame those
// intervening bytes as this row's content.
function queueAtomicPair(
  request: Request,
  debug: boolean,
  headerChunk: Chunk,
  contentChunk: Chunk | BinaryChunk,
): void {
  if (__DEV__ && debug) {
    if (enableFlightTee) {
      request.completedDebugChunkPairs++;
    }
    request.completedDebugChunks.push(
      NEXT_TWO_CHUNKS_ARE_ATOMIC,
      headerChunk,
      contentChunk,
    );
  } else {
    if (enableFlightTee) {
      request.completedRegularChunkPairs++;
    }
    request.completedRegularChunks.push(
      NEXT_TWO_CHUNKS_ARE_ATOMIC,
      headerChunk,
      contentChunk,
    );
  }
}

function emitErrorChunk(
  request: Request,
  id: number,
  digest: string,
  error: mixed,
  debug: boolean, // DEV-only
  owner: ?ReactComponentInfo, // DEV-only
): void {
  let errorInfo: ReactErrorInfo;
  if (__DEV__) {
    let name: string = 'Error';
    let message: string;
    let stack: ReactStackTrace;
    let env = (0, request.environmentName)();
    let causeReference: null | string = null;
    let errorsReference: null | string = null;
    try {
      if (error instanceof Error) {
        name = error.name;
        // eslint-disable-next-line react-internal/safe-string-coercion
        message = String(error.message);
        stack = filterStackTrace(request, parseStackTrace(error, 0));
        const errorEnv = (error as any).environmentName;
        if (typeof errorEnv === 'string') {
          // This probably came from another FlightClient as a pass through.
          // Keep the environment name.
          env = errorEnv;
        }
        if ('cause' in error) {
          const cause: ReactClientValue = error.cause as any;
          const causeId = debug
            ? outlineDebugModel(request, {objectLimit: 5}, cause)
            : outlineModel(request, cause);
          causeReference = serializeByValueID(causeId);
        }
        if (
          typeof AggregateError !== 'undefined' &&
          error instanceof AggregateError
        ) {
          const errors: ReactClientValue = error.errors as any;
          const errorsId = debug
            ? outlineDebugModel(request, {objectLimit: 5}, errors)
            : outlineModel(request, errors);
          errorsReference = serializeByValueID(errorsId);
        }
      } else if (typeof error === 'object' && error !== null) {
        message = describeObjectForErrorMessage(error);
        stack = [];
      } else {
        // eslint-disable-next-line react-internal/safe-string-coercion
        message = String(error);
        stack = [];
      }
    } catch (x) {
      message = 'An error occurred but serializing the error message failed.';
      stack = [];
    }
    const ownerRef =
      owner == null ? null : outlineComponentInfo(request, owner);
    errorInfo = {digest, name, message, stack, env, owner: ownerRef};
    if (causeReference !== null) {
      (errorInfo as ReactErrorInfoDev).cause = causeReference;
    }
    if (errorsReference !== null) {
      (errorInfo as ReactErrorInfoDev).errors = errorsReference;
    }
  } else {
    errorInfo = {digest};
  }
  const row = serializeRowHeader('E', id) + stringify(errorInfo) + '\n';
  if (__DEV__ && debug) {
    queueDebugRow(request, row);
  } else {
    queueErrorRow(request, row);
  }
}

// Null on the debug channel, which can't reference rows in the main stream.
let importStringRequest: null | Request = null;

function importMetadataReplacer(key: string, value: mixed): mixed {
  if (typeof value === 'string') {
    const request = importStringRequest;
    if (request === null) {
      return escapeStringValue(value);
    }
    return serializeImportString(request, value);
  }
  return value;
}

function stringifyImportMetadataWithReplacer(
  request: Request,
  clientReferenceMetadata: ClientReferenceMetadata,
  debug: boolean,
): string {
  const prevRequest = importStringRequest;
  importStringRequest = __DEV__ && debug ? null : request;
  try {
    // $FlowFixMe[incompatible-type] stringify can return null
    return stringify(clientReferenceMetadata, importMetadataReplacer);
  } finally {
    importStringRequest = prevRequest;
  }
}

// Bundler metadata is two or three levels deep. The bound is only there so a
// cycle ends up in stringify itself, which throws its own error for it.
const MAX_IMPORT_METADATA_DEPTH = 16;

const NOT_PLAIN_IMPORT_METADATA = {};

// Copies the metadata with every string replaced by its serialized form, so
// that stringify can run without a replacer. Anything stringify would treat
// specially (toJSON, boxed primitives, class instances) makes this give up
// instead, because the copy would not reproduce that treatment.
function transformImportMetadata(
  request: Request,
  value: mixed,
  depth: number,
): mixed {
  switch (typeof value) {
    case 'string':
      return serializeImportString(request, value);
    case 'number':
    case 'boolean':
    case 'undefined':
      return value;
    case 'object': {
      if (value === null) {
        return null;
      }
      if (depth > MAX_IMPORT_METADATA_DEPTH) {
        return NOT_PLAIN_IMPORT_METADATA;
      }
      if (typeof (value as any).toJSON === 'function') {
        return NOT_PLAIN_IMPORT_METADATA;
      }
      if (isArray(value)) {
        const length = value.length;
        const copy: Array<mixed> = new Array(length);
        for (let i = 0; i < length; i++) {
          const element = value[i];
          if (typeof element === 'string') {
            copy[i] = serializeImportString(request, element);
            continue;
          }
          const child = transformImportMetadata(request, element, depth + 1);
          if (child === NOT_PLAIN_IMPORT_METADATA) {
            return NOT_PLAIN_IMPORT_METADATA;
          }
          copy[i] = child;
        }
        return copy;
      }
      const proto = getPrototypeOf(value);
      if (proto !== ObjectPrototype && proto !== null) {
        return NOT_PLAIN_IMPORT_METADATA;
      }
      const keys = Object.keys(value);
      const copy: {[string]: mixed} = {};
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (key in ObjectPrototype) {
          // The copy inherits from Object.prototype, so assigning this key would
          // hit an accessor like __proto__ or, if the prototype is frozen, throw.
          return NOT_PLAIN_IMPORT_METADATA;
        }
        const element = (value as any)[key];
        if (typeof element === 'string') {
          copy[key] = serializeImportString(request, element);
          continue;
        }
        const child = transformImportMetadata(request, element, depth + 1);
        if (child === NOT_PLAIN_IMPORT_METADATA) {
          return NOT_PLAIN_IMPORT_METADATA;
        }
        copy[key] = child;
      }
      return copy;
    }
    default:
      return NOT_PLAIN_IMPORT_METADATA;
  }
}

function stringifyImportMetadata(
  request: Request,
  clientReferenceMetadata: ClientReferenceMetadata,
  debug: boolean,
): string {
  if (!(__DEV__ && debug)) {
    const copy = transformImportMetadata(request, clientReferenceMetadata, 0);
    if (copy !== NOT_PLAIN_IMPORT_METADATA) {
      // $FlowFixMe[incompatible-type] stringify can return null
      return stringify(copy);
    }
  }
  return stringifyImportMetadataWithReplacer(
    request,
    clientReferenceMetadata,
    debug,
  );
}

function emitImportChunk(
  request: Request,
  id: number,
  json: string,
  debug: boolean,
): void {
  const row = serializeRowHeader('I', id) + json + '\n';
  if (__DEV__ && debug) {
    queueDebugRow(request, row);
  } else {
    queueImportRow(request, row);
  }
}

function emitHintChunk<Code: HintCode>(
  request: Request,
  code: Code,
  model: HintModel<Code>,
): void {
  const json: string = stringify(model);
  const row = ':H' + code + json + '\n';
  request.completedHintChunks.push(stringToChunk(row));
  teeWireRow(request, row);
}

function emitLedgerChunk(request: Request, row: string): void {
  request.completedLedgerChunks.push(stringToChunk(row));
  teeWireRow(request, row);
}

function ensureLedgerDeclared(
  request: Request,
  ledgers: RequestLedgers,
  type: Ledger<empty>,
): number {
  let declarations = ledgers.declarations;
  if (declarations === null) {
    ledgers.declarations = declarations = new Map();
  }
  let id = declarations.get(type);
  if (id === undefined) {
    id = request.nextChunkId++;
    declarations.set(type, id);
    emitLedgerChunk(request, serializeRowHeader('K', id) + type.kind + '\n');
  }
  return id;
}

// Declare totals before the model or unit rows that refer to them.
function declareLedgerTotal(
  request: Request,
  ledgers: RequestLedgers,
  type: Ledger<empty>,
): number {
  const typeId = ensureLedgerDeclared(request, ledgers, type);
  const id = request.nextChunkId++;
  emitLedgerChunk(
    request,
    serializeRowHeader('Y', id) + typeId.toString(16) + '\n',
  );
  return id;
}

function ensureLedgerTotalDeclared(
  request: Request,
  ledgers: RequestLedgers,
  total: LedgerTotal,
): number {
  // $FlowFixMe[constant-condition]
  if (!supportsRequestStorage) {
    throw new Error(
      'Cannot render captured ledgers because this Server Components ' +
        'renderer has no async context. Use a Node or Edge Server ' +
        'Components entry point.',
    );
  }
  let declarations = ledgers.declarations;
  if (declarations === null) {
    ledgers.declarations = declarations = new Map();
  }
  let id = declarations.get(total);
  if (id === undefined) {
    id = declareLedgerTotal(request, ledgers, total.type);
    declarations.set(total, id);
  }
  return id;
}

// Use the model's scalar encoding so values like undefined and NaN survive
// serialization.
function serializeLedgerEntry(entry: mixed): LedgerEntryWireForm {
  switch (typeof entry) {
    case 'string':
      if (enableTaint) {
        throwIfTaintedValue(entry);
      }
      return escapeStringValue(entry);
    case 'number':
      return serializeNumber(entry);
    case 'bigint':
      if (enableTaint) {
        throwIfTaintedValue(entry);
      }
      return serializeBigInt(entry);
    case 'symbol': {
      const name = Symbol.keyFor(entry);
      if (name != null) {
        return serializeSymbolReference(name);
      }
    }
    // Fallthrough
    case 'undefined':
      return serializeUndefined();
    case 'boolean':
      return entry;
    default:
      return null;
  }
}

function emitUnitDeclaration(request: Request, unit: Unit): void {
  unit.declared = true;
  const creator = unit.creator;
  let totalIds = '';
  const totals = unit.totals;
  if (totals !== null) {
    for (let i = 0; i < totals.length; i++) {
      totalIds += ',"' + totals[i].toString(16) + '"';
    }
  }
  emitLedgerChunk(
    request,
    serializeRowHeader('Q', unit.id) +
      (creator === null ? '[null,[' : '["' + creator.id.toString(16) + '",[') +
      totalIds.slice(1) +
      ']]\n',
  );
}

// Declare ancestors even when they have no writes: the client needs their
// child links to collect writes downward from each capture. Declare ancestors
// first so each unit can be linked to its creator as it arrives.
function declareUnit(request: Request, unit: Unit): void {
  if (unit.declared) {
    return;
  }
  const undeclared: Array<Unit> = [unit];
  let ancestor = unit.creator;
  while (ancestor !== null && !ancestor.declared) {
    undeclared.push(ancestor);
    ancestor = ancestor.creator;
  }
  for (let i = undeclared.length - 1; i >= 0; i--) {
    emitUnitDeclaration(request, undeclared[i]);
  }
}

function emitLedgerDeltas(
  request: Request,
  ledgers: RequestLedgers,
  unit: Unit,
  dirtyDeltas: Map<Ledger<empty>, LedgerCell>,
): void {
  dirtyDeltas.forEach((cell, type) => {
    let delta: LedgerDelta;
    switch (cell.kind) {
      case BIT_LEDGER:
        delta = 1;
        break;
      case MASK_LEDGER:
        delta = serializeNumber(cell.state);
        break;
      case MIN_LEDGER:
      case MAX_LEDGER: {
        const state = cell.state;
        if (state === null) {
          // A cell is created by its first entry, so Min and Max cells cannot
          // be empty when emitted. This check only refines the state type.
          return;
        }
        delta = serializeNumber(state);
        break;
      }
      default: {
        const entries: Array<LedgerEntryWireForm> = [];
        cell.state.forEach(entry => {
          entries.push(serializeLedgerEntry(entry));
        });
        delta = entries;
      }
    }
    const typeId = ensureLedgerDeclared(request, ledgers, type);
    const row: LedgerDeltaRow = [typeId.toString(16), delta];
    emitLedgerChunk(
      request,
      serializeRowHeader('Z', unit.id) + stringify(row) + '\n',
    );
  });
}

function emitUnitReferences(
  request: Request,
  unit: Unit,
  pending: number | Set<number>,
): void {
  let references;
  if (typeof pending === 'number') {
    references = '"' + pending.toString(16) + '"';
  } else {
    references = '';
    pending.forEach(row => {
      references += ',"' + row.toString(16) + '"';
    });
    references = references.slice(1);
  }
  emitLedgerChunk(
    request,
    serializeRowHeader('F', unit.id) + '[' + references + ']\n',
  );
}

// A destination can skip intermediate source updates. Joining the current
// reduction accounts for them; emitted only suppresses redundant wire entries.
function completeForwardedLedgerTotal(forwarded: ForwardedTotal): void {
  const source = forwarded.source;
  const reduced = readLedgerTotal(source);
  const carrier = forwarded.carrier;
  const emitted = forwarded.emitted;
  switch (reduced.kind) {
    case BIT_LEDGER:
      if (reduced.state && accumulateLedgerEntry(emitted, true)) {
        writeLedgerEntry(carrier, source.type, true);
      }
      break;
    case MASK_LEDGER:
      if (accumulateLedgerEntry(emitted, reduced.state)) {
        writeLedgerEntry(carrier, source.type, reduced.state);
      }
      break;
    case MIN_LEDGER:
    case MAX_LEDGER: {
      const state = reduced.state;
      if (state !== null && accumulateLedgerEntry(emitted, state)) {
        writeLedgerEntry(carrier, source.type, state);
      }
      break;
    }
    default: {
      // Set entries are only ever appended, so resume after the last one this
      // destination emitted instead of scanning the whole total each time.
      let entries = source.entries;
      if (entries === null) {
        source.entries = entries = Array.from(reduced.state);
      }
      // These writes accumulate in the carrier's dirty cell. Completion emits
      // all new Set entries together in one Ledger row.
      for (let i = forwarded.emittedEntries; i < entries.length; i++) {
        writeLedgerEntry(carrier, source.type, entries[i]);
      }
      forwarded.emittedEntries = entries.length;
    }
  }
}

function completeLedgerWork(request: Request): void {
  // Prepare Ledger chunks alongside newly completed model output. This runs
  // once at the end of each render phase, instead of upon each addToLedger
  // call, so we can batch multiple ledger writes together.
  const ledgers = request.ledgers;
  if (ledgers === null) {
    return;
  }
  if (ledgers.declarations === null) {
    // Wait until a capture is used before sending ledger records. Earlier work
    // may still be reused by a capture that is rendered later.
    return;
  }
  const forwardedTotals = ledgers.forwardedTotals;
  if (forwardedTotals !== null) {
    let pending = 0;
    for (let i = 0; i < forwardedTotals.length; i++) {
      const forwarded = forwardedTotals[i];
      completeForwardedLedgerTotal(forwarded);
      if (forwarded.source.graph !== null) {
        forwardedTotals[pending++] = forwarded;
      }
    }
    forwardedTotals.length = pending;
    if (pending === 0) {
      ledgers.forwardedTotals = null;
    }
  }
  const dirtyUnits = ledgers.dirtyUnits;
  try {
    for (let i = 0; i < dirtyUnits.length; i++) {
      const unit = dirtyUnits[i];
      declareUnit(request, unit);
      const dirtyDeltas = unit.dirtyDeltas;
      if (dirtyDeltas !== null) {
        emitLedgerDeltas(request, ledgers, unit, dirtyDeltas);
        unit.dirtyDeltas = null;
      }
      const dirtyReferences = unit.dirtyReferences;
      if (dirtyReferences !== null) {
        emitUnitReferences(request, unit, dirtyReferences);
        unit.dirtyReferences = null;
      }
    }
  } catch (error) {
    // A forwarded entry, or a value tainted after it was written. Completion
    // runs outside any task, and many of its callers can't handle a throw, so
    // fail the request here.
    dirtyUnits.length = 0;
    logRecoverableError(request, error, null);
    fatalError(request, error);
    return;
  }
  dirtyUnits.length = 0;
}

function serializeLedgerTotal(
  request: Request,
  total: LedgerTotal | DecodedLedgerTotal,
): ReactJSONValue {
  if (enableTaint) {
    // Totals are serialized before the model path's object taint check.
    throwIfTaintedObject(total);
  }
  // Decoded totals forward work from their source response. Fresh handles
  // describe a capture in this response, even if another response used them.
  const decoded: DecodedLedgerTotal = total as any;
  const source = decoded.total;
  if (source === undefined) {
    const ledgers = ensureRequestLedgers(request);
    const id = ensureLedgerTotalDeclared(request, ledgers, total as any);
    return '$y' + id.toString(16);
  }
  // A render may have assigned the object a model location already. Only
  // reuse an established Ledger reference here.
  const existing = request.writtenObjects.get(decoded);
  if (existing !== undefined && existing.reference[1] === 'y') {
    return existing.reference;
  }
  // Forward it as a total of this request, carried by one rowless unit.
  const ledgers = ensureRequestLedgers(request);
  let forwardedTotals = ledgers.forwardedTotals;
  if (forwardedTotals === null) {
    ledgers.forwardedTotals = forwardedTotals = [];
  }
  const id = declareLedgerTotal(request, ledgers, source.type);
  const unit = createUnit(
    request,
    currentUnitForRequest(request),
    request.nextChunkId++,
  );
  unit.totals = [id];
  declareUnit(request, unit);
  forwardedTotals.push({
    source,
    carrier: unit,
    emitted: createLedgerCell(source.type),
    emittedEntries: 0,
  });
  const reference = '$y' + id.toString(16);
  // Keep identity after the source closes and active forwarding is discarded.
  writeToDedupeMap(request, decoded, unit.id, reference);
  return reference;
}

function emitSymbolChunk(request: Request, id: number, name: string): void {
  const symbolReference = serializeSymbolReference(name);
  queueImportRow(request, encodeReferenceRow(id, symbolReference));
}

function emitModelChunk(request: Request, id: number, json: string): void {
  teeWireRow(request, pushModelChunk(request, id, json));
}

// Queues a model row without handing it to the tee, for a row the tee already
// has by value. Returns the row.
function pushModelChunk(request: Request, id: number, json: string): string {
  const row = id.toString(16) + ':' + json + '\n';
  request.completedRegularChunks.push(stringToChunk(row));
  return row;
}

function emitDebugHaltChunk(request: Request, id: number): void {
  if (!__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'emitDebugHaltChunk should never be called in production mode. This is a bug in React.',
    );
  }
  // This emits a marker that this row will never complete and should intentionally never resolve
  // even when the client stream is closed. We use just the lack of data to indicate this.
  queueDebugRow(request, id.toString(16) + ':\n');
}

function emitDebugChunk(
  request: Request,
  id: number,
  debugInfo: ReactDebugInfoEntry,
): void {
  if (!__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'emitDebugChunk should never be called in production mode. This is a bug in React.',
    );
  }

  const json: string = serializeDebugModel(request, 500, debugInfo);
  if (request.debugDestination !== null) {
    if (json[0] === '"' && json[1] === '$') {
      // This is already an outlined reference so we can just emit it directly,
      // without an unnecessary indirection.
      const row = serializeRowHeader('D', id) + json + '\n';
      queueRegularRow(request, row);
    } else {
      // Outline the debug information to the debug channel.
      const outlinedId = request.nextChunkId++;
      const debugRow = outlinedId.toString(16) + ':' + json + '\n';
      request.pendingDebugChunks++;
      queueDebugRow(request, debugRow);
      const row =
        serializeRowHeader('D', id) + '"$' + outlinedId.toString(16) + '"\n';
      queueRegularRow(request, row);
    }
  } else {
    const row = serializeRowHeader('D', id) + json + '\n';
    queueRegularRow(request, row);
  }
}

function outlineComponentInfo(
  request: Request,
  componentInfo: ReactComponentInfo,
): string {
  if (!__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'outlineComponentInfo should never be called in production mode. This is a bug in React.',
    );
  }

  const existingRef = request.writtenDebugObjects.get(componentInfo);
  if (existingRef !== undefined) {
    // Already written
    return existingRef;
  }

  if (componentInfo.owner != null) {
    // Ensure the owner is already outlined.
    outlineComponentInfo(request, componentInfo.owner);
  }

  // Limit the number of objects we write to prevent emitting giant props objects.
  let objectLimit = 10;
  if (componentInfo.stack != null) {
    // Ensure we have enough object limit to encode the stack trace.
    objectLimit += componentInfo.stack.length;
  }

  // We use the console encoding so that we can dedupe objects but don't necessarily
  // use the full serialization that requires a task.
  const counter = {objectLimit};

  // We can't serialize the ConsoleTask/Error objects so we need to omit them before serializing.
  const componentDebugInfo: Omit<
    ReactComponentInfo,
    'debugTask' | 'debugStack',
  > = {
    name: componentInfo.name,
    key: componentInfo.key,
  };
  if (componentInfo.env != null) {
    // $FlowFixMe[cannot-write]
    componentDebugInfo.env = componentInfo.env;
  }
  if (componentInfo.owner != null) {
    // $FlowFixMe[cannot-write]
    componentDebugInfo.owner = componentInfo.owner;
  }
  if (componentInfo.stack == null && componentInfo.debugStack != null) {
    // If we have a debugStack but no parsed stack we should parse it.
    // $FlowFixMe[cannot-write]
    componentDebugInfo.stack = filterStackTrace(
      request,
      parseStackTrace(componentInfo.debugStack, 1),
    );
  } else if (componentInfo.stack != null) {
    // $FlowFixMe[cannot-write]
    componentDebugInfo.stack = componentInfo.stack;
  }
  // Ensure we serialize props after the stack to favor the stack being complete.
  // $FlowFixMe[cannot-write]
  componentDebugInfo.props = componentInfo.props;

  const id = outlineDebugModel(request, counter, componentDebugInfo);
  const ref = serializeByValueID(id);
  request.writtenDebugObjects.set(componentInfo, ref);
  // We also store this in the main dedupe set so that it can be referenced by inline React Elements.
  writeToDedupeMap(request, componentInfo, id, ref);
  return ref;
}

function emitIOInfoChunk(
  request: Request,
  id: number,
  name: string,
  start: number,
  end: number,
  value: ?Promise<mixed>,
  env: ?string,
  owner: ?ReactComponentInfo,
  stack: ?ReactStackTrace,
): void {
  if (!__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'emitIOInfoChunk should never be called in production mode. This is a bug in React.',
    );
  }

  let objectLimit = 10;
  if (stack) {
    objectLimit += stack.length;
  }

  const relativeStartTimestamp = start - request.timeOrigin;
  const relativeEndTimestamp = end - request.timeOrigin;
  const debugIOInfo: Omit<ReactIOInfo, 'debugTask' | 'debugStack'> = {
    name: name,
    start: relativeStartTimestamp,
    end: relativeEndTimestamp,
  };
  if (env != null) {
    // $FlowFixMe[cannot-write]
    debugIOInfo.env = env;
  }
  if (stack != null) {
    // $FlowFixMe[cannot-write]
    debugIOInfo.stack = stack;
  }
  if (owner != null) {
    // $FlowFixMe[cannot-write]
    debugIOInfo.owner = owner;
  }
  if (value !== undefined) {
    // $FlowFixMe[cannot-write]
    debugIOInfo.value = value;
  }
  const json: string = serializeDebugModel(request, objectLimit, debugIOInfo);
  queueDebugRow(request, id.toString(16) + ':J' + json + '\n');
}

function outlineIOInfo(request: Request, ioInfo: ReactIOInfo): void {
  if (request.writtenObjects.has(ioInfo)) {
    // Already written
    return;
  }
  // We can't serialize the ConsoleTask/Error objects so we need to omit them before serializing.
  request.pendingDebugChunks++;
  const id = request.nextChunkId++;
  const owner = ioInfo.owner;
  // Ensure the owner is already outlined.
  if (owner != null) {
    outlineComponentInfo(request, owner);
  }
  let debugStack;
  if (ioInfo.stack == null && ioInfo.debugStack != null) {
    // If we have a debugStack but no parsed stack we should parse it.
    debugStack = filterStackTrace(
      request,
      parseStackTrace(ioInfo.debugStack, 1),
    );
  } else {
    debugStack = ioInfo.stack;
  }
  let env = ioInfo.env;
  if (env == null) {
    // If we're forwarding IO info from this environment, an empty env is effectively the "client" side.
    // The "client" from the perspective of our client will be this current environment.
    env = (0, request.environmentName)();
  }
  emitIOInfoChunk(
    request,
    id,
    ioInfo.name,
    ioInfo.start,
    ioInfo.end,
    ioInfo.value,
    env,
    owner,
    debugStack,
  );
  request.writtenDebugObjects.set(ioInfo, serializeByValueID(id));
}

function serializeIONode(
  request: Request,
  ioNode: IONode | PromiseNode | UnresolvedPromiseNode,
  promiseRef: null | WeakRef<Promise<mixed>>,
): string {
  const existingRef = request.writtenDebugObjects.get(ioNode);
  if (existingRef !== undefined) {
    // Already written
    return existingRef;
  }

  let stack = null;
  let name = '';
  if (ioNode.promise !== null) {
    // Pick an explicit name from the Promise itself if it exists.
    // Note that we don't use the promiseRef passed in since that's sometimes the awaiting Promise
    // which is the value observed but it's likely not the one with the name on it.
    const promise = ioNode.promise.deref();
    if (
      promise !== undefined &&
      // $FlowFixMe[prop-missing]
      typeof promise.displayName === 'string'
    ) {
      name = promise.displayName;
    }
  }
  if (ioNode.stack !== null) {
    // The stack can contain some leading internal frames for the construction of the promise that we skip.
    const fullStack = stripLeadingPromiseCreationFrames(ioNode.stack);
    stack = filterStackTrace(request, fullStack);
    if (name === '') {
      // If we didn't have an explicit name, try finding one from the stack.
      name = findCalledFunctionNameFromStackTrace(request, fullStack);
      // The name can include the object that this was called on but sometimes that's
      // just unnecessary context.
      if (name.startsWith('Window.')) {
        name = name.slice(7);
      } else if (name.startsWith('<anonymous>.')) {
        name = name.slice('<anonymous>.'.length);
      }
    }
  }
  const owner = ioNode.owner;
  // Ensure the owner is already outlined.
  if (owner != null) {
    outlineComponentInfo(request, owner);
  }

  let value: void | Promise<mixed> = undefined;
  if (promiseRef !== null) {
    value = promiseRef.deref();
  }

  // We log the environment at the time when we serialize the I/O node.
  // The environment name may have changed from when the I/O was actually started.
  const env = (0, request.environmentName)();

  const endTime =
    ioNode.tag === UNRESOLVED_PROMISE_NODE
      ? // Mark the end time as now. It's arbitrary since it's not resolved but this
        // marks when we called abort and therefore stopped trying.
        request.abortTime
      : ioNode.end;

  request.pendingDebugChunks++;
  const id = request.nextChunkId++;
  emitIOInfoChunk(
    request,
    id,
    name,
    ioNode.start,
    endTime,
    value,
    env,
    owner,
    stack,
  );
  const ref = serializeByValueID(id);
  request.writtenDebugObjects.set(ioNode, ref);
  return ref;
}

function emitTypedArrayChunk(
  request: Request,
  id: number,
  tag: string,
  typedArray: $ArrayBufferView,
  debug: boolean,
): void {
  // Read the view once. The taint check and the bytes both use this read, so
  // a `buffer` or `byteLength` getter can't answer differently for one of them.
  let view = new Uint8Array(
    typedArray.buffer,
    typedArray.byteOffset,
    typedArray.byteLength,
  );
  let copied = false;
  if (enableFlightTee && request.tee !== null) {
    // The tee reads the bytes now, but the destination reads them when they're
    // flushed, so write a copy to both. The render can't change the bytes in
    // between. The copy also fixes the length, which `view` tracks if
    // `byteLength` didn't answer with a number and the buffer is resizable.
    view = view.slice();
    copied = true;
  }
  if (enableTaint) {
    if (TaintRegistryByteLengths.has(view.byteLength)) {
      // If we have had any tainted values of this length, we check
      // to see if these bytes matches any entries in the registry. Check a
      // copy, and write the copy, so that nothing that runs after the check,
      // like an accessor on the buffer, can change the bytes.
      if (!copied) {
        view = view.slice();
      }
      const tainted = TaintRegistryValues.get(binaryToComparableString(view));
      if (tainted !== undefined) {
        throwTaintViolation(tainted.message);
      }
    }
  }
  if (debug) {
    request.pendingDebugChunks++;
  } else {
    request.pendingChunks++; // Extra chunk for the header.
  }
  // TODO: Convert to little endian if that's not the server default.
  const binaryChunk = typedArrayToBinaryChunk(view);
  const binaryLength = byteLengthOfBinaryChunk(binaryChunk);
  const row = id.toString(16) + ':' + tag + binaryLength.toString(16) + ',';
  const headerChunk = stringToChunk(row);
  queueAtomicPair(request, debug, headerChunk, binaryChunk);
  if (enableFlightTee) {
    const tee = request.tee;
    const teeDispatcher = request.teeDispatcher;
    if (tee !== null && teeDispatcher !== null) {
      teeDispatcher.y(tee, id, tag.charCodeAt(0), view);
    }
  }
}

function emitTextChunk(
  request: Request,
  id: number,
  text: string,
  debug: boolean,
): void {
  // $FlowFixMe[invalid-compare]
  if (byteLengthOfChunk === null) {
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'Existence of byteLengthOfChunk should have already been checked. This is a bug in React.',
    );
  }
  if (debug) {
    request.pendingDebugChunks++;
  } else {
    request.pendingChunks++; // Extra chunk for the header.
  }
  const textChunk = stringToChunk(text);
  const binaryLength = byteLengthOfChunk(textChunk);
  const row = id.toString(16) + ':T' + binaryLength.toString(16) + ',';
  const headerChunk = stringToChunk(row);
  queueAtomicPair(request, debug, headerChunk, textChunk);
  if (enableFlightTee) {
    const tee = request.tee;
    const teeDispatcher = request.teeDispatcher;
    if (tee !== null && teeDispatcher !== null) {
      teeDispatcher.t(tee, id, text);
    }
  }
}

function serializeEval(source: string): string {
  if (!__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'serializeEval should never be called in production mode. This is a bug in React.',
    );
  }
  return '$E' + source;
}

const CONSTRUCTOR_MARKER: symbol = __DEV__ ? Symbol() : (null as any);

let debugModelRoot: mixed = null;
let debugNoOutline: mixed = null;
// This is a forked version of renderModel which should never error, never suspend and is limited
// in the depth it can encode.
function renderDebugModel(
  request: Request,
  counter: {objectLimit: number},
  parent:
    | {+[propertyName: string | number]: ReactClientValue}
    | $ReadOnlyArray<ReactClientValue>,
  parentPropertyName: string,
  value: ReactClientValue,
): ReactJSONValue {
  if (value === null) {
    return null;
  }

  // Special Symbol, that's very common.
  if (value === REACT_ELEMENT_TYPE) {
    return '$';
  }

  if (typeof value === 'object') {
    if (enableFlightLedgers && value.$$typeof === REACT_LEDGER_TOTAL_TYPE) {
      // Totals can only be read after the response closes. Debug inspection
      // must not unwrap them or forward their effects into this response.
      return '$Y';
    }

    if (isClientReference(value)) {
      // We actually have this value on the client so we could import it.
      // This might be confusing though because on the Server it won't actually
      // be this value, so if you're debugging client references maybe you'd be
      // better with a place holder.
      return serializeDebugClientReference(
        request,
        parent,
        parentPropertyName,
        value as any,
      );
    }
    if (value.$$typeof === CONSTRUCTOR_MARKER) {
      const constructor: Function = (value as any).constructor;
      let ref = request.writtenDebugObjects.get(constructor);
      if (ref === undefined) {
        const id = outlineDebugModel(request, counter, constructor);
        ref = serializeByValueID(id);
      }
      return '$P' + ref.slice(1);
    }

    if (request.temporaryReferences !== undefined) {
      const tempRef = resolveTemporaryReference(
        request.temporaryReferences,
        value,
      );
      if (tempRef !== undefined) {
        return serializeTemporaryReference(request, tempRef);
      }
    }

    const writtenDebugObjects = request.writtenDebugObjects;
    const existingDebugReference = writtenDebugObjects.get(value);
    if (existingDebugReference !== undefined) {
      if (debugModelRoot === value) {
        // This is the ID we're currently emitting so we need to write it
        // once but if we discover it again, we refer to it by id.
        debugModelRoot = null;
      } else {
        // We've already emitted this as a debug object. We favor that version if available.
        return existingDebugReference;
      }
    } else {
      const parentReference = writtenDebugObjects.get(parent);
      if (parentReference !== undefined) {
        // If the parent has a reference, we can refer to this object indirectly
        // through the property name inside that parent.
        if (counter.objectLimit <= 0 && !doNotLimit.has(value)) {
          // If we are going to defer this, don't dedupe it since then we'd dedupe it to be
          // deferred in future reference.
          return serializeDeferredObject(request, value);
        }

        let propertyName = escapePathSegment(parentPropertyName);
        if (isArray(parent) && parent[0] === REACT_ELEMENT_TYPE) {
          // For elements, we've converted it to an array but we'll have converted
          // it back to an element before we read the references so the property
          // needs to be aliased.
          switch (parentPropertyName) {
            case '1':
              propertyName = 'type';
              break;
            case '2':
              propertyName = 'key';
              break;
            case '3':
              propertyName = 'props';
              break;
            case '4':
              propertyName = '_owner';
              break;
          }
        }
        writtenDebugObjects.set(value, parentReference + ':' + propertyName);
      } else if (debugNoOutline !== value) {
        // If this isn't the root object (like meta data) and we don't have an id for it, outline
        // it so that we can dedupe it by reference later.
        // $FlowFixMe[method-unbinding]
        if (typeof value.then === 'function') {
          // If this is a Promise we're going to assign it an external ID anyway which can be deduped.
          const thenable: Thenable<any> = value as any;
          return serializeDebugThenable(request, counter, thenable);
        } else {
          const outlinedId = outlineDebugModel(request, counter, value);
          return serializeByValueID(outlinedId);
        }
      }
    }

    const writtenObjects = request.writtenObjects;
    const existingEntry = writtenObjects.get(value);
    if (existingEntry !== undefined && existingEntry.id >= 0) {
      // We've already emitted this as a real object, so we can refer to that by its existing reference.
      // This might be slightly different serialization than what renderDebugModel would've produced.
      // Remember the reference we actually emit. Referring through the debug
      // parent instead would make later uses wait for that parent's other
      // dependencies, even when this value is already available.
      writtenDebugObjects.set(value, existingEntry.reference);
      return existingEntry.reference;
    }

    if (counter.objectLimit <= 0 && !doNotLimit.has(value)) {
      // We've reached our max number of objects to serialize across the wire so we serialize this
      // as a marker so that the client can error or lazy load this when accessed by the console.
      return serializeDeferredObject(request, value);
    }

    counter.objectLimit--;

    const deferredDebugObjects = request.deferredDebugObjects;
    if (deferredDebugObjects !== null) {
      const deferredId = deferredDebugObjects.existing.get(value);
      // We earlier deferred this same object. We're now going to eagerly emit it so let's emit it
      // at the same ID that we already used to refer to it.
      if (deferredId !== undefined) {
        deferredDebugObjects.existing.delete(value);
        deferredDebugObjects.retained.delete(deferredId);
        emitOutlinedDebugModelChunk(request, deferredId, counter, value);
        return serializeByValueID(deferredId);
      }
    }

    switch ((value as any).$$typeof) {
      case REACT_ELEMENT_TYPE: {
        const element: ReactElement = value as any;

        if (element._owner != null) {
          outlineComponentInfo(request, element._owner);
        }
        if (typeof element.type === 'object' && element.type !== null) {
          // If the type is an object it can get cut off which shouldn't happen here.
          doNotLimit.add(element.type);
        }
        if (typeof element.key === 'object' && element.key !== null) {
          // This should never happen but just in case.
          doNotLimit.add(element.key);
        }
        doNotLimit.add(element.props);
        if (element._owner !== null) {
          doNotLimit.add(element._owner);
        }

        let debugStack: null | ReactStackTrace = null;
        if (element._debugStack != null) {
          // Outline the debug stack so that it doesn't get cut off.
          debugStack = filterStackTrace(
            request,
            parseStackTrace(element._debugStack, 1),
          );
          doNotLimit.add(debugStack);
          for (let i = 0; i < debugStack.length; i++) {
            doNotLimit.add(debugStack[i]);
          }
        }
        return [
          REACT_ELEMENT_TYPE,
          element.type,
          element.key,
          element.props,
          element._owner,
          debugStack,
          element._store.validated,
        ];
      }
      case REACT_LAZY_TYPE: {
        // To avoid actually initializing a lazy causing a side-effect, we make
        // some assumptions about the structure of the payload even though
        // that's not really part of the contract. In practice, this is really
        // just coming from React.lazy helper or Flight.
        const lazy: LazyComponent<any, any> = value as any;
        const payload = lazy._payload;

        if (payload !== null && typeof payload === 'object') {
          // React.lazy constructor
          switch (payload._status) {
            case -1 /* Uninitialized */:
            case 0 /* Pending */:
              break;
            case 1 /* Resolved */: {
              const id = outlineDebugModel(request, counter, payload._result);
              return serializeLazyID(id);
            }
            case 2 /* Rejected */: {
              // We don't log these errors since they didn't actually throw into
              // Flight.
              const digest = '';
              const id = request.nextChunkId++;
              emitErrorChunk(request, id, digest, payload._result, true, null);
              return serializeLazyID(id);
            }
          }

          // React Flight
          switch (payload.status) {
            case 'pending':
            case 'blocked':
            case 'resolved_model':
              // The value is an uninitialized model from the Flight client.
              // It's not very useful to emit that.
              break;
            case 'resolved_module':
              // The value is client reference metadata from the Flight client.
              // It's likely for SSR, so we choose not to emit it.
              break;
            case 'fulfilled': {
              const id = outlineDebugModel(request, counter, payload.value);
              return serializeLazyID(id);
            }
            case 'rejected': {
              // We don't log these errors since they didn't actually throw into
              // Flight.
              const digest = '';
              const id = request.nextChunkId++;
              emitErrorChunk(request, id, digest, payload.reason, true, null);
              return serializeLazyID(id);
            }
          }
        }

        // We couldn't emit a resolved or rejected value synchronously. For now,
        // we emit this as a halted chunk. TODO: We could maybe also handle
        // pending lazy debug models like we do in serializeDebugThenable,
        // if/when we determine that it's worth the added complexity.
        request.pendingDebugChunks++;
        const id = request.nextChunkId++;
        emitDebugHaltChunk(request, id);
        return serializeLazyID(id);
      }
    }

    // $FlowFixMe[method-unbinding]
    if (typeof value.then === 'function') {
      const thenable: Thenable<any> = value as any;
      return serializeDebugThenable(request, counter, thenable);
    }

    if (isArray(value)) {
      if (value.length > 200 && !doNotLimit.has(value)) {
        // Defer large arrays. They're heavy to serialize.
        // TODO: Consider doing the same for objects with many properties too.
        return serializeDeferredObject(request, value);
      }
      return value;
    }

    if (value instanceof Date) {
      return serializeDate(value);
    }
    if (value instanceof Map) {
      return serializeDebugMap(request, counter, value);
    }
    if (value instanceof Set) {
      return serializeDebugSet(request, counter, value);
    }
    // TODO: FormData is not available in old Node. Remove the typeof later.
    if (typeof FormData === 'function' && value instanceof FormData) {
      return serializeDebugFormData(request, value);
    }
    if (value instanceof Error) {
      return serializeDebugErrorValue(request, counter, value);
    }
    if (value instanceof ArrayBuffer) {
      return serializeDebugTypedArray(request, 'A', new Uint8Array(value));
    }
    if (value instanceof Int8Array) {
      // char
      return serializeDebugTypedArray(request, 'O', value);
    }
    if (value instanceof Uint8Array) {
      // unsigned char
      return serializeDebugTypedArray(request, 'o', value);
    }
    if (value instanceof Uint8ClampedArray) {
      // unsigned clamped char
      return serializeDebugTypedArray(request, 'U', value);
    }
    if (value instanceof Int16Array) {
      // sort
      return serializeDebugTypedArray(request, 'S', value);
    }
    if (value instanceof Uint16Array) {
      // unsigned short
      return serializeDebugTypedArray(request, 's', value);
    }
    if (value instanceof Int32Array) {
      // long
      return serializeDebugTypedArray(request, 'L', value);
    }
    if (value instanceof Uint32Array) {
      // unsigned long
      return serializeDebugTypedArray(request, 'l', value);
    }
    if (value instanceof Float32Array) {
      // float
      return serializeDebugTypedArray(request, 'G', value);
    }
    if (value instanceof Float64Array) {
      // double
      return serializeDebugTypedArray(request, 'g', value);
    }
    if (value instanceof BigInt64Array) {
      // number
      return serializeDebugTypedArray(request, 'M', value);
    }
    if (value instanceof BigUint64Array) {
      // unsigned number
      // We use "m" instead of "n" since JSON can start with "null"
      return serializeDebugTypedArray(request, 'm', value);
    }
    if (value instanceof DataView) {
      return serializeDebugTypedArray(request, 'V', value);
    }
    // TODO: Blob is not available in old Node. Remove the typeof check later.
    if (typeof Blob === 'function' && value instanceof Blob) {
      return serializeDebugBlob(request, value);
    }

    const iteratorFn = getIteratorFn(value);
    if (iteratorFn) {
      const iterator = iteratorFn.call(value);
      if (iterator !== value) {
        return Array.from(iterator as any);
      }
      // An iterator can only be read once, and the model that holds it will
      // read it. Describe it by its shape below instead of consuming it.
    }

    const proto = getPrototypeOf(value);
    if (proto !== ObjectPrototype && proto !== null) {
      const object: Object = value;
      const instanceDescription: Object = Object.create(null);
      for (const propName in object) {
        if (hasOwnProperty.call(value, propName) || isGetter(proto, propName)) {
          // We intentionally invoke getters on the prototype to read any enumerable getters.
          instanceDescription[propName] = object[propName];
        }
      }
      const constructor = proto.constructor;
      if (
        typeof constructor === 'function' &&
        constructor.prototype === proto
      ) {
        // This is a simple class shape.
        if (hasOwnProperty.call(object, '') || isGetter(proto, '')) {
          // This object already has an empty property name. Skip encoding its prototype.
        } else {
          instanceDescription[''] = {
            $$typeof: CONSTRUCTOR_MARKER,
            constructor: constructor,
          };
        }
      }
      return instanceDescription;
    }

    // $FlowFixMe[incompatible-type]
    return value;
  }

  if (typeof value === 'string') {
    if (value.length > 1000000) {
      // Reconstructing a multi-megabyte string on the client blocks the main
      // thread for too long. We omit the actual value and send a placeholder
      // instead.
      return (
        'This string of length ' +
        value.length +
        ' has been omitted by React to avoid sending too much data from the ' +
        'server.'
      );
    }
    if (value.length >= 1024) {
      // Large strings are counted towards the object limit.
      if (counter.objectLimit <= 0) {
        // We've reached our max number of objects to serialize across the wire so we serialize this
        // as a marker so that the client can error or lazy load this when accessed by the console.
        return serializeDeferredObject(request, value);
      }
      counter.objectLimit--;
      // Unpaired surrogates don't survive the UTF-8 encoding of a text chunk,
      // so those strings stay in the JSON payload where they can be escaped.
      if (isWellFormedString(value)) {
        // For large strings, we encode them outside the JSON payload so that we
        // don't have to double encode and double parse the strings. This can also
        // be more compact in case the string has a lot of escaped characters.
        return serializeDebugLargeTextString(request, value);
      }
    }
    return escapeStringValue(value);
  }

  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'number') {
    return serializeNumber(value);
  }

  if (typeof value === 'undefined') {
    return serializeUndefined();
  }

  if (typeof value === 'function') {
    if (isClientReference(value)) {
      return serializeDebugClientReference(
        request,
        parent,
        parentPropertyName,
        value as any,
      );
    }
    if (request.temporaryReferences !== undefined) {
      const tempRef = resolveTemporaryReference(
        request.temporaryReferences,
        value,
      );
      if (tempRef !== undefined) {
        return serializeTemporaryReference(request, tempRef);
      }
    }

    // Serialize the body of the function as an eval so it can be printed.
    const writtenDebugObjects = request.writtenDebugObjects;
    const existingReference = writtenDebugObjects.get(value);
    if (existingReference !== undefined) {
      // We've already emitted this function, so we can
      // just refer to that by its existing reference.
      return existingReference;
    }

    // $FlowFixMe[method-unbinding]
    const functionBody: string = Function.prototype.toString.call(value);

    const name = value.name;
    const serializedValue = serializeEval(
      typeof name === 'string'
        ? 'Object.defineProperty(' +
            functionBody +
            ',"name",{value:' +
            JSON.stringify(name) +
            '})'
        : '(' + functionBody + ')',
    );
    request.pendingDebugChunks++;
    const id = request.nextChunkId++;
    queueDebugRow(request, encodeReferenceRow(id, serializedValue));
    const reference = serializeByValueID(id);
    writtenDebugObjects.set(value, reference);
    return reference;
  }

  if (typeof value === 'symbol') {
    const writtenSymbols = request.writtenSymbols;
    const existingId = writtenSymbols.get(value);
    if (existingId !== undefined) {
      return serializeByValueID(existingId);
    }
    // $FlowFixMe[incompatible-type] `description` might be undefined
    const name: string = value.description;
    // We use the Symbol.for version if it's not a global symbol. Close enough.
    request.pendingChunks++;
    const symbolId = request.nextChunkId++;
    emitSymbolChunk(request, symbolId, name);
    return serializeByValueID(symbolId);
  }

  if (typeof value === 'bigint') {
    return serializeBigInt(value);
  }

  return 'unknown type ' + typeof value;
}

function serializeDebugModel(
  request: Request,
  objectLimit: number,
  model: mixed,
): string {
  const counter = {objectLimit: objectLimit};

  function replacer(
    this:
      | {+[key: string | number]: ReactClientValue}
      | $ReadOnlyArray<ReactClientValue>,
    parentPropertyName: string,
    value: ReactClientValue,
  ): ReactJSONValue {
    try {
      // By-pass toJSON and use the original value.
      // $FlowFixMe[incompatible-use]
      const originalValue = this[parentPropertyName];
      return renderDebugModel(
        request,
        counter,
        this,
        parentPropertyName,
        originalValue,
      );
    } catch (x) {
      return (
        'Unknown Value: React could not send it from the server.\n' + x.message
      );
    }
  }

  const prevNoOutline = debugNoOutline;
  debugNoOutline = model;
  try {
    // $FlowFixMe[incompatible-cast] stringify can return null
    // $FlowFixMe[incompatible-type]
    return stringify(model, replacer) as string;
  } catch (x) {
    // $FlowFixMe[incompatible-cast] stringify can return null
    return stringify(
      'Unknown Value: React could not send it from the server.\n' + x.message,
    ) as string;
  } finally {
    debugNoOutline = prevNoOutline;
  }
}

function emitOutlinedDebugModelChunk(
  request: Request,
  id: number,
  counter: {objectLimit: number},
  model: ReactClientValue,
): void {
  if (!__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'emitOutlinedDebugModel should never be called in production mode. This is a bug in React.',
    );
  }

  if (typeof model === 'object' && model !== null) {
    // We can't limit outlined values.
    doNotLimit.add(model);
  }

  function replacer(
    this:
      | {+[key: string | number]: ReactClientValue}
      | $ReadOnlyArray<ReactClientValue>,
    parentPropertyName: string,
    value: ReactClientValue,
  ): ReactJSONValue {
    try {
      // By-pass toJSON and use the original value.
      // $FlowFixMe[incompatible-use]
      const originalValue = this[parentPropertyName];
      return renderDebugModel(
        request,
        counter,
        this,
        parentPropertyName,
        originalValue,
      );
    } catch (x) {
      return (
        'Unknown Value: React could not send it from the server.\n' + x.message
      );
    }
  }

  const prevModelRoot = debugModelRoot;
  debugModelRoot = model;
  if (typeof model === 'object' && model !== null) {
    // Future references can refer to this object by id.
    request.writtenDebugObjects.set(model, serializeByValueID(id));
  }
  let json: string;
  try {
    // $FlowFixMe[incompatible-type] stringify can return null
    json = stringify(model, replacer) as string;
  } catch (x) {
    // $FlowFixMe[incompatible-type] stringify can return null
    json = stringify(
      'Unknown Value: React could not send it from the server.\n' + x.message,
    ) as string;
  } finally {
    debugModelRoot = prevModelRoot;
  }

  queueDebugRow(request, id.toString(16) + ':' + json + '\n');
}

function outlineDebugModel(
  request: Request,
  counter: {objectLimit: number},
  model: ReactClientValue,
): number {
  if (!__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'outlineDebugModel should never be called in production mode. This is a bug in React.',
    );
  }

  const id = request.nextChunkId++;
  request.pendingDebugChunks++;
  emitOutlinedDebugModelChunk(request, id, counter, model);
  return id;
}

function emitConsoleChunk(
  request: Request,
  methodName: string,
  owner: null | ReactComponentInfo,
  env: string,
  stackTrace: ReactStackTrace,
  args: Array<any>,
): void {
  if (!__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'emitConsoleChunk should never be called in production mode. This is a bug in React.',
    );
  }

  // Ensure the owner is already outlined.
  if (owner != null) {
    outlineComponentInfo(request, owner);
  }

  const payload = [methodName, stackTrace, owner, env];
  // $FlowFixMe[method-unbinding]
  payload.push.apply(payload, args);
  const objectLimit = request.deferredDebugObjects === null ? 500 : 10;
  let json = serializeDebugModel(
    request,
    objectLimit + stackTrace.length,
    payload,
  );
  if (json[0] !== '[') {
    // This looks like an error. Try a simpler object.
    json = serializeDebugModel(request, 10 + stackTrace.length, [
      methodName,
      stackTrace,
      owner,
      env,
      'Unknown Value: React could not send it from the server.',
    ]);
  }
  const row = ':W' + json + '\n';
  if (enableFlightTee && request.tee !== null) {
    const prevRequest = requestEmittingConsoleToTee;
    requestEmittingConsoleToTee = request;
    try {
      queueDebugRow(request, row);
    } finally {
      requestEmittingConsoleToTee = prevRequest;
    }
  } else {
    queueDebugRow(request, row);
  }
}

function emitTimeOriginChunk(request: Request, timeOrigin: number): void {
  // We emit the time origin once. All ReactTimeInfo timestamps later in the stream
  // are relative to this time origin. This allows for more compact number encoding
  // and lower precision loss.
  request.pendingDebugChunks++;
  // TODO: Move to its own priority queue.
  queueDebugRow(request, serializeTimeOriginRow(timeOrigin));
}

function serializeTimeOriginRow(timeOrigin: number): string {
  return ':N' + timeOrigin + '\n';
}

function forwardDebugInfo(
  request: Request,
  task: Task,
  debugInfo: ReactDebugInfo,
) {
  const id = task.id;
  for (let i = 0; i < debugInfo.length; i++) {
    const info = debugInfo[i];
    if (typeof info.time === 'number') {
      // When forwarding time we need to ensure to convert it to the time space of the payload.
      // We clamp the time to the starting render of the current component. It's as if it took
      // no time to render and await if we reuse cached content.
      markOperationEndTime(request, task, info.time);
    } else {
      if (typeof info.name === 'string') {
        // We outline this model eagerly so that we can refer to by reference as an owner.
        // If we had a smarter way to dedupe we might not have to do this if there ends up
        // being no references to this as an owner.
        outlineComponentInfo(request, info as any);
        // Emit a reference to the outlined one.
        request.pendingChunks++;
        emitDebugChunk(request, id, info);
      } else if (info.awaited) {
        const ioInfo = info.awaited;
        if (ioInfo.end <= request.timeOrigin) {
          // This was already resolved when we started this render. It must have been some
          // externally cached data. We exclude that information but we keep components and
          // awaits that happened inside this render but might have been deduped within the
          // render.
        } else {
          // Outline the IO info in case the same I/O is awaited in more than one place.
          outlineIOInfo(request, ioInfo);
          // Ensure the owner is already outlined.
          if (info.owner != null) {
            outlineComponentInfo(request, info.owner);
          }
          // We can't serialize the ConsoleTask/Error objects so we need to omit them before serializing.
          let debugStack;
          if (info.stack == null && info.debugStack != null) {
            // If we have a debugStack but no parsed stack we should parse it.
            debugStack = filterStackTrace(
              request,
              parseStackTrace(info.debugStack, 1),
            );
          } else {
            debugStack = info.stack;
          }
          const debugAsyncInfo: Omit<
            ReactAsyncInfo,
            'debugTask' | 'debugStack',
          > = {
            awaited: ioInfo,
          };
          if (info.env != null) {
            // $FlowFixMe[cannot-write]
            debugAsyncInfo.env = info.env;
          } else {
            // If we're forwarding IO info from this environment, an empty env is effectively the "client" side.
            // The "client" from the perspective of our client will be this current environment.
            // $FlowFixMe[cannot-write]
            debugAsyncInfo.env = (0, request.environmentName)();
          }
          if (info.owner != null) {
            // $FlowFixMe[cannot-write]
            debugAsyncInfo.owner = info.owner;
          }
          if (debugStack != null) {
            // $FlowFixMe[cannot-write]
            debugAsyncInfo.stack = debugStack;
          }
          request.pendingChunks++;
          emitDebugChunk(request, id, debugAsyncInfo);
        }
      } else {
        request.pendingChunks++;
        emitDebugChunk(request, id, info);
      }
    }
  }
}

function forwardDebugInfoFromThenable(
  request: Request,
  task: Task,
  thenable: Thenable<any>,
  owner: null | ReactComponentInfo, // DEV-only
  stack: null | Error, // DEV-only
): void {
  let debugInfo: ?ReactDebugInfo;
  if (__DEV__) {
    // If this came from Flight, forward any debug info into this new row.
    debugInfo = thenable._debugInfo;
    if (debugInfo) {
      forwardDebugInfo(request, task, debugInfo);
    }
  }
  if (enableProfilerTimer) {
    const sequence = getAsyncSequenceFromPromise(thenable);
    if (sequence !== null) {
      emitAsyncSequence(request, task, sequence, debugInfo, owner, stack);
    }
  }
}

function forwardDebugInfoFromCurrentContext(
  request: Request,
  task: Task,
  thenable: Thenable<any>,
): void {
  let debugInfo: ?ReactDebugInfo;
  if (__DEV__) {
    // If this came from Flight, forward any debug info into this new row.
    debugInfo = thenable._debugInfo;
    if (debugInfo) {
      forwardDebugInfo(request, task, debugInfo);
    }
  }
  if (enableProfilerTimer) {
    const sequence = getCurrentAsyncSequence();
    if (sequence !== null) {
      emitAsyncSequence(request, task, sequence, debugInfo, null, null);
    }
  }
}

function forwardDebugInfoFromAbortedTask(request: Request, task: Task): void {
  // If a task is aborted, we can still include as much debug info as we can from the
  // value that we have so far.
  const model: any = task.model;
  if (typeof model !== 'object' || model === null) {
    return;
  }
  let debugInfo: ?ReactDebugInfo;
  if (__DEV__) {
    // If this came from Flight, forward any debug info into this new row.
    debugInfo = model._debugInfo;
    if (debugInfo) {
      forwardDebugInfo(request, task, debugInfo);
    }
  }
  if (enableProfilerTimer) {
    let thenable: null | Thenable<any> = null;
    if (typeof model.then === 'function') {
      thenable = model as any;
    } else if (model.$$typeof === REACT_LAZY_TYPE) {
      const payload = model._payload;
      if (typeof payload.then === 'function') {
        thenable = payload;
      }
    }
    if (thenable !== null) {
      const sequence = getAsyncSequenceFromPromise(thenable);
      if (sequence !== null) {
        let node = sequence;
        while (node.tag === UNRESOLVED_AWAIT_NODE && node.awaited !== null) {
          // See if any of the dependencies are resolved yet.
          node = node.awaited;
        }
        if (node.tag === UNRESOLVED_PROMISE_NODE) {
          // We don't know what Promise will eventually end up resolving this Promise and if it
          // was I/O at all. However, we assume that it was some kind of I/O since it didn't
          // complete in time before aborting.
          // The best we can do is try to emit the stack of where this Promise was created.
          serializeIONode(request, node, null);
          request.pendingChunks++;
          const env = (0, request.environmentName)();
          const asyncInfo: ReactAsyncInfo = {
            awaited: node as any as ReactIOInfo, // This is deduped by this reference.
            env: env,
          };
          // We don't have a start time for this await but in case there was no start time emitted
          // we need to include something. TODO: We should maybe ideally track the time when we
          // called .then() but without updating the task.time field since that's used for the cutoff.
          advanceTaskTime(request, task, task.time);
          emitDebugChunk(request, task.id, asyncInfo);
        } else {
          // We have a resolved Promise. Its debug info can include both awaited data and rejected
          // promises after the abort.
          emitAsyncSequence(request, task, sequence, debugInfo, null, null);
        }
      }
    }
  }
}

function emitTimingChunk(
  request: Request,
  id: number,
  timestamp: number,
): void {
  if (!enableProfilerTimer || !enableComponentPerformanceTrack) {
    return;
  }
  request.pendingChunks++;
  const relativeTimestamp = timestamp - request.timeOrigin;
  const json = '{"time":' + relativeTimestamp + '}';
  if (request.debugDestination !== null) {
    // Outline the actual timing information to the debug channel.
    const outlinedId = request.nextChunkId++;
    const debugRow = outlinedId.toString(16) + ':' + json + '\n';
    request.pendingDebugChunks++;
    queueDebugRow(request, debugRow);
    const row =
      serializeRowHeader('D', id) + '"$' + outlinedId.toString(16) + '"\n';
    queueRegularRow(request, row);
  } else {
    const row = serializeRowHeader('D', id) + json + '\n';
    queueRegularRow(request, row);
  }
}

function advanceTaskTime(
  request: Request,
  task: Task,
  timestamp: number,
): void {
  if (!enableProfilerTimer) {
    return;
  }
  // Emits a timing chunk, if the new timestamp is higher than the previous timestamp of this task.
  if (timestamp > task.time) {
    emitTimingChunk(request, task.id, timestamp);
    task.time = timestamp;
  } else if (!task.timed) {
    // If it wasn't timed before, e.g. an outlined object, we need to emit the first timestamp and
    // it is now timed.
    emitTimingChunk(request, task.id, task.time);
  }
  task.timed = true;
}

function markOperationEndTime(request: Request, task: Task, timestamp: number) {
  if (!enableProfilerTimer) {
    return;
  }
  // This is like advanceTaskTime() but always emits a timing chunk even if it doesn't advance.
  // This ensures that the end time of the previous entry isn't implied to be the start of the next one.
  if (request.status === ABORTING && timestamp > request.abortTime) {
    // If we're aborting then we don't emit any end times that happened after.
    return;
  }
  if (timestamp > task.time) {
    emitTimingChunk(request, task.id, timestamp);
    task.time = timestamp;
  } else {
    emitTimingChunk(request, task.id, task.time);
  }
}

function emitChunk(
  request: Request,
  task: Task,
  value: ReactClientValue,
  // Whether a tee can build this row by value. A stream's entries share
  // the stream's row, so they're parsed.
  byValue: boolean,
): void {
  const id = task.id;
  // For certain types we have special types, we typically outlined them but
  // we can emit them directly for this row instead of through an indirection.
  // $FlowFixMe[invalid-compare]
  if (typeof value === 'string' && byteLengthOfChunk !== null) {
    if (enableTaint) {
      throwIfTaintedValue(value);
    }
    if (isWellFormedString(value)) {
      // Strings are written as text chunks so that we don't have to JSON encode
      // them. An unpaired surrogate can't be encoded as UTF-8, so those fall
      // through to the JSON payload, which escapes them instead.
      emitTextChunk(request, id, value, false);
      return;
    }
  }
  if (
    enableFlightObjectReferences &&
    typeof value === 'object' &&
    value !== null &&
    isServerReference(value)
  ) {
    // Streamed values reach this function before model serialization. Keep
    // registered binary objects opaque instead of emitting their bytes.
    const json = stringify(serializeServerReference(request, value as any));
    emitModelChunk(request, id, json);
    return;
  }
  if (value instanceof ArrayBuffer) {
    emitTypedArrayChunk(request, id, 'A', new Uint8Array(value), false);
    return;
  }
  if (value instanceof Int8Array) {
    // char
    emitTypedArrayChunk(request, id, 'O', value, false);
    return;
  }
  if (value instanceof Uint8Array) {
    // unsigned char
    emitTypedArrayChunk(request, id, 'o', value, false);
    return;
  }
  if (value instanceof Uint8ClampedArray) {
    // unsigned clamped char
    emitTypedArrayChunk(request, id, 'U', value, false);
    return;
  }
  if (value instanceof Int16Array) {
    // sort
    emitTypedArrayChunk(request, id, 'S', value, false);
    return;
  }
  if (value instanceof Uint16Array) {
    // unsigned short
    emitTypedArrayChunk(request, id, 's', value, false);
    return;
  }
  if (value instanceof Int32Array) {
    // long
    emitTypedArrayChunk(request, id, 'L', value, false);
    return;
  }
  if (value instanceof Uint32Array) {
    // unsigned long
    emitTypedArrayChunk(request, id, 'l', value, false);
    return;
  }
  if (value instanceof Float32Array) {
    // float
    emitTypedArrayChunk(request, id, 'G', value, false);
    return;
  }
  if (value instanceof Float64Array) {
    // double
    emitTypedArrayChunk(request, id, 'g', value, false);
    return;
  }
  if (value instanceof BigInt64Array) {
    // number
    emitTypedArrayChunk(request, id, 'M', value, false);
    return;
  }
  if (value instanceof BigUint64Array) {
    // unsigned number
    // We use "m" instead of "n" since JSON can start with "null"
    emitTypedArrayChunk(request, id, 'm', value, false);
    return;
  }
  if (value instanceof DataView) {
    emitTypedArrayChunk(request, id, 'V', value, false);
    return;
  }
  const tee = request.tee;
  const teeDispatcher = request.teeDispatcher;
  if (enableFlightTee && tee !== null && teeDispatcher !== null && byValue) {
    emitModelRowForTee(request, task, value, tee, teeDispatcher);
    return;
  }
  emitModelRowForWire(request, task, value);
}

function emitModelRowForWire(
  request: Request,
  task: Task,
  value: ReactClientValue,
): void {
  if (enableFlightTee && rowTee !== null) {
    // A row parsed from the wire inside a row built by value.
    const prevRowTee = rowTee;
    rowTee = null;
    try {
      emitModelRowForWire(request, task, value);
    } finally {
      rowTee = prevRowTee;
    }
    return;
  }
  // For anything else we need to try to serialize it using JSON.
  // We resolve the model tree first in pure JS to avoid the C++->JS boundary
  // overhead of JSON.stringify's replacer callback.
  const resolvedModel = resolveModel(request, task, {'': value}, '', value);
  // $FlowFixMe[incompatible-type] stringify can return null for undefined but we never do
  const json: string = stringify(resolvedModel);
  emitModelChunk(request, task.id, json);
}

function erroredTask(request: Request, task: Task, error: mixed): void {
  if (enableProfilerTimer) {
    if (task.timed) {
      markOperationEndTime(request, task, performance.now());
    }
  }
  task.status = ERRORED;
  const reported = request.reportedItemError;
  request.reportedItemError = null;
  const digest =
    reported !== null && reported.error === error
      ? reported.digest
      : logRecoverableError(request, error, task);
  emitErrorChunk(
    request,
    task.id,
    digest,
    error,
    false,
    __DEV__ ? task.debugOwner : null,
  );
  request.abortableTasks.delete(task);
  callOnAllReadyIfReady(request);
}

const emptyRoot = {};

function retryTask(request: Request, task: Task): void {
  if (enableFlightLedgers) {
    const unit = task.unit;
    if (unit !== null) {
      // Restore the task's unit when it resumes so subsequent async work
      // inherits the same attribution.
      const prevUnit = currentUnit;
      currentUnit = unit;
      try {
        unitStorage.run(unit, retryTaskImpl, request, task);
      } finally {
        currentUnit = prevUnit;
      }
      return;
    }
  }
  retryTaskImpl(request, task);
}

function retryTaskImpl(request: Request, task: Task): void {
  if (task.status !== PENDING) {
    // We completed this by other means before we had a chance to retry it.
    return;
  }

  runWithRequest(request, retryTaskWithRequest, task);
}

function retryTaskWithRequest(request: Request, task: Task): void {
  const prevCanEmitDebugInfo = canEmitDebugInfo;
  task.status = RENDERING;

  // We stash the outer parent size so we can restore it when we exit.
  const parentSerializedSize = serializedSize;
  // We don't reset the serialized size counter from reentry because that indicates that we
  // are outlining a model and we actually want to include that size into the parent since
  // it will still block the parent row. It only restores to zero at the top of the stack.
  try {
    // Track the root so we know that we have to emit this object even though it
    // already has an ID. This is needed because we might see this object twice
    // in the same resolveModel walk if it is cyclic.
    const model = task.model;
    modelRoot = model;
    // Whether what this row holds depends on the Server Components around it.
    const isContextual = task.keyPath !== null || task.implicitSlot;

    if (__DEV__) {
      // Track that we can emit debug info for the current task.
      canEmitDebugInfo = true;
    }

    // We call the destructive form that mutates this task. That way if something
    // suspends again, we can reuse the same task instead of spawning a new one.
    const resolvedModel = renderModelDestructive(
      request,
      task,
      emptyRoot,
      '',
      task.model,
    );

    if (__DEV__) {
      // We're now past rendering this task and future renders will spawn new tasks for their
      // debug info.
      canEmitDebugInfo = false;
    }

    // Track the root again for the resolved object.
    modelRoot = resolvedModel;

    // The keyPath resets at any terminal child node.
    task.keyPath = null;
    task.implicitSlot = false;

    if (__DEV__) {
      const currentEnv = (0, request.environmentName)();
      if (currentEnv !== task.environmentName) {
        request.pendingChunks++;
        // The environment changed since we last emitted any debug information for this
        // task. We emit an entry that just includes the environment name change.
        emitDebugChunk(request, task.id, {env: currentEnv});
      }
    }
    // We've finished rendering. Log the end time.
    if (enableProfilerTimer) {
      if (task.timed) {
        markOperationEndTime(request, task, performance.now());
      }
    }

    if (
      !isContextual &&
      typeof model === 'object' &&
      model !== null &&
      model !== resolvedModel &&
      !request.writtenObjects.has(model)
    ) {
      // The model was written as something else, like a Map that is written
      // as a reference to its entries. On the client, this row is the value
      // made from it. Remember the model by this row, so that every other
      // place that has it gets that same value. createTask does this for the
      // model a task starts with, but this model was set later, like the value
      // of a Promise.
      writeToDedupeMap(request, model, task.id, serializeByValueID(task.id));
    }

    if (typeof resolvedModel === 'object' && resolvedModel !== null) {
      // We're not in a contextual place here so we can refer to this object by this ID for
      // any future references.
      writeToDedupeMap(
        request,
        resolvedModel,
        task.id,
        serializeByValueID(task.id),
      );

      // Object might contain unresolved values like additional elements.
      // This is simulating what the JSON loop would do if this was part of it.
      emitChunk(request, task, resolvedModel, true);
    } else {
      // If the value is a string, it means it's a terminal value and we already escaped it.
      // We don't need to escape it again so it's not passed through resolveModel.
      // $FlowFixMe[incompatible-type] stringify can return null for undefined but we never do
      const json: string = stringify(resolvedModel);
      emitModelChunk(request, task.id, json);
    }

    task.status = COMPLETED;
    request.abortableTasks.delete(task);
    callOnAllReadyIfReady(request);
  } catch (thrownValue) {
    if (request.status === ABORTING) {
      request.abortableTasks.delete(task);
      task.status = PENDING;
      if (request.type === PRERENDER) {
        // When aborting a prerener with halt semantics we don't emit
        // anything into the slot for a task that aborts, it remains unresolved
        haltTask(task, request);
        finishHaltedTask(task, request);
      } else {
        // Otherwise we emit an error chunk into the task slot.
        const errorId: number = request.fatalError as any;
        abortTask(task, request, errorId);
        finishAbortedTask(task, request, errorId);
      }
      return;
    }

    const x =
      thrownValue === SuspenseException
        ? // This is a special type of exception used for Suspense. For historical
          // reasons, the rest of the Suspense implementation expects the thrown
          // value to be a thenable, because before `use` existed that was the
          // (unstable) API for suspending. This implementation detail can change
          // later, once we deprecate the old API in favor of `use`.
          getSuspendedThenable()
        : thrownValue;
    // $FlowFixMe[invalid-compare]
    if (typeof x === 'object' && x !== null) {
      // $FlowFixMe[method-unbinding]
      if (typeof x.then === 'function') {
        // Something suspended again, let's pick it back up later.
        task.status = PENDING;
        task.thenableState = getThenableStateAfterSuspending();
        const ping = task.ping;
        x.then(ping, ping);
        return;
      }
    }
    erroredTask(request, task, x);
  } finally {
    if (__DEV__) {
      canEmitDebugInfo = prevCanEmitDebugInfo;
    }
    serializedSize = parentSerializedSize;
  }
}

function tryStreamTask(request: Request, task: Task): void {
  runWithRequest(request, tryStreamTaskWithRequest, task);
}

function tryStreamTaskWithRequest(request: Request, task: Task): void {
  // This is used to try to emit something synchronously but if it suspends,
  // we emit a reference to a new outlined task immediately instead.
  const prevCanEmitDebugInfo = canEmitDebugInfo;
  if (__DEV__) {
    // We can't emit debug into to a specific row of a stream task. Instead we leave
    // it false so that we instead outline the row to get a new canEmitDebugInfo if needed.
    canEmitDebugInfo = false;
  }
  const parentSerializedSize = serializedSize;
  const item = task.model;
  if (
    typeof item !== 'object' ||
    item === null ||
    !(
      isArray(item) ||
      getPrototypeOf(item) === ObjectPrototype ||
      item instanceof Map ||
      item instanceof Set
    )
  ) {
    // Everything else is written the way any row is.
    try {
      emitChunk(request, task, item, false);
    } finally {
      serializedSize = parentSerializedSize;
      if (__DEV__) {
        canEmitDebugInfo = prevCanEmitDebugInfo;
      }
    }
    return;
  }
  const streamId = task.id;
  const itemId = request.nextChunkId++;
  const parentItem = streamItem;
  const parentItemTask = streamItemTask;
  const previousModelRoot = modelRoot;
  let reserved: null | StreamItem = null;
  streamItemTask = task;
  // A stream's entries share the stream's row, so a tee parses them, even
  // when the item is written inside a row that is built by value.
  const prevRowTee = rowTee;
  rowTee = null;
  try {
    if (request.writtenObjects.get(item) === undefined) {
      reserved = streamItem = {
        entryId: -itemId,
        isReferenced: false,
        parent: parentItem,
      };
      // The id is negative to mark that it is only reserved.
      writeToDedupeMap(request, item, -itemId, serializeByValueID(itemId));
      // Make the item the model that is being written, so that it is written
      // here and not as a reference to itself.
      modelRoot = item;
    } else {
      // The item was written before. It is written as a reference.
      modelRoot = null;
    }
    // The rest is inlined from emitChunk, so that we can choose the row id
    // once we know whether something referred to the item.
    const resolvedModel = resolveModel(request, task, {'': item}, '', item);
    // $FlowFixMe[incompatible-type] stringify can return null for undefined but we never do
    const json: string = stringify(resolvedModel);
    if (reserved !== null && reserved.isReferenced) {
      request.pendingChunks++;
      emitModelChunk(request, itemId, json);
      emitModelChunk(request, streamId, stringify(serializeByValueID(itemId)));
    } else {
      emitModelChunk(request, streamId, json);
    }
  } catch (x) {
    if (reserved !== null && reserved.isReferenced) {
      // Something already refers to the reserved id. Write an error row for
      // it, so that those references are rejected and don't wait forever.
      request.pendingChunks++;
      const digest = logRecoverableError(request, x, task);
      emitErrorChunk(
        request,
        itemId,
        digest,
        x,
        false,
        __DEV__ ? task.debugOwner : null,
      );
      if (task.status === PENDING) {
        // The stream fails with this error next. Don't report it twice.
        request.reportedItemError = {error: x, digest};
      }
    }
    throw x;
  } finally {
    if (reserved !== null && reserved.isReferenced) {
      if (request.streamItemRows === null) {
        request.streamItemRows = new Set();
      }
      request.streamItemRows.add(-itemId);
    }
    rowTee = prevRowTee;
    streamItem = parentItem;
    streamItemTask = parentItemTask;
    modelRoot = previousModelRoot;
    serializedSize = parentSerializedSize;
    if (__DEV__) {
      canEmitDebugInfo = prevCanEmitDebugInfo;
    }
  }
}

function performWork(request: Request): void {
  markAsyncSequenceRootTask();
  runWithRequest(request, performWorkWithRequest, undefined);
}

function performWorkWithRequest(request: Request): void {
  try {
    const pingedTasks = request.pingedTasks;
    request.pingedTasks = [];
    for (let i = 0; i < pingedTasks.length; i++) {
      const task = pingedTasks[i];
      retryTask(request, task);
    }
    completeWork(request);
    flushCompletedChunks(request);
  } catch (error) {
    logRecoverableError(request, error, null);
    fatalError(request, error);
  }
}

function completeWork(request: Request): void {
  // Called right before exiting the render phase of performWork. This lets us
  // batch certain kinds of serialization work that might be spread across
  // multiple functions, components, or tasks, but without waiting for the
  // flushing phase (which could be blocked by backpressure). Other output
  // producers call this before scheduling a flush as well.
  //
  // For example, if the same ledger is written to multiple times in the same
  // task, we can combine the writes into a single row describing the delta,
  // rather than a separate row per addToLedger call.
  //
  // Call this before requesting a flush, even if one is already scheduled or
  // no destination is attached. Once prepared, the chunks can wait for the
  // destination without needing more render work when it resumes.
  //
  // Also complete before notifying onAllReady. The last task can report
  // readiness while performWork is still running, and the callback can make
  // the output available before performWork reaches its completion call.
  // Abort and prerender halt paths need the same ordering.
  //
  // More than one of these paths can run for a batch. Completion consumes the
  // pending writes, so another call without new work emits no additional rows.
  // Starting or resuming a destination only drains chunks; it doesn't complete
  // work or sample forwarded totals again.
  if (enableFlightLedgers) {
    completeLedgerWork(request);
  }
}

function abortTask(task: Task, request: Request, errorId: number): void {
  if (task.status !== PENDING) {
    // If this is already completed/errored we don't abort it.
    // If currently rendering it will be aborted by the render
    return;
  }
  task.status = ABORTED;
}

function finishAbortedTask(
  task: Task,
  request: Request,
  errorId: number,
): void {
  if (task.status !== ABORTED) {
    return;
  }
  forwardDebugInfoFromAbortedTask(request, task);
  // Track when we aborted this task as its end time.
  if (enableProfilerTimer) {
    if (task.timed) {
      markOperationEndTime(request, task, request.abortTime);
    }
  }
  // Instead of emitting an error per task.id, we emit a model that only
  // has a single value referencing the error.
  const ref = serializeByValueID(errorId);
  queueErrorRow(request, encodeReferenceRow(task.id, ref));
}

// "Halting" a task means finishing it without emitting anything into its
// slot: the reference is intentionally left unfulfilled and never resolves
// on the client. This is how an aborted prerender leaves its pending work.
// It's also the same outcome as a weak-pending thenable that never settles
// (see serializeThenable) — halting is initiated by the request aborting,
// weakness by the value itself.
function haltTask(task: Task, request: Request): void {
  if (task.status !== PENDING) {
    // If this is already completed/errored we don't abort it.
    // If currently rendering it will be aborted by the render
    return;
  }
  task.status = ABORTED;
}

function finishHaltedTask(task: Task, request: Request): void {
  if (task.status !== ABORTED) {
    return;
  }
  forwardDebugInfoFromAbortedTask(request, task);
  // We don't actually emit anything for this task id because we are intentionally
  // leaving the reference unfulfilled.
  request.pendingChunks--;
}

function flushCompletedChunks(request: Request): void {
  // Writing doesn't change whether the tee is complete, so check before
  // writing. The tee doesn't wait on the destination, and the ledger queue
  // below can return early on backpressure.
  closeTeeIfComplete(request);
  if (__DEV__ && request.debugDestination !== null) {
    const debugDestination = request.debugDestination;
    beginWriting(debugDestination);
    try {
      const debugChunks = request.completedDebugChunks;
      let i = 0;
      for (; i < debugChunks.length; i++) {
        const item = debugChunks[i];
        if (item === NEXT_TWO_CHUNKS_ARE_ATOMIC) {
          if (i + 2 >= debugChunks.length) {
            throw new Error(
              'A chunk pair is incomplete. This is a bug in React.',
            );
          }
          request.pendingDebugChunks -= 2;
          if (enableFlightTee) {
            request.completedDebugChunkPairs--;
          }
          writeChunk(
            debugDestination,
            debugChunks[i + 1] as any as Chunk | BinaryChunk,
          );
          writeChunk(
            debugDestination,
            debugChunks[i + 2] as any as Chunk | BinaryChunk,
          );
          i += 2;
        } else {
          request.pendingDebugChunks--;
          writeChunk(debugDestination, item as any as Chunk | BinaryChunk);
        }
      }
      debugChunks.splice(0, i);
    } finally {
      completeWriting(debugDestination);
    }
    flushBuffered(debugDestination);
  }
  const destination = request.destination;
  if (destination !== null) {
    beginWriting(destination);
    try {
      // We emit module chunks first in the stream so that
      // they can be preloaded as early as possible.
      const importsChunks = request.completedImportChunks;
      let i = 0;
      for (; i < importsChunks.length; i++) {
        request.pendingChunks--;
        const chunk = importsChunks[i];
        const keepWriting: boolean = writeChunkAndReturn(destination, chunk);
        if (!keepWriting) {
          request.destination = null;
          i++;
          break;
        }
      }
      importsChunks.splice(0, i);

      // Next comes hints.
      const hintChunks = request.completedHintChunks;
      i = 0;
      for (; i < hintChunks.length; i++) {
        const chunk = hintChunks[i];
        const keepWriting: boolean = writeChunkAndReturn(destination, chunk);
        if (!keepWriting) {
          request.destination = null;
          i++;
          break;
        }
      }
      hintChunks.splice(0, i);

      if (enableFlightLedgers) {
        // A render phase's ledger rows are emitted before anything can observe
        // that the phase ended. Here, they're written before the model rows
        // queued with them, so a partial response cannot include data without
        // its corresponding ledger entries. If backpressure interrupts this
        // queue, stop before writing model rows. A tee gets model rows as
        // tasks complete and this phase's ledger rows once it ends, which is
        // still before it closes: it only closes from a flush or a request
        // for one, and work is completed before either.
        const ledgerChunks = request.completedLedgerChunks;
        i = 0;
        for (; i < ledgerChunks.length; i++) {
          const chunk = ledgerChunks[i];
          const keepWriting: boolean = writeChunkAndReturn(destination, chunk);
          if (!keepWriting) {
            request.destination = null;
            i++;
            ledgerChunks.splice(0, i);
            // A break would let model rows flush ahead of pending ledger entries.
            // The finally block still flushes buffered bytes, and startFlowing
            // resumes this queue when the destination is ready again.
            return;
          }
        }
        ledgerChunks.splice(0, i);
      }

      // Debug meta data comes before the model data because it will often end up blocking the model from
      // completing since the JSX will reference the debug data.
      if (__DEV__ && request.debugDestination === null) {
        const debugChunks = request.completedDebugChunks;
        i = 0;
        for (; i < debugChunks.length; i++) {
          const item = debugChunks[i];
          let keepWriting: boolean;
          if (item === NEXT_TWO_CHUNKS_ARE_ATOMIC) {
            if (i + 2 >= debugChunks.length) {
              throw new Error(
                'A chunk pair is incomplete. This is a bug in React.',
              );
            }
            request.pendingDebugChunks -= 2;
            if (enableFlightTee) {
              request.completedDebugChunkPairs--;
            }
            writeChunk(
              destination,
              debugChunks[i + 1] as any as Chunk | BinaryChunk,
            );
            keepWriting = writeChunkAndReturn(
              destination,
              debugChunks[i + 2] as any as Chunk | BinaryChunk,
            );
            i += 2;
          } else {
            request.pendingDebugChunks--;
            keepWriting = writeChunkAndReturn(
              destination,
              item as any as Chunk | BinaryChunk,
            );
          }
          if (!keepWriting) {
            request.destination = null;
            i++;
            break;
          }
        }
        debugChunks.splice(0, i);
      }

      // Next comes model data.
      const regularChunks = request.completedRegularChunks;
      i = 0;
      for (; i < regularChunks.length; i++) {
        const item = regularChunks[i];
        let keepWriting: boolean;
        if (item === NEXT_TWO_CHUNKS_ARE_ATOMIC) {
          if (i + 2 >= regularChunks.length) {
            throw new Error(
              'A chunk pair is incomplete. This is a bug in React.',
            );
          }
          request.pendingChunks -= 2;
          if (enableFlightTee) {
            request.completedRegularChunkPairs--;
          }
          writeChunk(
            destination,
            regularChunks[i + 1] as any as Chunk | BinaryChunk,
          );
          keepWriting = writeChunkAndReturn(
            destination,
            regularChunks[i + 2] as any as Chunk | BinaryChunk,
          );
          i += 2;
        } else {
          request.pendingChunks--;
          keepWriting = writeChunkAndReturn(
            destination,
            item as any as Chunk | BinaryChunk,
          );
        }
        if (!keepWriting) {
          request.destination = null;
          i++;
          break;
        }
      }
      regularChunks.splice(0, i);

      // Finally, errors are sent. The idea is that it's ok to delay
      // any error messages and prioritize display of other parts of
      // the page.
      const errorChunks = request.completedErrorChunks;
      i = 0;
      for (; i < errorChunks.length; i++) {
        request.pendingChunks--;
        const chunk = errorChunks[i];
        const keepWriting: boolean = writeChunkAndReturn(destination, chunk);
        if (!keepWriting) {
          request.destination = null;
          i++;
          break;
        }
      }
      errorChunks.splice(0, i);
    } finally {
      request.flushScheduled = false;
      completeWriting(destination);
      // Flush on ledger backpressure returns, and on throws for bytes already buffered.
      flushBuffered(destination);
    }
  }
  if (request.pendingChunks === 0) {
    // There are no pending chunks left, so the render is complete and its cache
    // signal is aborted here. Debug chunks can still be pending, but they carry
    // development-only instrumentation rather than the render's output.
    //
    // This runs before the stream bookkeeping below, because that bookkeeping
    // can close the main stream and set the status to CLOSED while debug chunks
    // are outstanding. The abort only happens below ABORTING, so a later flush
    // would skip it. Repeated flushes are safe, because aborting an aborted
    // controller does nothing a second time.
    //
    // The taint queue stays untouched here. Debug chunks are checked against
    // the taint registry as they are written, and a deferred debug object can
    // be written long after this point.
    if (request.status < ABORTING) {
      const abortReason = new Error(
        'This render completed successfully. All cacheSignals are now aborted to allow clean up of any unused resources.',
      );
      request.cacheController.abort(abortReason);
    }
    if (__DEV__) {
      const debugDestination = request.debugDestination;
      if (request.pendingDebugChunks === 0) {
        // Continue fully closing both streams.
        if (debugDestination !== null) {
          close(debugDestination);
          request.debugDestination = null;
        }
      } else {
        // We still have debug information to write.
        if (debugDestination === null) {
          // We'll continue writing on this stream so nothing closes.
          return;
        } else {
          // We'll close the main stream but keep the debug stream open.
          // TODO: If this destination is not currently flowing we'll not close it when it resumes flowing.
          // We should keep a separate status for this.
          if (request.destination !== null) {
            request.status = CLOSED;
            close(request.destination);
            request.destination = null;
          }
          return;
        }
      }
    }
    // We're done.
    if (enableTaint) {
      cleanupTaintQueue(request);
    }
    if (request.destination !== null) {
      request.status = CLOSED;
      close(request.destination);
      request.destination = null;
    }
    if (__DEV__ && request.debugDestination !== null) {
      close(request.debugDestination);
      request.debugDestination = null;
    }
  }
}

export function startWork(request: Request): void {
  request.flushScheduled = request.destination !== null;
  // $FlowFixMe[constant-condition]
  if (supportsRequestStorage) {
    // Capture the caller's async context with the request's own store set.
    // The first pass, pings and scheduled flushes all run in it. With Ledgers
    // the store is the root unit, which exists once the root task does.
    const rootUnit = request.rootUnit;
    request.requestContext =
      rootUnit !== null
        ? captureUnitContext(rootUnit)
        : captureRequestContext(request);
  }
  scheduleMicrotask(() => runInRequestContext(request, performFirstPass));
  scheduleWork(() => {
    if (request.status === OPENING) {
      request.status = OPEN;
    }
  });
}

function performFirstPass(request: Request): void {
  const rootUnit = request.rootUnit;
  if (rootUnit !== null) {
    const prevUnit = currentUnit;
    currentUnit = rootUnit;
    try {
      performWork(request);
    } finally {
      currentUnit = prevUnit;
    }
  } else {
    performWork(request);
  }
}

// Work Flight schedules for itself runs in the async context the request was
// started in, not the context of whatever triggered it.
function runInRequestContext(
  request: Request,
  callback: (request: Request) => void,
): void {
  const requestContext = request.requestContext;
  if (requestContext !== null) {
    requestContext(callback, request);
  } else {
    callback(request);
  }
}

function enqueueFlush(request: Request): void {
  // The tee doesn't wait on a destination, so it can close even when there's
  // nothing to flush to.
  closeTeeIfComplete(request);
  if (
    request.flushScheduled === false &&
    // If there are pinged tasks we are going to flush anyway after work completes
    request.pingedTasks.length === 0 &&
    // If there is no destination there is nothing we can flush to. A flush will
    // happen when we start flowing again
    (request.destination !== null ||
      (__DEV__ && request.debugDestination !== null))
  ) {
    request.flushScheduled = true;
    // Unlike startWork and pingTask we intetionally use scheduleWork
    // here even during prerenders to allow as much batching as possible
    scheduleWork(() => runInRequestContext(request, performScheduledFlush));
  }
}

function performScheduledFlush(request: Request): void {
  request.flushScheduled = false;
  flushCompletedChunks(request);
}

function callOnAllReadyIfReady(request: Request): void {
  if (request.abortableTasks.size === 0) {
    // A prerender's callback can expose its output before performWork returns.
    completeWork(request);
    const onAllReady = request.onAllReady;
    onAllReady();
  }
}

export function startFlowing(request: Request, destination: Destination): void {
  if (request.status === CLOSING) {
    request.status = CLOSED;
    closeWithError(destination, request.fatalError);
    return;
  }
  if (request.status === CLOSED) {
    return;
  }
  if (request.destination !== null) {
    // We're already flowing.
    return;
  }
  request.destination = destination;
  try {
    flushCompletedChunks(request);
  } catch (error) {
    logRecoverableError(request, error, null);
    fatalError(request, error);
  }
}

export function startFlowingDebug(
  request: Request,
  debugDestination: Destination,
): void {
  if (request.status === CLOSING) {
    request.status = CLOSED;
    closeWithError(debugDestination, request.fatalError);
    return;
  }
  if (request.status === CLOSED) {
    return;
  }
  if (request.debugDestination !== null) {
    // We're already flowing.
    return;
  }
  request.debugDestination = debugDestination;
  try {
    flushCompletedChunks(request);
  } catch (error) {
    logRecoverableError(request, error, null);
    fatalError(request, error);
  }
}

export function stopFlowing(request: Request): void {
  request.destination = null;
}

function finishHalt(request: Request, abortedTasks: Set<Task>): void {
  try {
    abortedTasks.forEach(task => finishHaltedTask(task, request));
    completeWork(request);
    const onAllReady = request.onAllReady;
    onAllReady();
    flushCompletedChunks(request);
  } catch (error) {
    logRecoverableError(request, error, null);
    fatalError(request, error);
  }
}

function finishAbort(
  request: Request,
  abortedTasks: Set<Task>,
  errorId: number,
): void {
  try {
    abortedTasks.forEach(task => finishAbortedTask(task, request, errorId));
    completeWork(request);
    const onAllReady = request.onAllReady;
    onAllReady();
    flushCompletedChunks(request);
  } catch (error) {
    logRecoverableError(request, error, null);
    fatalError(request, error);
  }
}

// Aborts the request when the caller's signal aborts. The cache controller's
// signal bounds the listener's lifetime, so the runtime removes the listener as
// soon as that signal aborts. The cache controller aborts at every point that
// ends the render: a fatal error, the completion of the flush loop, and abort()
// itself. From any of those points on, abort() returns early, so the listener
// has nothing left to do.
//
// The listener has to be removed, because it would otherwise keep the whole
// Request reachable for as long as the caller's signal lives. A composite
// signal from AbortSignal.any() is itself retained by the runtime while it has
// any abort listener attached.
//
// A request whose stream is neither consumed nor cancelled never ends, so its
// listener stays attached for as long as the caller's signal lives.
export function attachAbortSignal(request: Request, signal: AbortSignal): void {
  if (signal.aborted) {
    abort(request, signal.reason);
    return;
  }
  signal.addEventListener(
    'abort',
    () => {
      abort(request, signal.reason);
    },
    {signal: request.cacheController.signal},
  );
}

// Unlike pings and flushes, the whole abort path runs in the caller's async
// context, including the work scheduled to finish aborted or halted tasks. The
// caller caused the abort, and DEV async tracking records the cause of each
// promise settled here (such as the cache signal's rejections) from the
// context it settles in. The request's context has no such cause, so running
// there would drop the awaited I/O from the stacks of aborted tasks.
export function abort(request: Request, reason: mixed): void {
  // We define any status below OPEN as OPEN equivalent
  if (request.status > OPEN) {
    return;
  }
  try {
    request.status = ABORTING;
    if (enableProfilerTimer) {
      request.abortTime = performance.now();
    }
    request.cacheController.abort(reason);
    const abortableTasks = request.abortableTasks;
    if (abortableTasks.size > 0) {
      if (request.type === PRERENDER) {
        // When prerendering with halt semantics we simply halt the task
        // and leave the reference unfulfilled.
        abortableTasks.forEach(task => haltTask(task, request));
        scheduleWork(() => finishHalt(request, abortableTasks));
      } else {
        const error =
          reason === undefined
            ? new Error(
                'The render was aborted by the server without a reason.',
              )
            : typeof reason === 'object' &&
                reason !== null &&
                typeof reason.then === 'function'
              ? new Error(
                  'The render was aborted by the server with a promise.',
                )
              : reason;
        const digest = logRecoverableError(request, error, null);
        // When rendering we produce a shared error chunk and then
        // fulfill each task with a reference to that chunk.
        const errorId = request.nextChunkId++;
        request.fatalError = errorId;
        request.pendingChunks++;
        emitErrorChunk(request, errorId, digest, error, false, null);
        abortableTasks.forEach(task => abortTask(task, request, errorId));
        scheduleWork(() => finishAbort(request, abortableTasks, errorId));
      }
    } else {
      completeWork(request);
      const onAllReady = request.onAllReady;
      onAllReady();
      flushCompletedChunks(request);
    }
  } catch (error) {
    logRecoverableError(request, error, null);
    fatalError(request, error);
  }
}

function fromHex(str: string): number {
  return parseInt(str, 16);
}

export function resolveDebugMessage(request: Request, message: string): void {
  if (!__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'resolveDebugMessage should never be called in production mode. This is a bug in React.',
    );
  }
  const deferredDebugObjects = request.deferredDebugObjects;
  if (deferredDebugObjects === null) {
    throw new Error(
      "resolveDebugMessage/closeDebugChannel should not be called for a Request that wasn't kept alive. This is a bug in React.",
    );
  }
  if (message === '') {
    closeDebugChannel(request);
    return;
  }
  // This function lets the client ask for more data lazily through the debug channel.
  const command = message.charCodeAt(0);
  const ids = message.slice(2).split(',').map(fromHex);
  switch (command) {
    case 82 /* "R" */:
      // Release IDs
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        const retainedValue = deferredDebugObjects.retained.get(id);
        if (retainedValue !== undefined) {
          // We're no longer blocked on this. We won't emit it.
          request.pendingDebugChunks--;
          deferredDebugObjects.retained.delete(id);
          deferredDebugObjects.existing.delete(retainedValue);
          completeWork(request);
          enqueueFlush(request);
        }
      }
      break;
    case 81 /* "Q" */:
      // Query IDs
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        const retainedValue = deferredDebugObjects.retained.get(id);
        if (retainedValue !== undefined) {
          // If we still have this object, and haven't emitted it before, emit it on the stream.
          const counter = {objectLimit: 10};
          deferredDebugObjects.retained.delete(id);
          deferredDebugObjects.existing.delete(retainedValue);
          emitOutlinedDebugModelChunk(request, id, counter, retainedValue);
          completeWork(request);
          enqueueFlush(request);
        }
      }
      break;
    case 80 /* "P" */:
      // Query Promise IDs
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        const retainedValue = deferredDebugObjects.retained.get(id);
        if (retainedValue !== undefined) {
          // If we still have this Promise, and haven't emitted it before, wait for it
          // and then emit it on the stream.
          const counter = {objectLimit: 10};
          deferredDebugObjects.retained.delete(id);
          emitRequestedDebugThenable(
            request,
            id,
            counter,
            retainedValue as any,
          );
        }
      }
      break;
    default:
      throw new Error(
        'Unknown command. The debugChannel was not wired up properly.',
      );
  }
}

export function closeDebugChannel(request: Request): void {
  if (!__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'closeDebugChannel should never be called in production mode. This is a bug in React.',
    );
  }
  // This clears all remaining deferred objects, potentially resulting in the completion of the Request.
  const deferredDebugObjects = request.deferredDebugObjects;
  if (deferredDebugObjects === null) {
    throw new Error(
      "resolveDebugMessage/closeDebugChannel should not be called for a Request that wasn't kept alive. This is a bug in React.",
    );
  }
  deferredDebugObjects.retained.forEach((value, id) => {
    request.pendingDebugChunks--;
    deferredDebugObjects.retained.delete(id);
    deferredDebugObjects.existing.delete(value);
  });
  completeWork(request);
  enqueueFlush(request);
}
