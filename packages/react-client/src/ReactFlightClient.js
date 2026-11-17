/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {
  JSONValue,
  Thenable,
  ReactDebugInfo,
  ReactDebugInfoEntry,
  ReactComponentInfo,
  ReactAsyncInfo,
  ReactIOInfo,
  ReactStackTrace,
  ReactFunctionLocation,
  ReactErrorInfoDev,
} from 'shared/ReactTypes';
import type {LazyComponent} from 'react/src/ReactLazy';

import type {
  ClientReference,
  ClientReferenceMetadata,
  ServerConsumerModuleMap,
  ServerManifest,
  StringDecoder,
  ModuleLoading,
} from './ReactFlightClientConfig';

import type {
  HintCode,
  HintModel,
} from 'react-server/src/ReactFlightServerConfig';

import type {
  CallServerCallback,
  EncodeFormActionCallback,
} from './ReactFlightReplyClient';

import type {TemporaryReferenceSet} from './ReactFlightTemporaryReferences';

import {
  enableProfilerTimer,
  enableComponentPerformanceTrack,
  enableFlightWeakThenables,
  enableFlightObjectReferences,
  enableFlightLedgers,
} from 'shared/ReactFeatureFlags';

import {
  resolveClientReference,
  resolveServerReference,
  preloadModule,
  requireModule,
  getModuleDebugInfo,
  dispatchHint,
  readPartialStringChunk,
  readFinalStringChunk,
  createStringDecoder,
  prepareDestinationForModule,
  bindToConsole,
  rendererVersion,
  rendererPackageName,
  checkEvalAvailabilityOnceDev,
  usedWithSSR,
} from './ReactFlightClientConfig';

import {
  createBoundServerReference,
  registerBoundServerReference,
  createServerObjectReference,
} from './ReactFlightReplyClient';

import {readTemporaryReference} from './ReactFlightTemporaryReferences';

import {
  markAllTracksInOrder,
  logComponentRender,
  logDedupedComponentRender,
  logComponentAborted,
  logComponentErrored,
  logIOInfo,
  logIOInfoErrored,
  logComponentAwait,
  logComponentAwaitAborted,
  logComponentAwaitErrored,
} from './ReactFlightPerformanceTrack';

import {
  REACT_LAZY_TYPE,
  REACT_ELEMENT_TYPE,
  ASYNC_ITERATOR,
  REACT_FRAGMENT_TYPE,
  REACT_LEDGER_TOTAL_TYPE,
} from 'shared/ReactSymbols';

import type {
  LedgerKind,
  LedgerCell,
  Ledger,
  LedgerUnitDeclaration,
  LedgerReferencesRow,
  UnitRecord,
  LedgerGraph,
  DecodedLedgerTotal,
} from 'react-server/src/ReactFlightLedgers';
import {
  BIT_LEDGER,
  MASK_LEDGER,
  MIN_LEDGER,
  MAX_LEDGER,
  SET_LEDGER,
  createLedgerCell,
  cloneLedgerCellValue,
  readLedgerTotal,
} from 'react-server/src/ReactFlightLedgers';

import getComponentNameFromType from 'shared/getComponentNameFromType';

import {getOwnerStackByComponentInfoInDev} from 'shared/ReactComponentInfoStack';

import hasOwnProperty from 'shared/hasOwnProperty';

import getPrototypeOf from 'shared/getPrototypeOf';

import {injectInternals} from './ReactFlightClientDevToolsHook';

import {OMITTED_PROP_ERROR} from 'shared/ReactFlightPropertyAccess';

import type {WaitForestNode} from 'shared/ReactFlightWaitForest';
import {findWaitRoot, linkWait, cutWait} from 'shared/ReactFlightWaitForest';

import ReactVersion from 'shared/ReactVersion';

import isArray from 'shared/isArray';

import * as React from 'react';

import type {SharedStateServer} from 'react/src/ReactSharedInternalsServer';
import type {SharedStateClient} from 'react/src/ReactSharedInternalsClient';

// TODO: This is an unfortunate hack. We shouldn't feature detect the internals
// like this. It's just that for now we support the same build of the Flight
// client both in the RSC environment, in the SSR environments as well as the
// browser client. We should probably have a separate RSC build. This is DEV
// only though.
const ReactSharedInteralsServer: void | SharedStateServer = (React as any)
  .__SERVER_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
const ReactSharedInternals: SharedStateServer | SharedStateClient =
  React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE ||
  ReactSharedInteralsServer;

export type {CallServerCallback, EncodeFormActionCallback};

interface FlightStreamController {
  enqueueValue(value: any): void;
  enqueueModel(json: UninitializedModel): void;
  close(json: UninitializedModel): void;
  error(error: Error): void;
}

type UninitializedModel = string;

type ProfilingResult = {
  track: number,
  endTime: number,
  component: null | ReactComponentInfo,
};

const ROW_ID = 0;
const ROW_TAG = 1;
const ROW_LENGTH = 2;
const ROW_CHUNK_BY_NEWLINE = 3;
const ROW_CHUNK_BY_LENGTH = 4;

type RowParserState = 0 | 1 | 2 | 3 | 4;

const PENDING = 'pending';
// A weak Promise reference. Behaves like PENDING except that when the stream
// closes it transitions to HALTED instead of erroring, because the server
// may intentionally never emit it. Only used when enableFlightWeakThenables
// is on.
const PENDING_WEAK = 'pending_weak';
const BLOCKED = 'blocked';
const RESOLVED_MODEL = 'resolved_model';
const RESOLVED_MODULE = 'resolved_module';
const RESOLVED_LEDGER = 'resolved_ledger';
const INITIALIZED = 'fulfilled';
const ERRORED = 'rejected';
// Means it never resolves, even when the connection closes. The shared
// terminal state of a weak chunk that didn't settle before close, of any
// pending chunk at close when partial streams are allowed, and of DEV-only
// debug halts.
const HALTED = 'halted';

const __PROTO__ = '__proto__';

const ObjectPrototype = Object.prototype;
const ArrayPrototype = Array.prototype;

type RESPONSE_SYMBOL_TYPE = 'RESPONSE_SYMBOL'; // Fake symbol type.
const RESPONSE_SYMBOL: RESPONSE_SYMBOL_TYPE = Symbol() as any;

type PendingChunk<T> = {
  status: 'pending',
  value: null | Array<InitializationReference | (T => mixed)>,
  reason: null | Array<InitializationReference | (mixed => mixed)>,
  _children: Array<SomeChunk<any>> | ProfilingResult, // Profiling-only
  _debugChunk: null | SomeChunk<ReactDebugInfoEntry>, // DEV-only
  _debugInfo: ReactDebugInfo, // DEV-only
  then(resolve: (T) => mixed, reject?: (mixed) => mixed): void,
};
type PendingWeakChunk<T> = {
  status: 'pending_weak',
  value: null | Array<InitializationReference | (T => mixed)>,
  reason: null | Array<InitializationReference | (mixed => mixed)>,
  _children: Array<SomeChunk<any>> | ProfilingResult, // Profiling-only
  _debugChunk: null | SomeChunk<ReactDebugInfoEntry>, // DEV-only
  _debugInfo: ReactDebugInfo, // DEV-only
  then(resolve: (T) => mixed, reject?: (mixed) => mixed): void,
};
type BlockedChunk<T> = {
  status: 'blocked',
  value: null | Array<InitializationReference | (T => mixed)>,
  reason: null | Array<InitializationReference | (mixed => mixed)>,
  _children: Array<SomeChunk<any>> | ProfilingResult, // Profiling-only
  _debugChunk: null, // DEV-only
  _debugInfo: ReactDebugInfo, // DEV-only
  _receivedDebugInfo: null | Set<ReactDebugInfoEntry>, // DEV-only
  then(resolve: (T) => mixed, reject?: (mixed) => mixed): void,
};
type ResolvedModelChunk<T> = {
  status: 'resolved_model',
  value: UninitializedModel,
  reason: {[RESPONSE_SYMBOL_TYPE]: Response},
  _children: Array<SomeChunk<any>> | ProfilingResult, // Profiling-only
  _debugChunk: null | SomeChunk<ReactDebugInfoEntry>, // DEV-only
  _debugInfo: ReactDebugInfo, // DEV-only
  then(resolve: (T) => mixed, reject?: (mixed) => mixed): void,
};
type ResolvedModuleChunk<T> = {
  status: 'resolved_module',
  value: ClientReference<T>,
  reason: null,
  _children: Array<SomeChunk<any>> | ProfilingResult, // Profiling-only
  _debugChunk: null, // DEV-only
  _debugInfo: ReactDebugInfo, // DEV-only
  then(resolve: (T) => mixed, reject?: (mixed) => mixed): void,
};
type ResolvedLedgerChunk<T> = {
  status: 'resolved_ledger',
  value: LedgerTotalRecord,
  reason: null | Response, // DEV-only
  _children: Array<SomeChunk<any>> | ProfilingResult, // Profiling-only
  _debugChunk: null, // DEV-only
  _debugInfo: ReactDebugInfo, // DEV-only
  then(resolve: (T) => mixed, reject?: (mixed) => mixed): void,
};
type InitializedChunk<T> = {
  status: 'fulfilled',
  value: T,
  reason: null | FlightStreamController,
  _children: Array<SomeChunk<any>> | ProfilingResult, // Profiling-only
  _debugChunk: null, // DEV-only
  _debugInfo: ReactDebugInfo, // DEV-only
  then(resolve: (T) => mixed, reject?: (mixed) => mixed): void,
};
type InitializedStreamChunk<
  T: ReadableStream | $AsyncIterable<any, any, void>,
> = {
  status: 'fulfilled',
  value: T,
  reason: FlightStreamController,
  _children: Array<SomeChunk<any>> | ProfilingResult, // Profiling-only
  _debugChunk: null, // DEV-only
  _debugInfo: ReactDebugInfo, // DEV-only
  then(resolve: (ReadableStream) => mixed, reject?: (mixed) => mixed): void,
};
type ErroredChunk<T> = {
  status: 'rejected',
  value: null,
  reason: mixed,
  _children: Array<SomeChunk<any>> | ProfilingResult, // Profiling-only
  _debugChunk: null, // DEV-only
  _debugInfo: ReactDebugInfo, // DEV-only
  then(resolve: (T) => mixed, reject?: (mixed) => mixed): void,
};
type HaltedChunk<T> = {
  status: 'halted',
  value: null,
  reason: null,
  _children: Array<SomeChunk<any>> | ProfilingResult, // Profiling-only
  _debugChunk: null, // DEV-only
  _debugInfo: ReactDebugInfo, // DEV-only
  then(resolve: (T) => mixed, reject?: (mixed) => mixed): void,
};
type SomeChunk<T> =
  | PendingChunk<T>
  | PendingWeakChunk<T>
  | BlockedChunk<T>
  | ResolvedModelChunk<T>
  | ResolvedModuleChunk<T>
  | ResolvedLedgerChunk<T>
  | InitializedChunk<T>
  | ErroredChunk<T>
  | HaltedChunk<T>;

// $FlowFixMe[missing-this-annot]
function ReactPromise(status: any, value: any, reason: any) {
  this.status = status;
  this.value = value;
  this.reason = reason;
  if (enableProfilerTimer && enableComponentPerformanceTrack) {
    this._children = [];
  }
  if (__DEV__) {
    this._debugChunk = null;
    this._debugInfo = [];
    this._receivedDebugInfo = null;
  }
}
// We subclass Promise.prototype so that we get other methods like .catch
ReactPromise.prototype = Object.create(Promise.prototype) as any;
// TODO: This doesn't return a new Promise chain unlike the real .then
function reactPromiseThen<T>(
  this: SomeChunk<T>,
  resolve: (value: T) => mixed,
  reject?: (reason: mixed) => mixed,
) {
  const chunk: SomeChunk<T> = this;
  // If we have resolved content, we try to initialize it first which
  // might put us back into one of the other states.
  switch (chunk.status) {
    case RESOLVED_MODEL:
      initializeModelChunk(chunk);
      break;
    case RESOLVED_MODULE:
      initializeModuleChunk(chunk);
      break;
    case RESOLVED_LEDGER:
      initializeLedgerChunk(chunk);
      break;
  }
  if (__DEV__) {
    // Because only native Promises get picked up when we're awaiting we need to wrap
    // this in a native Promise in DEV. This means that these callbacks are no longer sync
    // but the lazy initialization is still sync and the .value can be inspected after,
    // allowing it to be read synchronously anyway.
    const resolveCallback = resolve;
    const rejectCallback = reject;
    const wrapperPromise: Promise<T> = new Promise((res, rej) => {
      resolve = value => {
        // $FlowFixMe[prop-missing]
        wrapperPromise._debugInfo = this._debugInfo;
        res(value);
      };
      reject = reason => {
        // $FlowFixMe[prop-missing]
        wrapperPromise._debugInfo = this._debugInfo;
        rej(reason);
      };
    });
    wrapperPromise.then(resolveCallback, rejectCallback);
  }
  // The status might have changed after initialization.
  switch (chunk.status) {
    case INITIALIZED:
      if (typeof resolve === 'function') {
        if (pendingCallbacks !== null) {
          // Callbacks that were added before this one are still waiting to be
          // called. This one is called after them.
          pendingCallbacks.push({callbacks: [resolve], value: chunk.value});
        } else {
          resolve(chunk.value);
        }
      }
      break;
    case PENDING:
    case PENDING_WEAK:
    case BLOCKED:
      if (typeof resolve === 'function') {
        if (chunk.value === null) {
          chunk.value = [] as Array<InitializationReference | (T => mixed)>;
        }
        chunk.value.push(resolve);
      }
      if (typeof reject === 'function') {
        if (chunk.reason === null) {
          chunk.reason = [] as Array<
            InitializationReference | (mixed => mixed),
          >;
        }
        chunk.reason.push(reject);
      }
      break;
    case HALTED: {
      break;
    }
    default:
      if (typeof reject === 'function') {
        if (pendingCallbacks !== null) {
          pendingCallbacks.push({callbacks: [reject], value: chunk.reason});
        } else {
          reject(chunk.reason);
        }
      }
      break;
  }
}
// The shadowing `then` must be defined with `Object.defineProperty` instead of
// assignment. Assignment would throw when `Promise.prototype` is frozen (e.g.
// by SES lockdown) because assigning over an inherited non-writable property
// is rejected.
Object.defineProperty(ReactPromise.prototype, 'then', {
  writable: true,
  enumerable: true,
  configurable: true,
  value: reactPromiseThen,
});

export type FindSourceMapURLCallback = (
  fileName: string,
  environmentName: string,
) => null | string;

export type DebugChannelCallback = (message: string) => void;

export type DebugChannel = {
  hasReadable: boolean,
  callback: DebugChannelCallback | null,
};

type QueuedReference = {
  reference: InitializationReference,
  value: any,
  isConstructor: boolean,
};

// Null `chunk` means rejection, with the error in `value`.
type ChunkListeners = {
  listeners: Array<InitializationReference | (any => mixed)>,
  value: any,
  chunk: null | InitializedChunk<any>,
};

type QueuedCallbacks = {
  callbacks: Array<(any) => mixed>,
  value: any,
};

// The queue that holds callbacks which have not been called yet, if there is
// one. `then` on a Promise that has settled adds to it, so that a callback is
// never called before one that was added earlier.
let pendingCallbacks: null | Array<QueuedCallbacks> = null;

type Response = {
  _bundlerConfig: ServerConsumerModuleMap,
  _serverReferenceConfig: null | ServerManifest,
  _moduleLoading: ModuleLoading,
  _callServer: CallServerCallback,
  _encodeFormAction: void | EncodeFormActionCallback,
  _nonce: ?string,
  _chunks: Map<number, SomeChunk<any>>,
  _handlers: WeakMap<SomeChunk<any>, InitializationHandler>,
  _queuedReferences: null | Array<QueuedReference>,
  _continuingReferences: boolean,
  _queuedChunkListeners: null | Array<ChunkListeners>,
  _flushingChunkListeners: boolean,
  _queuedGroupChecks: Array<BlockedGroup>,
  _queuedCallbacks: Array<QueuedCallbacks>,
  _workDepth: number,
  _flushingGroupChecks: boolean,
  _stringDecoder: StringDecoder,
  _closed: boolean,
  _closedReason: mixed,
  _allowPartialStream: boolean,
  _tempRefs: void | TemporaryReferenceSet, // the set temporary references can be resolved from
  _ledgers: null | ResponseLedgers,
  // Runs hints and module preinits in the reader's context. Null when the rows
  // come from a stream, where they run in the context that reads the stream.
  // Only builds used with SSR have a reader in the same process.
  _readerContext: null | ((task: () => void) => void),
  _timeOrigin: number, // Profiling-only
  _pendingInitialRender: null | TimeoutID, // Profiling-only,
  _pendingChunks: number, // DEV-only
  // Null means a readable debug channel was supplied, so missing metadata must
  // not be ignored. Otherwise, the set records missing chunk IDs. Closing the
  // response clears _debugChannel, so this preserves the original choice.
  _missingChunks: null | Set<number>, // DEV-only
  _weakResponse: WeakResponse, // DEV-only
  _debugRootOwner?: null | ReactComponentInfo, // DEV-only
  _debugRootStack?: null | Error, // DEV-only
  _debugRootTask?: null | ConsoleTask, // DEV-only
  _debugRequestId: string | void, // DEV-only
  _debugStartTime: number, // DEV-only
  _debugEndTime: null | number, // DEV-only
  _debugIOStarted: boolean, // DEV-only
  _debugFindSourceMapURL?: void | FindSourceMapURLCallback, // DEV-only
  _debugChannel?: void | DebugChannel, // DEV-only
  _blockedConsole?: null | SomeChunk<ConsoleEntry>, // DEV-only
  _replayConsole: boolean, // DEV-only
  _rootEnvironmentName: string, // DEV-only, the requested environment name.
};

// This indirection exists only to clean up DebugChannel when all Lazy References are GC:ed.
// Therefore we only use the indirection in DEV.
type WeakResponse = {
  weak: WeakRef<Response>,
  response: null | Response, // This is null when there are no pending chunks.
};

export type {WeakResponse as Response};

function hasGCedResponse(weakResponse: WeakResponse): boolean {
  return __DEV__ && weakResponse.weak.deref() === undefined;
}

function unwrapWeakResponse(weakResponse: WeakResponse): Response {
  if (__DEV__) {
    const response = weakResponse.weak.deref();
    if (response === undefined) {
      // eslint-disable-next-line react-internal/prod-error-codes
      throw new Error(
        'We did not expect to receive new data after GC:ing the response.',
      );
    }
    return response;
  } else {
    return weakResponse as any; // In prod we just use the real Response directly.
  }
}

function getWeakResponse(response: Response): WeakResponse {
  if (__DEV__) {
    return response._weakResponse;
  } else {
    return response as any; // In prod we just use the real Response directly.
  }
}

function closeDebugChannel(debugChannel: DebugChannel): void {
  if (debugChannel.callback) {
    debugChannel.callback('');
  }
}

// If FinalizationRegistry doesn't exist, we cannot use the debugChannel.
const debugChannelRegistry =
  __DEV__ && typeof FinalizationRegistry === 'function'
    ? new FinalizationRegistry(closeDebugChannel)
    : null;

function readChunk<T>(chunk: SomeChunk<T>): T {
  // If we have resolved content, we try to initialize it first which
  // might put us back into one of the other states.
  switch (chunk.status) {
    case RESOLVED_MODEL:
      initializeModelChunk(chunk);
      break;
    case RESOLVED_MODULE:
      initializeModuleChunk(chunk);
      break;
    case RESOLVED_LEDGER:
      initializeLedgerChunk(chunk);
      break;
  }
  // The status might have changed after initialization.
  switch (chunk.status) {
    case INITIALIZED:
      return chunk.value;
    case PENDING:
    case PENDING_WEAK:
    case BLOCKED:
    case HALTED:
      // eslint-disable-next-line no-throw-literal
      throw chunk as any as Thenable<T>;
    default:
      throw chunk.reason;
  }
}

// Returns a strong reference that keeps a response alive while nothing else
// does. In DEV a response is only held weakly once no chunks are pending.
export function retainResponse(weakResponse: WeakResponse): mixed {
  return unwrapWeakResponse(weakResponse);
}

export function getRoot<T>(weakResponse: WeakResponse): Thenable<T> {
  const response = unwrapWeakResponse(weakResponse);
  const chunk = getChunk(response, 0);
  return chunk as any;
}

function retainPendingChunk(response: Response): void {
  if (__DEV__) {
    // Retain a strong reference to the Response while we wait for the result.
    if (response._pendingChunks++ === 0) {
      response._weakResponse.response = response;
      if (response._pendingInitialRender !== null) {
        clearTimeout(response._pendingInitialRender);
        response._pendingInitialRender = null;
      }
    }
  }
}

function createPendingChunk<T>(response: Response): PendingChunk<T> {
  retainPendingChunk(response);
  // $FlowFixMe[invalid-constructor] Flow doesn't support functions as constructors
  return new ReactPromise(PENDING, null, null);
}

function createPendingWeakChunk<T>(response: Response): PendingWeakChunk<T> {
  // Unlike a regular pending chunk, a weak chunk may never settle, so it
  // doesn't retain a strong reference to the Response while it waits.
  // $FlowFixMe[invalid-constructor] Flow doesn't support functions as constructors
  return new ReactPromise(PENDING_WEAK, null, null);
}

function releasePendingChunk(response: Response, chunk: SomeChunk<any>): void {
  if (__DEV__ && chunk.status === PENDING) {
    if (--response._pendingChunks === 0) {
      // We're no longer waiting for any more chunks. We can release the strong reference
      // to the response. We'll regain it if we ask for any more data later on.
      response._weakResponse.response = null;
      // Wait a short period to see if any more chunks get asked for. E.g. by a React render.
      // These chunks might discover more pending chunks.
      // If we don't ask for more then we assume that those chunks weren't blocking initial
      // render and are excluded from the performance track.
      response._pendingInitialRender = setTimeout(
        flushInitialRenderPerformance.bind(null, response),
        100,
      );
    }
  }
}

function createHaltedChunk<T>(response: Response): HaltedChunk<T> {
  // $FlowFixMe[invalid-constructor] Flow doesn't support functions as constructors
  return new ReactPromise(HALTED, null, null);
}

// Transition a chunk to HALTED: it will never resolve, even when the
// connection closes. Clears any listeners to release their closures. Future
// .then() calls on HALTED chunks are no-ops.
function haltChunk<T>(response: Response, chunk: SomeChunk<T>): void {
  releasePendingChunk(response, chunk);
  const haltedChunk: HaltedChunk<T> = chunk as any;
  haltedChunk.status = HALTED;
  haltedChunk.value = null;
  haltedChunk.reason = null;
}

function createBlockedChunk<T>(response: Response): BlockedChunk<T> {
  // $FlowFixMe[invalid-constructor] Flow doesn't support functions as constructors
  return new ReactPromise(BLOCKED, null, null);
}

// Initializes once the module has loaded, or errors if the load fails.
function createModuleChunk(
  response: Response,
  loading: Thenable<any>,
): BlockedChunk<any> {
  const chunk: BlockedChunk<any> = createBlockedChunk(response);
  loading.then(
    () => initializeBlockedChunk(response, chunk, null, null),
    error => triggerErrorOnChunk(response, chunk, error),
  );
  return chunk;
}

function createErrorChunk<T>(
  response: Response,
  error: mixed,
): ErroredChunk<T> {
  // $FlowFixMe[invalid-constructor] Flow doesn't support functions as constructors
  return new ReactPromise(ERRORED, null, error);
}

function filterDebugInfo(
  response: Response,
  value: {_debugInfo: ReactDebugInfo, ...},
) {
  if (response._debugEndTime === null) {
    // No end time was defined, so we keep all debug info entries.
    return;
  }

  // Remove any debug info entries after the defined end time. For async info
  // that means we're including anything that was awaited before the end time,
  // but it doesn't need to be resolved before the end time.
  const relativeEndTime =
    response._debugEndTime -
    // $FlowFixMe[prop-missing]
    performance.timeOrigin;
  const debugInfo = [];
  for (let i = 0; i < value._debugInfo.length; i++) {
    const info = value._debugInfo[i];
    if (typeof info.time === 'number' && info.time > relativeEndTime) {
      break;
    }
    debugInfo.push(info);
  }
  value._debugInfo = debugInfo;
}

function pruneDebugInfoAfterError(
  response: Response,
  chunk: ErroredChunk<any>,
): void {
  if (response._debugEndTime === null) {
    return;
  }

  const relativeEndTime =
    response._debugEndTime -
    // $FlowFixMe[prop-missing]
    performance.timeOrigin;
  const debugInfo = chunk._debugInfo;
  for (let i = 0; i < debugInfo.length; i++) {
    const info = debugInfo[i];
    if (typeof info.time === 'number' && info.time > relativeEndTime) {
      // This array may already be attached to the Lazy suspended in Fizz.
      debugInfo.length = i;
      return;
    }
  }
}

function moveDebugInfoFromChunkToInnerValue<T>(
  chunk: InitializedChunk<T> | InitializedStreamChunk<any>,
  value: T,
): void {
  // Remove the debug info from the initialized chunk, and add it to the inner
  // value instead. This can be a React element, an array, or an uninitialized
  // Lazy.
  const resolvedValue = resolveLazy(value);
  if (
    typeof resolvedValue === 'object' &&
    resolvedValue !== null &&
    (isArray(resolvedValue) ||
      typeof resolvedValue[ASYNC_ITERATOR] === 'function' ||
      resolvedValue.$$typeof === REACT_ELEMENT_TYPE ||
      resolvedValue.$$typeof === REACT_LAZY_TYPE)
  ) {
    const debugInfo = chunk._debugInfo.splice(0);
    if (isArray(resolvedValue._debugInfo)) {
      // $FlowFixMe[method-unbinding]
      resolvedValue._debugInfo.unshift.apply(
        resolvedValue._debugInfo,
        debugInfo,
      );
    } else if (!Object.isFrozen(resolvedValue)) {
      Object.defineProperty(resolvedValue as any, '_debugInfo', {
        configurable: false,
        enumerable: false,
        writable: true,
        value: debugInfo,
      });
    }
    // TODO: If the resolved value is a frozen element (e.g. a client-created
    // element from a temporary reference, or a JSX element exported as a client
    // reference), server debug info is currently dropped because the element
    // can't be mutated. We should probably clone the element so each rendering
    // context gets its own mutable copy with the correct debug info.
  }
}

function processChunkDebugInfo<T>(
  response: Response,
  chunk: InitializedChunk<T> | InitializedStreamChunk<any>,
  value: T,
): void {
  filterDebugInfo(response, chunk);
  moveDebugInfoFromChunkToInnerValue(chunk, value);
}

// Wakes the listeners of a chunk that was initialized, or that failed if
// `chunk` is null. The error is then in `value`.
function wakeChunk<T>(
  response: Response,
  listeners: Array<InitializationReference | (T => mixed)>,
  value: T,
  chunk: null | InitializedChunk<T>,
): void {
  if (response._flushingChunkListeners) {
    const queued = response._queuedChunkListeners;
    if (queued === null) {
      response._queuedChunkListeners = [{listeners, value, chunk}];
    } else {
      queued.push({listeners, value, chunk});
    }
    return;
  }
  response._flushingChunkListeners = true;
  response._workDepth++;
  let next = 0;
  try {
    for (;;) {
      let callbacks: null | Array<(any) => mixed> = null;
      for (let i = 0; i < listeners.length; i++) {
        const listener = listeners[i];
        if (typeof listener === 'function') {
          if (callbacks === null) {
            callbacks = [listener];
          } else {
            callbacks.push(listener);
          }
        } else if (chunk === null) {
          rejectReference(response, listener.handler, value);
        } else {
          releaseReference(response, listener, chunk);
        }
      }
      if (callbacks !== null) {
        response._queuedCallbacks.push({callbacks, value});
        pendingCallbacks = response._queuedCallbacks;
      }
      if (__DEV__ && chunk !== null) {
        processChunkDebugInfo(response, chunk, value);
      }
      const queued = response._queuedChunkListeners;
      if (queued === null || next === queued.length) {
        break;
      }
      const notification = queued[next++];
      listeners = notification.listeners;
      value = notification.value;
      chunk = notification.chunk;
    }
  } finally {
    response._queuedChunkListeners = null;
    response._flushingChunkListeners = false;
    response._workDepth--;
  }
  flushGroupChecks(response);
}

function rejectChunk(
  response: Response,
  listeners: Array<InitializationReference | (mixed => mixed)>,
  error: mixed,
): void {
  wakeChunk(response, listeners, error, null);
}

function wakeChunkIfInitialized<T>(
  response: Response,
  chunk: SomeChunk<T>,
  resolveListeners: Array<InitializationReference | (T => mixed)>,
  rejectListeners: null | Array<InitializationReference | (mixed => mixed)>,
): void {
  switch (chunk.status) {
    case INITIALIZED:
      wakeChunk(response, resolveListeners, chunk.value, chunk);
      break;
    case ERRORED:
      if (rejectListeners) {
        rejectChunk(response, rejectListeners, chunk.reason);
      }
      break;
  }
}

function triggerErrorOnChunk<T>(
  response: Response,
  chunk: SomeChunk<T>,
  error: mixed,
): void {
  if (
    chunk.status !== PENDING &&
    chunk.status !== PENDING_WEAK &&
    chunk.status !== BLOCKED
  ) {
    // If we get more data to an already resolved ID, we assume that it's
    // a stream chunk since any other row shouldn't have more than one entry.
    const streamChunk: InitializedStreamChunk<any> = chunk as any;
    const controller = streamChunk.reason;
    // $FlowFixMe[incompatible-type]: The error method should accept mixed.
    controller.error(error);
    return;
  }
  releasePendingChunk(response, chunk);
  const listeners = chunk.reason;

  if (__DEV__ && (chunk.status === PENDING || chunk.status === PENDING_WEAK)) {
    // Lazily initialize any debug info and block the initializing chunk on any unresolved entries.
    if (chunk._debugChunk != null) {
      const prevHandler = initializingHandler;
      const prevChunk = initializingChunk;
      initializingHandler = null;
      const cyclicChunk: BlockedChunk<T> = chunk as any;
      cyclicChunk.status = BLOCKED;
      cyclicChunk.value = null;
      cyclicChunk.reason = null;
      if ((enableProfilerTimer && enableComponentPerformanceTrack) || __DEV__) {
        initializingChunk = cyclicChunk;
      }
      try {
        initializeDebugChunk(response, chunk);
        if (initializingHandler !== null) {
          if (initializingHandler.errored) {
            // Ignore error parsing debug info, we'll report the original error instead.
          } else if (initializingHandler.deps > 0) {
            // TODO: Block the resolution of the error until all the debug info has loaded.
            // We currently don't have a way to throw an error after all dependencies have
            // loaded because we currently treat errors as immediately cancelling the handler.
          }
        }
      } finally {
        initializingHandler = prevHandler;
        initializingChunk = prevChunk;
      }
    }
  }

  const erroredChunk: ErroredChunk<T> = chunk as any;
  erroredChunk.status = ERRORED;
  erroredChunk.reason = error;
  if (__DEV__) {
    pruneDebugInfoAfterError(response, erroredChunk);
  }
  if (listeners !== null) {
    rejectChunk(response, listeners, error);
  }
}

function createResolvedModelChunk<T>(
  response: Response,
  value: UninitializedModel,
): ResolvedModelChunk<T> {
  // $FlowFixMe[invalid-constructor] Flow doesn't support functions as constructors
  return new ReactPromise(RESOLVED_MODEL, value, {[RESPONSE_SYMBOL]: response});
}

function createResolvedModuleChunk<T>(
  response: Response,
  value: ClientReference<T>,
): ResolvedModuleChunk<T> {
  // $FlowFixMe[invalid-constructor] Flow doesn't support functions as constructors
  return new ReactPromise(RESOLVED_MODULE, value, null);
}

function createInitializedTextChunk(
  response: Response,
  value: string,
): InitializedChunk<string> {
  // $FlowFixMe[invalid-constructor] Flow doesn't support functions as constructors
  return new ReactPromise(INITIALIZED, value, null);
}

function createInitializedBufferChunk(
  response: Response,
  value: $ArrayBufferView | ArrayBuffer,
): InitializedChunk<Uint8Array> {
  // $FlowFixMe[invalid-constructor] Flow doesn't support functions as constructors
  return new ReactPromise(INITIALIZED, value, null);
}

function createInitializedIteratorResultChunk<T>(
  response: Response,
  value: T,
  done: boolean,
): InitializedChunk<IteratorResult<T, T>> {
  // $FlowFixMe[invalid-constructor] Flow doesn't support functions as constructors
  return new ReactPromise(INITIALIZED, {done: done, value: value}, null);
}

function createInitializedStreamChunk<
  T: ReadableStream | $AsyncIterable<any, any, void>,
>(
  response: Response,
  value: T,
  controller: FlightStreamController,
): InitializedChunk<T> {
  if (__DEV__) {
    // Retain a strong reference to the Response while we wait for chunks.
    if (response._pendingChunks++ === 0) {
      response._weakResponse.response = response;
    }
  }
  // We use the reason field to stash the controller since we already have that
  // field. It's a bit of a hack but efficient.
  // $FlowFixMe[invalid-constructor] Flow doesn't support functions as constructors
  return new ReactPromise(INITIALIZED, value, controller);
}

function createResolvedIteratorResultChunk<T>(
  response: Response,
  value: UninitializedModel,
  done: boolean,
): ResolvedModelChunk<IteratorResult<T, T>> {
  // To reuse code as much code as possible we add the wrapper element as part of the JSON.
  const iteratorResultJSON =
    (done ? '{"done":true,"value":' : '{"done":false,"value":') + value + '}';
  // $FlowFixMe[invalid-constructor] Flow doesn't support functions as constructors
  return new ReactPromise(RESOLVED_MODEL, iteratorResultJSON, {
    [RESPONSE_SYMBOL]: response,
  });
}

function resolveIteratorResultChunk<T>(
  response: Response,
  chunk: SomeChunk<IteratorResult<T, T>>,
  value: UninitializedModel,
  done: boolean,
): void {
  // To reuse code as much code as possible we add the wrapper element as part of the JSON.
  const iteratorResultJSON =
    (done ? '{"done":true,"value":' : '{"done":false,"value":') + value + '}';
  resolveModelChunk(response, chunk, iteratorResultJSON);
}

function resolveModelChunk<T>(
  response: Response,
  chunk: SomeChunk<T>,
  value: UninitializedModel,
): void {
  if (chunk.status !== PENDING && chunk.status !== PENDING_WEAK) {
    // If we get more data to an already resolved ID, we assume that it's
    // a stream chunk since any other row shouldn't have more than one entry.
    const streamChunk: InitializedStreamChunk<any> = chunk as any;
    const controller = streamChunk.reason;
    controller.enqueueModel(value);
    return;
  }
  releasePendingChunk(response, chunk);
  const resolveListeners = chunk.value;
  const rejectListeners = chunk.reason;
  const resolvedChunk: ResolvedModelChunk<T> = chunk as any;
  resolvedChunk.status = RESOLVED_MODEL;
  resolvedChunk.value = value;
  resolvedChunk.reason = {[RESPONSE_SYMBOL]: response};
  if (resolveListeners !== null) {
    // This is unfortunate that we're reading this eagerly if
    // we already have listeners attached since they might no
    // longer be rendered or might not be the highest pri.
    // The listeners stay on the chunk during the parse. If the chunk stays
    // blocked, they are woken when it is initialized later.
    initializeModelChunk(resolvedChunk, resolveListeners, rejectListeners);
  }
}

function resolveModuleChunk<T>(
  response: Response,
  chunk: SomeChunk<T>,
  value: ClientReference<T>,
): void {
  if (
    chunk.status !== PENDING &&
    chunk.status !== PENDING_WEAK &&
    chunk.status !== BLOCKED
  ) {
    // We already resolved. We didn't expect to see this.
    return;
  }
  releasePendingChunk(response, chunk);
  const resolveListeners = chunk.value;
  const rejectListeners = chunk.reason;
  const resolvedChunk: ResolvedModuleChunk<T> = chunk as any;
  resolvedChunk.status = RESOLVED_MODULE;
  resolvedChunk.value = value;
  resolvedChunk.reason = null;
  if (__DEV__) {
    const debugInfo = getModuleDebugInfo(value);
    if (debugInfo !== null) {
      // Add to the live set if it was already initialized.
      // $FlowFixMe[method-unbinding]
      resolvedChunk._debugInfo.push.apply(resolvedChunk._debugInfo, debugInfo);
    }
  }
  if (resolveListeners !== null) {
    initializeModuleChunk(resolvedChunk);
    wakeChunkIfInitialized(response, chunk, resolveListeners, rejectListeners);
  }
}

// Until a reference is fulfilled, its slot holds the reference object itself.
// This tag tells it apart from a parsed value.
const UNFULFILLED_REFERENCE_TYPE: symbol = Symbol('react.flight.reference');
function isUnfulfilledReference(value: any): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    value.$$typeof === UNFULFILLED_REFERENCE_TYPE
  );
}

type InitializationReference = {
  $$typeof: symbol,
  handler: InitializationHandler,
  // The slot that the reference fills is `parentObject[key]`. `parentObject` is
  // null if the reference only waits for a chunk.
  parentObject: null | Object,
  key: string,
  map: (
    response: Response,
    model: any,
    parentObject: Object,
    key: string,
  ) => any,
  path: Array<string>,
  // The chunk the reference waits for.
  chunk: SomeChunk<any>,
  // For a Set or a Map: the collection itself. It is created empty and put in
  // the slot before its entries are fulfilled.
  collection: null | Set<any> | Map<any, any>,
  // Whether that chunk has been initialized.
  released: boolean,
  // Whether the slot holds its final value. Until then, `pathIndex` is where
  // to continue in `path`, and `listeners` are the references whose paths go
  // through this slot. In DEV, a debug entry is the exception: it counts as
  // fulfilled before it is created. See constructReference.
  fulfilled: boolean,
  pathIndex: number,
  listeners: null | Array<InitializationReference>,
  // For a reference whose value is built by `map`, like a Map: the value that
  // `map` reads, how far the search for an unfulfilled slot in it has got,
  // and the wait for a module that `map` needs, if it is still loading.
  input: any,
  inputIndex: number,
  inputNames: null | Array<string>,
  moduleWait: null | InitializationReference,
  isDebug?: boolean, // DEV-only
};
type PendingInitializationHandler = {
  parent: null | InitializationHandler,
  chunk: null | BlockedChunk<any>,
  value: any,
  // If the whole model is one reference, like `"$1"`, and it is not fulfilled
  // yet, this is that reference.
  root: null | InitializationReference,
  // The controller of a stream whose chunk is blocked on its debug info. Null
  // for every other model.
  reason: null | FlightStreamController,
  // How many of `references` are not released yet.
  deps: number,
  references: null | Array<InitializationReference>,
  // The group this handler is in. Null until its first group check.
  group: null | BlockedGroup,
  errored: false,
};
type ErroredInitializationHandler = {
  parent: null | InitializationHandler,
  chunk: null | BlockedChunk<any>,
  value: null,
  root: null | InitializationReference,
  // The error the handler was rejected with.
  reason: mixed,
  deps: number,
  references: null | Array<InitializationReference>,
  group: null | BlockedGroup,
  errored: true,
};
// Handlers whose chunks wait on each other, so they have to be initialized
// together. When two groups are merged, one of them takes all the handlers,
// and the other one points to it through `merged`.
type BlockedGroup = {
  merged: null | BlockedGroup,
  size: number,
  handlers: Array<InitializationHandler>,
  // The references of these handlers that a check has not looked at yet, and
  // the one that the group is waiting for now.
  unchecked: Array<InitializationReference>,
  waitingFor: null | InitializationReference,
  checkQueued: boolean,
  // Used by the link-cut tree in ReactFlightWaitForest.
  pathParent: null | WaitForestNode,
  pathLeft: null | WaitForestNode,
  pathRight: null | WaitForestNode,
};
type InitializationHandler =
  | PendingInitializationHandler
  | ErroredInitializationHandler;

function createInitializationHandler(
  parent: null | InitializationHandler,
  deps: number,
): PendingInitializationHandler {
  return {
    parent,
    chunk: null,
    value: null,
    root: null,
    reason: null,
    deps,
    references: null,
    group: null,
    errored: false,
  };
}

function createErroredInitializationHandler(
  reason: mixed,
): ErroredInitializationHandler {
  return {
    parent: null,
    chunk: null,
    value: null,
    root: null,
    reason,
    deps: 0,
    references: null,
    group: null,
    errored: true,
  };
}

let initializingHandler: null | InitializationHandler = null;
let initializingChunk: null | BlockedChunk<any> = null;
let isInitializingDebugInfo: boolean = false;

function initializeDebugChunk(
  response: Response,
  chunk: ResolvedModelChunk<any> | PendingChunk<any> | PendingWeakChunk<any>,
): void {
  const debugChunk = chunk._debugChunk;
  if (debugChunk !== null) {
    const debugInfo = chunk._debugInfo;
    const prevIsInitializingDebugInfo = isInitializingDebugInfo;
    isInitializingDebugInfo = true;
    try {
      if (debugChunk.status === RESOLVED_MODEL) {
        // The entry's index is its position in the chain: the older chunks
        // come first, whether they have initialized yet or not. Debug info
        // referenced by this chunk is added only once it completes, after
        // these.
        let idx = 0;
        let c = debugChunk._debugChunk;
        while (c !== null) {
          idx++;
          c = c._debugChunk;
        }
        // Initializing the model for the first time.
        initializeModelChunk(debugChunk);
        const initializedChunk = debugChunk as any as SomeChunk<any>;
        switch (initializedChunk.status) {
          case INITIALIZED: {
            debugInfo[idx] = initializeDebugInfo(
              response,
              initializedChunk.value,
            );
            break;
          }
          case BLOCKED:
          case PENDING:
          case PENDING_WEAK: {
            waitForReference(
              initializedChunk,
              debugInfo,
              '' + idx,
              response,
              initializeDebugInfo,
              [''], // path
              true,
            );
            break;
          }
          default:
            throw initializedChunk.reason;
        }
      } else if (prevIsInitializingDebugInfo) {
        // This chunk is a debug chunk itself. The entries of a chunk are
        // added in the order they were sent, so each debug chunk waits for
        // the one before it, and fails if that one failed.
        switch (debugChunk.status) {
          case BLOCKED:
          case PENDING:
          case PENDING_WEAK: {
            if (initializingHandler === null) {
              initializingHandler = createInitializationHandler(null, 0);
            }
            fulfillReferenceIfParsed(
              response,
              waitForChunk(response, initializingHandler, debugChunk),
            );
            break;
          }
          case ERRORED:
            throw debugChunk.reason;
        }
      } else {
        // The debug chunks were initialized as they arrived, before this
        // chunk had parsed, so the references that fill their entries belong
        // to no handler. This chunk's handler takes them over, because the
        // chunk is not complete until every entry is fulfilled.
        let c: null | SomeChunk<any> = debugChunk;
        while (c !== null) {
          switch (c.status) {
            case BLOCKED:
            case PENDING:
            case PENDING_WEAK:
              adoptDebugReferences(c, debugInfo);
              break;
            case ERRORED:
              throw c.reason;
          }
          c = c._debugChunk;
        }
      }
    } catch (error) {
      triggerErrorOnChunk(response, chunk, error);
    } finally {
      isInitializingDebugInfo = prevIsInitializingDebugInfo;
    }
  }
}

function adoptDebugReferences(
  debugChunk: SomeChunk<any>,
  debugInfo: Array<ReactDebugInfoEntry>,
): void {
  if (__DEV__) {
    const listeners: null | Array<InitializationReference | (any => mixed)> =
      debugChunk.value as any;
    if (listeners === null) {
      return;
    }
    for (let i = 0; i < listeners.length; i++) {
      const listener = listeners[i];
      if (
        typeof listener === 'function' ||
        listener.released ||
        listener.parentObject !== debugInfo ||
        listener.map !== initializeDebugInfo
      ) {
        continue;
      }
      const orphan = listener.handler;
      if (orphan.chunk !== null) {
        // Another chunk's handler already has this reference.
        continue;
      }
      orphan.deps--;
      const handler = addDependency();
      listener.handler = handler;
      if (handler.references === null) {
        handler.references = [listener];
      } else {
        handler.references.push(listener);
      }
    }
  }
}

// Moves a chunk to BLOCKED and makes it the chunk being initialized, before its
// model is parsed or built. The caller saves `initializingHandler` and
// `initializingChunk` before this and restores them once the chunk is complete.
// The listeners stay on the chunk while its value is parsed or built. If the
// chunk stays blocked, they are woken when it is initialized later.
function beginChunkInitialization<T>(
  response: Response,
  chunk: ResolvedModelChunk<T> | PendingChunk<T> | PendingWeakChunk<T>,
  resolveListeners: null | Array<InitializationReference | (T => mixed)>,
  rejectListeners: null | Array<InitializationReference | (mixed => mixed)>,
): BlockedChunk<T> {
  initializingHandler = null;

  // We go to the BLOCKED state until we've fully resolved this.
  // We do this before parsing in case we try to initialize the same chunk
  // while parsing the model. Such as in a cyclic reference.
  const cyclicChunk: BlockedChunk<T> = chunk as any;
  cyclicChunk.status = BLOCKED;
  cyclicChunk.value = resolveListeners;
  cyclicChunk.reason = rejectListeners;

  if ((enableProfilerTimer && enableComponentPerformanceTrack) || __DEV__) {
    initializingChunk = cyclicChunk;
  }

  if (__DEV__) {
    // Initialize any debug info and block the initializing chunk on any
    // unresolved entries.
    initializeDebugChunk(response, chunk);
    // TODO: The chunk might have transitioned to ERRORED now.
    // Should we return early if that happens?
  }
  return cyclicChunk;
}

// Completes a chunk once its model's value exists. The chunk is initialized now,
// or stays BLOCKED until the references the value is waiting on are released,
// or errors if the value's handler errored.
function completeChunkInitialization<T>(
  response: Response,
  cyclicChunk: BlockedChunk<T>,
  value: T,
): void {
  const handler = initializingHandler;
  if (handler !== null) {
    if (handler.errored) {
      // The handler errored during the parse, so `cyclicChunk` errors with
      // the same reason. `triggerErrorOnChunk` also rejects the references
      // that nested parses queued on `cyclicChunk` during the parse. No value
      // will arrive for them. `initializeDebugChunk` can have errored
      // `cyclicChunk` before the parse. That error stays.
      if ((cyclicChunk as any).status === BLOCKED) {
        triggerErrorOnChunk(response, cyclicChunk, handler.reason);
      }
      return;
    }
    // The whole model can be one reference that is not fulfilled yet. Its
    // value then arrives through that reference.
    if (isUnfulfilledReference(value)) {
      handler.value = null;
      handler.root = value as any;
    } else {
      handler.value = value;
    }
    registerHandler(response, handler, cyclicChunk);
  }

  const listeners = cyclicChunk.value;
  if (handler !== null && listeners !== null) {
    // These listeners are references to `cyclicChunk` that were made before
    // or during its parse. Its value exists now, so they can be fulfilled.
    // They are released when `cyclicChunk` is initialized.
    fulfillListenersFromModel(response, listeners, handler);
  }

  if ((cyclicChunk as any).status !== BLOCKED) {
    // Fulfilling a reference failed and errored `cyclicChunk`, or
    // `initializeDebugChunk` errored it before the parse.
    return;
  }
  if (handler !== null && handler.deps > 0) {
    // The model references chunks that are not initialized yet. `cyclicChunk`
    // stays BLOCKED until they are, or until a group check initializes it
    // together with the chunks it waits for.
    queueGroupCheck(response, handler);
    return;
  }
  if (handler !== null) {
    unregisterHandler(response, handler);
  }
  initializeBlockedChunk(response, cyclicChunk, value, null);
}

function initializeModelChunk<T>(
  chunk: ResolvedModelChunk<T>,
  resolveListeners: null | Array<InitializationReference | (T => mixed)> = null,
  rejectListeners: null | Array<
    InitializationReference | (mixed => mixed),
  > = null,
): void {
  const prevHandler = initializingHandler;
  const prevChunk = initializingChunk;

  const resolvedModel = chunk.value;
  const response = chunk.reason[RESPONSE_SYMBOL];

  const cyclicChunk = beginChunkInitialization(
    response,
    chunk,
    resolveListeners,
    rejectListeners,
  );

  response._workDepth++;
  try {
    const value: T = parseModel(response, resolvedModel);
    completeChunkInitialization(response, cyclicChunk, value);
  } catch (error) {
    if ((cyclicChunk as SomeChunk<T>).status === BLOCKED) {
      // Also rejects the listeners, which are on the chunk.
      triggerErrorOnChunk(response, cyclicChunk, error);
    } else {
      const erroredChunk: ErroredChunk<T> = chunk as any;
      erroredChunk.status = ERRORED;
      erroredChunk.reason = error;
    }
  } finally {
    initializingHandler = prevHandler;
    if ((enableProfilerTimer && enableComponentPerformanceTrack) || __DEV__) {
      initializingChunk = prevChunk;
    }
    response._workDepth--;
    flushGroupChecks(response);
  }
}

// A model row whose value a caller outside the client builds directly, instead
// of the client parsing it from JSON. See `beginRow`.
export type RowInitialization = {
  chunk: BlockedChunk<any>,
  // What the chunk was before the row began, to restore if it aborts.
  prevStatus: typeof PENDING | typeof PENDING_WEAK,
  id: number,
  prevHandler: null | InitializationHandler,
  prevChunk: null | BlockedChunk<any>,
  // Set by `failRow` when a step of the build threw. The row then errors at
  // `endRow`, as a model whose parse threw does.
  errored: boolean,
  error: mixed,
};

// Begins initializing the model row `id`, whose value the caller builds by
// calling `decodeModelString`, `beginElement` and `completeElement` before it
// calls `endRow`. This does what `resolveModelChunk` and `initializeModelChunk`
// do together, with the build in place of the parse. Returns null if the row
// has already resolved, e.g. because it's a stream, so it can only be parsed,
// or if the response has been garbage collected.
// Rows can nest: each `beginRow` is paired with its own `endRow` or `abortRow`.
export function beginRow(
  weakResponse: WeakResponse,
  id: number,
): null | RowInitialization {
  if (hasGCedResponse(weakResponse)) {
    return null;
  }
  const response = unwrapWeakResponse(weakResponse);
  const chunks = response._chunks;
  let chunk: void | SomeChunk<any> = chunks.get(id);
  let prevStatus: typeof PENDING | typeof PENDING_WEAK = PENDING;
  if (!chunk) {
    // Nothing has asked for this row yet, so it was never pending.
    chunk = createBlockedChunk(response);
    chunks.set(id, chunk);
  } else if (chunk.status === PENDING || chunk.status === PENDING_WEAK) {
    prevStatus = chunk.status;
    releasePendingChunk(response, chunk);
  } else {
    return null;
  }
  const prevHandler = initializingHandler;
  const prevChunk = initializingChunk;
  // The listeners the chunk already has stay on it during the build, as they
  // do during a parse.
  const cyclicChunk = beginChunkInitialization(
    response,
    chunk as any,
    chunk.value,
    chunk.reason,
  );
  // The build counts as work in progress until `endRow` or `abortRow`, so
  // that callbacks are not called in the middle of it.
  response._workDepth++;
  return {
    chunk: cyclicChunk,
    prevStatus,
    id,
    prevHandler,
    prevChunk,
    errored: false,
    error: null,
  };
}

// Records that a step of a row's build threw. The caller keeps building, and
// `endRow` errors the row with the first such error.
export function failRow(row: RowInitialization, error: mixed): void {
  if (!row.errored) {
    row.errored = true;
    row.error = error;
  }
}

// Ends a row begun with `beginRow`, given the value the caller built. The row
// is completed the way a parsed model is, and its listeners are woken when it
// is initialized.
export function endRow(
  weakResponse: WeakResponse,
  streamState: StreamState,
  row: RowInitialization,
  value: mixed,
): void {
  const response = unwrapWeakResponse(weakResponse);
  const chunk = row.chunk;
  try {
    if (row.errored) {
      throw row.error;
    }
    completeChunkInitialization(response, chunk, value);
  } catch (error) {
    if ((chunk as SomeChunk<any>).status === BLOCKED) {
      // Also rejects the references that rows built inside this one queued
      // on it. They can be reached without going through this row.
      triggerErrorOnChunk(response, chunk, error);
    } else {
      const erroredChunk: ErroredChunk<any> = chunk as any;
      erroredChunk.status = ERRORED;
      erroredChunk.reason = error;
    }
  } finally {
    initializingHandler = row.prevHandler;
    if ((enableProfilerTimer && enableComponentPerformanceTrack) || __DEV__) {
      initializingChunk = row.prevChunk;
    }
    response._workDepth--;
    flushGroupChecks(response);
  }
  if (__DEV__) {
    // After the listeners, like the listener `resolveModelChunk` adds.
    resolveChunkDebugInfo(response, streamState, chunk);
  }
}

// Abandons a row begun with `beginRow` whose build threw. The row goes back to
// pending, so the row the server emits for it next, usually an error, resolves
// it as it would on the wire. It keeps the listeners it had before, and the
// references that rows built inside it queued on it, since those rows can be
// reached without going through this one. If the response has already closed,
// no row will come, so it settles the way closing settled every pending chunk.
export function abortRow(
  weakResponse: WeakResponse,
  row: RowInitialization,
): void {
  const chunk: SomeChunk<any> = row.chunk;
  initializingHandler = row.prevHandler;
  if ((enableProfilerTimer && enableComponentPerformanceTrack) || __DEV__) {
    initializingChunk = row.prevChunk;
  }
  const response = unwrapWeakResponse(weakResponse);
  try {
    if (chunk.status !== BLOCKED) {
      return;
    }
    // The listeners are still on the chunk. They wait for the next row.
    const pendingChunk: PendingChunk<any> | PendingWeakChunk<any> =
      chunk as any;
    pendingChunk.status = row.prevStatus as any;
    if (row.prevStatus === PENDING) {
      // `beginRow` released it. Retain the Response again while it waits.
      retainPendingChunk(response);
    }
    if (response._closed) {
      settleChunkOnClose(
        response,
        pendingChunk,
        row.id,
        response._closedReason,
      );
    }
  } finally {
    response._workDepth--;
    flushGroupChecks(response);
  }
}

function initializeModuleChunk<T>(chunk: ResolvedModuleChunk<T>): void {
  try {
    const value: T = requireModule(chunk.value);
    const initializedChunk: InitializedChunk<T> = chunk as any;
    initializedChunk.status = INITIALIZED;
    initializedChunk.value = value;
    initializedChunk.reason = null;
  } catch (error) {
    const erroredChunk: ErroredChunk<T> = chunk as any;
    erroredChunk.status = ERRORED;
    erroredChunk.reason = error;
  }
}

// Report that any missing chunks in the model is now going to throw this
// error upon read. Also notify any pending promises.
function settleChunkOnClose(
  response: Response,
  chunk: SomeChunk<any>,
  id: number,
  error: mixed,
): void {
  // If this chunk was already resolved or errored, it won't
  // trigger an error but if it wasn't then we need to
  // because we won't be getting any new data to resolve it.
  if (chunk.status === PENDING) {
    if (__DEV__ && response._missingChunks !== null) {
      response._missingChunks.add(id);
    }
    triggerErrorOnChunk(response, chunk, error);
  } else if (enableFlightWeakThenables && chunk.status === PENDING_WEAK) {
    // A weak Promise reference may never be emitted by the server. It
    // stays forever pending instead of erroring.
    haltChunk(response, chunk);
  } else if (chunk.status === INITIALIZED && chunk.reason !== null) {
    // $FlowFixMe[incompatible-type]: The error method should accept mixed.
    chunk.reason.error(error);
  }
}

export function reportGlobalError(
  weakResponse: WeakResponse,
  error: Error,
): void {
  if (hasGCedResponse(weakResponse)) {
    // Ignore close signal if we are not awaiting any more pending chunks.
    return;
  }
  const response = unwrapWeakResponse(weakResponse);
  response._closed = true;
  response._closedReason = error;
  resolveLedgerTotalsAtClose(response);
  response._chunks.forEach((chunk, id) => {
    settleChunkOnClose(response, chunk, id, error);
  });
  if (__DEV__) {
    const debugChannel = response._debugChannel;
    if (debugChannel !== undefined) {
      // If we don't have any more ways of reading data, we don't have to send
      // any more neither. So we close the writable side.
      closeDebugChannel(debugChannel);
      response._debugChannel = undefined;
      // Make sure the debug channel is not closed a second time when the
      // Response gets GC:ed.
      if (debugChannelRegistry !== null) {
        debugChannelRegistry.unregister(response);
      }
    }
  }
}

function nullRefGetter() {
  if (__DEV__) {
    return null;
  }
}

function getIOInfoTaskName(ioInfo: ReactIOInfo): string {
  return ioInfo.name || 'unknown';
}

function getAsyncInfoTaskName(asyncInfo: ReactAsyncInfo): string {
  return 'await ' + getIOInfoTaskName(asyncInfo.awaited);
}

function getServerComponentTaskName(componentInfo: ReactComponentInfo): string {
  return '<' + (componentInfo.name || '...') + '>';
}

function getTaskName(type: mixed): string {
  if (type === REACT_FRAGMENT_TYPE) {
    return '<>';
  }
  if (typeof type === 'function') {
    // This is a function so it must have been a Client Reference that resolved to
    // a function. We use "use client" to indicate that this is the boundary into
    // the client. There should only be one for any given owner chain.
    return '"use client"';
  }
  if (
    typeof type === 'object' &&
    type !== null &&
    type.$$typeof === REACT_LAZY_TYPE
  ) {
    if (type._payload instanceof ReactPromise) {
      // This is a lazy node created by Flight, i.e. it wraps a chunk. It is
      // probably a client reference. We use the "use client" string to indicate
      // that this is the boundary into the client. There will only be one for
      // any given owner chain.
      return '"use client"';
    }
    // We don't want to eagerly initialize the initializer in DEV mode so we can't
    // call it to extract the type so we don't know the type of this component.
    return '<...>';
  }
  try {
    const name = getComponentNameFromType(type);
    return name ? '<' + name + '>' : '<...>';
  } catch (x) {
    return '<...>';
  }
}

function initializeElement(
  response: Response,
  element: any,
  lazyNode: null | LazyComponent<
    React$Element<any>,
    SomeChunk<React$Element<any>>,
  >,
): void {
  if (!__DEV__) {
    return;
  }
  const stack = element._debugStack;
  const owner = element._owner;
  if (owner === null) {
    element._owner = response._debugRootOwner;
  }
  let env = response._rootEnvironmentName;
  if (owner !== null && owner.env != null) {
    // Interestingly we don't actually have the environment name of where
    // this JSX was created if it doesn't have an owner but if it does
    // it must be the same environment as the owner. We could send it separately
    // but it seems a bit unnecessary for this edge case.
    env = owner.env;
  }
  let normalizedStackTrace: null | Error = null;
  if (owner === null && response._debugRootStack != null) {
    // We override the stack if we override the owner since the stack where the root JSX
    // was created on the server isn't very useful but where the request was made is.
    normalizedStackTrace = response._debugRootStack;
  } else if (stack !== null) {
    // We create a fake stack and then create an Error object inside of it.
    // This means that the stack trace is now normalized into the native format
    // of the browser and the stack frames will have been registered with
    // source mapping information.
    // This can unfortunately happen within a user space callstack which will
    // remain on the stack.
    normalizedStackTrace = createFakeJSXCallStackInDEV(response, stack, env);
  }
  element._debugStack = normalizedStackTrace;
  let task: null | ConsoleTask = null;
  if (supportsCreateTask && stack !== null) {
    const createTaskFn = (console as any).createTask.bind(
      console,
      getTaskName(element.type),
    );
    const callStack = buildFakeCallStack(
      response,
      stack,
      env,
      false,
      createTaskFn,
    );
    // This owner should ideally have already been initialized to avoid getting
    // user stack frames on the stack.
    const ownerTask =
      owner === null ? null : initializeFakeTask(response, owner);
    if (ownerTask === null) {
      const rootTask = response._debugRootTask;
      if (rootTask != null) {
        task = rootTask.run(callStack);
      } else {
        task = callStack();
      }
    } else {
      task = ownerTask.run(callStack);
    }
  }
  element._debugTask = task;

  // This owner should ideally have already been initialized to avoid getting
  // user stack frames on the stack.
  if (owner !== null) {
    initializeFakeStack(response, owner);
  }

  if (lazyNode !== null) {
    // If the lazy node is initialized, we move its debug info to the inner
    // value.
    if (lazyNode._payload.status === INITIALIZED && lazyNode._debugInfo) {
      const debugInfo = lazyNode._debugInfo.splice(0);
      if (element._debugInfo) {
        // $FlowFixMe[method-unbinding]
        element._debugInfo.unshift.apply(element._debugInfo, debugInfo);
      } else {
        Object.defineProperty(element, '_debugInfo', {
          configurable: false,
          enumerable: false,
          writable: true,
          value: debugInfo,
        });
      }
    }
  }

  // TODO: We should be freezing the element but currently, we might write into
  // _debugInfo later. We could move it into _store which remains mutable.
  if (!isUnfulfilledReference(element.props)) {
    // An element that failed can still have a reference in place of its props.
    Object.freeze(element.props);
  }
}

// Enters the scope of an element whose props are about to be parsed or built.
// `createElement` leaves it. A caller building an element from its parts calls
// this before decoding any of the element's props, owner or debug stack, and
// `completeElement` after.
export function beginElement(): void {
  if (initializingHandler !== null) {
    // We we already have an initializing handler and we're abound to enter
    // a new element, we need to shadow it because we're now in a new scope.
    // This is effectively the "begin" or "push" phase of Element parsing.
    initializingHandler = createInitializationHandler(initializingHandler, 0);
  }
}

// Creates an element from its parts, and leaves the scope `beginElement`
// entered. This is the same code that creates an element from a wire tuple.
export function completeElement(
  weakResponse: WeakResponse,
  type: mixed,
  key: mixed,
  props: mixed,
  owner: ?ReactComponentInfo, // DEV-only
  stack: ?ReactStackTrace, // DEV-only
  validated: 0 | 1 | 2, // DEV-only
):
  | React$Element<any>
  | LazyComponent<React$Element<any>, SomeChunk<React$Element<any>>> {
  // An owner or stack that is not there yet is null until its reference is
  // fulfilled. See fulfillReferenceSlot.
  return createElement(
    unwrapWeakResponse(weakResponse),
    type,
    key,
    props,
    __DEV__ && !isUnfulfilledReference(owner) ? owner : null,
    __DEV__ && !isUnfulfilledReference(stack) ? stack : null,
    validated,
  );
}

function createElement(
  response: Response,
  type: mixed,
  key: mixed,
  props: mixed,
  owner: ?ReactComponentInfo, // DEV-only
  stack: ?ReactStackTrace, // DEV-only
  validated: 0 | 1 | 2, // DEV-only
):
  | React$Element<any>
  | LazyComponent<React$Element<any>, SomeChunk<React$Element<any>>> {
  let element: any;
  if (__DEV__) {
    // `ref` is non-enumerable in dev
    element = {
      $$typeof: REACT_ELEMENT_TYPE,
      type,
      key,
      props,
      _owner: owner === undefined ? null : owner,
    } as any;
    Object.defineProperty(element, 'ref', {
      enumerable: false,
      get: nullRefGetter,
    });
  } else {
    element = {
      // This tag allows us to uniquely identify this as a React Element
      $$typeof: REACT_ELEMENT_TYPE,

      type,
      key,
      ref: null,
      props,
    } as any;
  }

  if (__DEV__) {
    // We don't really need to add any of these but keeping them for good measure.
    // Unfortunately, _store is enumerable in jest matchers so for equality to
    // work, I need to keep it or make _store non-enumerable in the other file.
    element._store = {} as {
      validated?: number,
    };
    Object.defineProperty(element._store, 'validated', {
      configurable: false,
      enumerable: false,
      writable: true,
      value: validated, // Whether the element has already been validated on the server.
    });
    // debugInfo contains Server Component debug information.
    Object.defineProperty(element, '_debugInfo', {
      configurable: false,
      enumerable: false,
      writable: true,
      value: null,
    });
    Object.defineProperty(element, '_debugStack', {
      configurable: false,
      enumerable: false,
      writable: true,
      value: stack === undefined ? null : stack,
    });
    Object.defineProperty(element, '_debugTask', {
      configurable: false,
      enumerable: false,
      writable: true,
      value: null,
    });
  }

  if (initializingHandler !== null) {
    const handler = initializingHandler;
    // We pop the stack to the previous outer handler before leaving the Element.
    // This is effectively the complete phase.
    initializingHandler = handler.parent;
    if (handler.errored) {
      // Something errored inside this Element's props. We can turn this Element
      // into a Lazy so that we can still render up until that Lazy is rendered.
      const erroredChunk: ErroredChunk<React$Element<any>> = createErrorChunk(
        response,
        handler.reason,
      );
      if (__DEV__) {
        initializeElement(response, element, null);
        // Conceptually the error happened inside this Element but right before
        // it was rendered. We don't have a client side component to render but
        // we can add some DebugInfo to explain that this was conceptually a
        // Server side error that errored inside this element. That way any stack
        // traces will point to the nearest JSX that errored - e.g. during
        // serialization.
        const erroredComponent: ReactComponentInfo = {
          name: getComponentNameFromType(element.type) || '',
          owner: element._owner,
        };
        // $FlowFixMe[cannot-write]
        erroredComponent.debugStack = element._debugStack;
        if (supportsCreateTask) {
          // $FlowFixMe[cannot-write]
          erroredComponent.debugTask = element._debugTask;
        }
        erroredChunk._debugInfo = [erroredComponent];
      }
      return createLazyChunkWrapper(erroredChunk, validated);
    }
    if (handler.deps > 0) {
      // We have blocked references inside this Element but we can turn this into
      // a Lazy node referencing this Element to let everything around it proceed.
      const blockedChunk: BlockedChunk<React$Element<any>> =
        createBlockedChunk(response);
      handler.value = element;
      registerHandler(response, handler, blockedChunk);
      // The element is initialized like a model: once its references are
      // released, or together with a group.
      queueGroupCheck(response, handler);
      const lazyNode = createLazyChunkWrapper(blockedChunk, validated);
      if (__DEV__) {
        // After we have initialized any blocked references, initialize stack etc.
        const init = initializeElement.bind(null, response, element, lazyNode);
        blockedChunk.then(init, init);
      }
      return lazyNode;
    }
  }
  if (__DEV__) {
    initializeElement(response, element, null);
  }

  return element;
}

function transferValidation(store: {validated: 0 | 1 | 2}, value: mixed): void {
  if (store.validated && typeof value === 'object' && value !== null) {
    // Only elements and lazy nodes carry key validation. Any other value, e.g.
    // an array of children, needs to have its own items validated instead.
    const $$typeof = (value as any).$$typeof;
    if ($$typeof === REACT_ELEMENT_TYPE || $$typeof === REACT_LAZY_TYPE) {
      const valueStore = (value as any)._store;
      if (valueStore && !valueStore.validated) {
        valueStore.validated = store.validated;
      }
    }
  }
}

function readChunkAndTransferValidation<T>(
  store: {validated: 0 | 1 | 2},
  payload: SomeChunk<T>,
): T {
  const value: T = readChunk(payload);
  transferValidation(store, value);
  return value;
}

function createLazyChunkWrapper<T>(
  chunk: SomeChunk<T>,
  validated: 0 | 1 | 2, // DEV-only
): LazyComponent<T, SomeChunk<T>> {
  const lazyType: LazyComponent<T, SomeChunk<T>> = {
    $$typeof: REACT_LAZY_TYPE,
    _payload: chunk,
    _init: readChunk,
  };
  if (__DEV__) {
    // Forward the live array
    lazyType._debugInfo = chunk._debugInfo;
    // Initialize a store for key validation by the JSX runtime. It can only
    // validate the lazy node itself, because the value it refers to might not
    // exist yet at that point, e.g. if it's an outlined row that hasn't been
    // initialized. So the validation is transferred to the value when the lazy
    // node is unwrapped. If the value is another lazy node, unwrapping that one
    // forwards the validation further.
    const store = {validated: validated};
    lazyType._store = store;
    // $FlowFixMe[incompatible-type] `bind` loses the type argument.
    lazyType._init = readChunkAndTransferValidation.bind(null, store);
  }
  return lazyType;
}

function getChunk(response: Response, id: number): SomeChunk<any> {
  const chunks = response._chunks;
  let chunk = chunks.get(id);
  if (!chunk) {
    if (response._closed) {
      if (__DEV__ && response._missingChunks !== null) {
        // We record this missing chunk here because it did not exist when the
        // response closed.
        response._missingChunks.add(id);
      }
      if (response._allowPartialStream) {
        // For partial streams, chunks accessed after close should be HALTED
        // (never resolve).
        chunk = createHaltedChunk(response);
      } else {
        // We have already errored the response and we're not going to get
        // anything more streaming in so this will immediately error.
        chunk = createErrorChunk(response, response._closedReason);
      }
    } else {
      chunk = createPendingChunk(response);
    }
    chunks.set(id, chunk);
  }
  return chunk;
}

// Like getChunk, but for weak Promise references. The server may never emit
// the row for a weak reference, so an unresolved weak chunk halts (stays
// forever pending) instead of erroring when the stream closes.
function getWeakChunk(response: Response, id: number): SomeChunk<any> {
  const chunks = response._chunks;
  let chunk = chunks.get(id);
  if (!chunk) {
    if (response._closed) {
      // The stream already closed without emitting this row, so it will
      // never resolve.
      chunk = createHaltedChunk(response);
    } else {
      chunk = createPendingWeakChunk(response);
    }
    chunks.set(id, chunk);
  }
  return chunk;
}

// Moves a blocked chunk to INITIALIZED and wakes whatever is waiting on it. The
// other `initialize*Chunk` functions start from a resolved chunk and parse it.
// This one starts from a chunk whose model is already parsed and whose
// references have all resolved.
function initializeBlockedChunk<T>(
  response: Response,
  chunk: BlockedChunk<T>,
  value: T,
  reason: InitializedChunk<T>['reason'],
): void {
  const resolveListeners = markChunkInitialized(response, chunk, value, reason);
  wakeInitializedChunk(response, chunk as any, resolveListeners);
}

function markChunkInitialized<T>(
  response: Response,
  chunk: BlockedChunk<T>,
  value: T,
  reason: InitializedChunk<T>['reason'],
): null | Array<InitializationReference | (T => mixed)> {
  const resolveListeners = chunk.value;
  if (__DEV__) {
    // Only a blocked chunk receives debug info, so release the set here.
    chunk._receivedDebugInfo = null;
  }
  const initializedChunk: InitializedChunk<T> = chunk as any;
  initializedChunk.status = INITIALIZED;
  initializedChunk.value = value;
  initializedChunk.reason = reason;
  return resolveListeners;
}

function wakeInitializedChunk<T>(
  response: Response,
  chunk: InitializedChunk<T>,
  resolveListeners: null | Array<InitializationReference | (T => mixed)>,
): void {
  if (resolveListeners !== null) {
    wakeChunk(response, resolveListeners, chunk.value, chunk);
  } else if (__DEV__) {
    processChunkDebugInfo(response, chunk, chunk.value);
  }
}

function fillCollection(
  collection: Set<any> | Map<any, any>,
  entries: Array<any>,
): void {
  if (collection instanceof Set) {
    for (let i = 0; i < entries.length; i++) {
      collection.add(entries[i]);
    }
  } else {
    for (let i = 0; i < entries.length; i++) {
      collection.set(entries[i][0], entries[i][1]);
    }
  }
}

// Initializes the handler's chunk once the handler has no references left to
// wait on. `handler.chunk` is null while the handler's model is still parsing.
// `initializeModelChunk` handles that case when the parse ends.
function initializeChunkIfUnblocked(
  response: Response,
  handler: InitializationHandler,
): void {
  if (handler.deps !== 0 || handler.errored) {
    return;
  }
  const chunk = handler.chunk;
  if (chunk === null) {
    return;
  }
  // `BlockedChunk` is the chunk's type at the time the handler recorded it.
  // The chunk can have errored since, or a cyclic reference can have completed
  // it, so its status is read again here.
  if ((chunk as SomeChunk<any>).status !== BLOCKED) {
    return;
  }
  // `handler.reason` is the controller of a stream whose chunk was blocked on
  // its debug info, and null otherwise. It becomes the initialized chunk's
  // `reason` either way.
  unregisterHandler(response, handler);
  initializeBlockedChunk(response, chunk, handler.value, handler.reason);
}

// The parent to decode an element's own fields against when there is no wire
// tuple: the props ('3'), owner ('4') and debug stack ('5'), keyed by the slot
// each has in the tuple. A reference into one of these fields fills in the
// element created by `completeElement`, and nothing else. It is frozen, so
// writing to it throws instead of retaining a value. Only a reader in the same
// process as the server builds elements from their parts, and only builds used
// with SSR have one, so the checks for it are behind `usedWithSSR`.
export const ELEMENT_FIELDS: {+[key: string]: empty} = Object.freeze({});

// Whether `parentObject` holds the fields of an element: the element's wire
// tuple, or `ELEMENT_FIELDS`.
function isElementFields(parentObject: Object): boolean {
  return (
    // $FlowFixMe[constant-condition]
    (usedWithSSR && parentObject === ELEMENT_FIELDS) ||
    parentObject[0] === REACT_ELEMENT_TYPE
  );
}

function releaseReference(
  response: Response,
  reference: InitializationReference,
  chunk: InitializedChunk<any>,
): void {
  if (reference.released) {
    return;
  }
  const handler = reference.handler;
  if (__DEV__) {
    const parentObject = reference.parentObject;
    if (parentObject !== null && !reference.isDebug) {
      if (
        isElementFields(parentObject) &&
        (reference.key === '4' || reference.key === '5')
      ) {
        // This reference is to a debug chunk, the owner or stack of an
        // element, whose debug info is not transferred.
      } else {
        transferReferencedDebugInfo(handler.chunk, chunk);
      }
    }
  }
  // Nothing left to do if the handler's chunk has settled or the handler
  // has failed.
  const handlerChunk: null | SomeChunk<any> = handler.chunk;
  if (
    handler.errored ||
    (handlerChunk !== null && handlerChunk.status !== BLOCKED)
  ) {
    reference.released = true;
    return;
  }
  if (!reference.fulfilled) {
    if (reference.parentObject === null) {
      fulfillReferenceSlot(response, reference, chunk.value);
    } else if (reference.pathIndex === 0) {
      fulfillReference(response, reference, chunk.value, 1);
    }
  } else if (__DEV__) {
    createDebugEntry(response, reference);
  }
  // `released` and `deps` change together, and only after the slot is
  // fulfilled, because fulfilling it can run a group check.
  reference.released = true;
  handler.deps--;
  if (handler.deps === 0) {
    initializeChunkIfUnblocked(response, handler);
  } else {
    queueGroupCheckIfWaitingFor(response, reference);
  }
}

function fulfillListenersFromModel(
  response: Response,
  listeners: Array<InitializationReference | (any => mixed)>,
  handler: InitializationHandler,
): void {
  for (let i = 0; i < listeners.length; i++) {
    const chunk: null | SomeChunk<any> = handler.chunk;
    if (chunk === null || chunk.status !== BLOCKED) {
      // Fulfilling a reference failed and errored the chunk, which rejected
      // the rest of the listeners.
      return;
    }
    const listener = listeners[i];
    if (typeof listener === 'function') {
      continue;
    }
    // A reference that was made after the model was parsed has already
    // started on its path.
    if (!listener.fulfilled && listener.pathIndex === 0) {
      fulfillReferenceFromModel(response, listener, handler);
    }
  }
}

function fulfillReferenceIfParsed(
  response: Response,
  reference: InitializationReference,
): void {
  const chunk = reference.chunk;
  switch (chunk.status) {
    case INITIALIZED:
      fulfillReference(response, reference, chunk.value, 1);
      break;
    case BLOCKED: {
      const target = response._handlers.get(chunk);
      if (target !== undefined) {
        fulfillReferenceFromModel(response, reference, target);
      }
      break;
    }
  }
}

function fulfillReferenceFromModel(
  response: Response,
  reference: InitializationReference,
  target: InitializationHandler,
): void {
  const value = target.value;
  if (value === null) {
    const root = getUnfulfilledRoot(target);
    if (root !== null) {
      // The whole model is one reference that is not fulfilled yet.
      if (reference.parentObject === null) {
        const waiters = reference.listeners;
        if (waiters !== null) {
          reference.listeners = null;
          for (let i = 0; i < waiters.length; i++) {
            addSlotListener(root, waiters[i]);
          }
        }
        reference.fulfilled = true;
        queueGroupCheckIfWaitingFor(response, reference);
      } else {
        reference.pathIndex = 1;
        addSlotListener(root, reference);
      }
      return;
    }
    // Otherwise the model really is null.
  }
  if (reference.parentObject === null) {
    fulfillReferenceSlot(response, reference, value);
  } else {
    fulfillReference(response, reference, value, 1);
  }
}

function getUnfulfilledRoot(
  handler: InitializationHandler,
): null | InitializationReference {
  const root = handler.root;
  return root !== null && !root.fulfilled ? root : null;
}

function addSlotListener(
  slot: InitializationReference,
  reference: InitializationReference,
): void {
  if (slot.listeners === null) {
    slot.listeners = [reference];
  } else {
    slot.listeners.push(reference);
  }
}

function fulfillReference(
  response: Response,
  reference: InitializationReference,
  value: any,
  index: number,
): void {
  const {handler, map, path} = reference;

  try {
    for (let i = index; i < path.length; i++) {
      while (
        typeof value === 'object' &&
        value !== null &&
        value.$$typeof === REACT_LAZY_TYPE
      ) {
        // We never expect to see a Lazy node on this path because we encode those as
        // separate models. This must mean that we have inserted an extra lazy node
        // e.g. to replace a blocked element. We must instead look for it inside.
        const referencedChunk: SomeChunk<any> = value._payload;
        if (referencedChunk === handler.chunk) {
          // This is a reference to the thing we're currently blocking. We can peak
          // inside of it to get the value.
          value = handler.value;
          continue;
        } else {
          switch (referencedChunk.status) {
            case RESOLVED_MODEL:
              initializeModelChunk(referencedChunk);
              break;
            case RESOLVED_MODULE:
              initializeModuleChunk(referencedChunk);
              break;
          }
          switch (referencedChunk.status) {
            case INITIALIZED: {
              value = referencedChunk.value;
              continue;
            }
            case BLOCKED:
            case PENDING:
            case PENDING_WEAK:
            case HALTED: {
              // The Lazy stands for an element whose chunk is not initialized
              // yet. The handler waits for that chunk too.
              const wait = waitForChunk(response, handler, referencedChunk);
              const lazyHandler =
                referencedChunk.status === BLOCKED
                  ? response._handlers.get(referencedChunk)
                  : undefined;
              if (lazyHandler === undefined) {
                // The chunk is still being parsed, or has not arrived.
                // Continue from here once it has been parsed.
                reference.pathIndex = i;
                addSlotListener(wait, reference);
                return;
              }
              // The element exists, so the path can go on into it.
              fulfillReferenceFromModel(response, wait, lazyHandler);
              if (lazyHandler.value === null) {
                const root = getUnfulfilledRoot(lazyHandler);
                if (root !== null) {
                  reference.pathIndex = i;
                  addSlotListener(root, reference);
                  return;
                }
                // Otherwise the model really is null.
              }
              value = lazyHandler.value;
              continue;
            }
            default: {
              rejectReference(
                response,
                reference.handler,
                referencedChunk.reason,
              );
              return;
            }
          }
        }
      }
      const name = path[i];
      if (
        typeof value === 'object' &&
        value !== null &&
        hasOwnProperty.call(value, name)
      ) {
        const slot = value[name];
        if (isUnfulfilledReference(slot)) {
          // Continue from here once the slot is fulfilled.
          reference.pathIndex = i + 1;
          addSlotListener(slot, reference);
          return;
        }
        value = slot;
      } else {
        throw new Error('Invalid reference.');
      }
    }

    while (
      typeof value === 'object' &&
      value !== null &&
      value.$$typeof === REACT_LAZY_TYPE
    ) {
      // If what we're referencing is a Lazy it must be because we inserted one as a virtual node
      // while it was blocked by other data. If it's no longer blocked, we can unwrap it.
      const referencedChunk: SomeChunk<any> = value._payload;
      if (referencedChunk === handler.chunk) {
        // This is a reference to the thing we're currently blocking. Its
        // element is not complete yet, so the Lazy itself is the value.
        break;
      } else {
        switch (referencedChunk.status) {
          case RESOLVED_MODEL:
            initializeModelChunk(referencedChunk);
            break;
          case RESOLVED_MODULE:
            initializeModuleChunk(referencedChunk);
            break;
        }
        switch (referencedChunk.status) {
          case INITIALIZED: {
            value = referencedChunk.value;
            continue;
          }
        }
      }
      break;
    }

    if ((map as any) !== createModel) {
      // `map` reads its input, so it is called once the input is complete.
      reference.input = value;
      constructReference(response, reference);
      return;
    }
    fulfillReferenceSlot(response, reference, value);
  } catch (error) {
    rejectReference(response, reference.handler, error);
  }
}

function waitForChunk(
  response: Response,
  handler: InitializationHandler,
  chunk:
    | BlockedChunk<any>
    | PendingChunk<any>
    | PendingWeakChunk<any>
    | HaltedChunk<any>,
): InitializationReference {
  const wait = createInitializationReference(
    response,
    handler,
    chunk,
    null,
    '',
    createModel,
    EMPTY_REFERENCE_PATH,
    false,
  );
  handler.deps++;
  addReferenceListener(chunk, wait);
  return wait;
}

function constructReference(
  response: Response,
  reference: InitializationReference,
): void {
  if (reference.fulfilled) {
    return;
  }
  if (
    __DEV__ &&
    reference.map === initializeDebugInfo &&
    reference.chunk.status !== INITIALIZED
  ) {
    // React and DevTools read a debug entry as soon as it is in the array,
    // and creating it reads the whole entry. So it is created once the row
    // it comes from is initialized. Until then the reference only counts as
    // fulfilled, so that the two rows can be initialized together if they
    // wait on each other.
    reference.fulfilled = true;
    queueGroupCheckIfWaitingFor(response, reference);
    return;
  }
  if (!waitForInputSlots(reference, reference.input)) {
    return;
  }
  fulfillReferenceSlot(response, reference, mapReference(response, reference));
}

// Creates a debug entry that constructReference left for later.
function createDebugEntry(
  response: Response,
  reference: InitializationReference,
): void {
  if (__DEV__) {
    if (reference.input !== null && reference.map === initializeDebugInfo) {
      fulfillReferenceSlot(
        response,
        reference,
        mapReference(response, reference),
      );
    }
  }
}

function waitForInputSlots(
  reference: InitializationReference,
  input: any,
): boolean {
  if (
    reference.map !== extractIterator &&
    typeof input === 'object' &&
    input !== null
  ) {
    // An iterator does not read its entries when it is created.
    const pending = findPendingInput(reference, input);
    if (pending !== null) {
      reference.pathIndex = CONSTRUCT;
      addSlotListener(pending, reference);
      return false;
    }
  }
  const moduleWait = reference.moduleWait;
  if (moduleWait !== null && !moduleWait.fulfilled) {
    // `map` also needs its module.
    reference.pathIndex = CONSTRUCT;
    addSlotListener(moduleWait, reference);
    return false;
  }
  return true;
}

// The `pathIndex` of a reference that has finished its path and is waiting to
// call `map`.
const CONSTRUCT = -1;

// Returns the first slot of `input` that is not fulfilled yet. A fulfilled
// slot stays fulfilled, so the search continues from where the last one
// stopped.
function findPendingInput(
  reference: InitializationReference,
  input: any,
): null | InitializationReference {
  if (isArray(input)) {
    // A Map reads the key and value of each entry, and FormData the name
    // and value.
    const hasEntryPairs =
      (reference.map as any) === createMap ||
      (reference.map as any) === createFormData;
    for (let i = reference.inputIndex; i < input.length; i++) {
      const slot = input[i];
      if (isUnfulfilledReference(slot)) {
        reference.inputIndex = i;
        return slot;
      }
      if (hasEntryPairs && typeof slot === 'object' && slot !== null) {
        const entryKey = slot[0];
        if (isUnfulfilledReference(entryKey)) {
          reference.inputIndex = i;
          return entryKey;
        }
        const entryValue = slot[1];
        if (isUnfulfilledReference(entryValue)) {
          reference.inputIndex = i;
          return entryValue;
        }
      }
    }
    reference.inputIndex = input.length;
    return null;
  }
  if (getPrototypeOf(input) !== ObjectPrototype) {
    return null;
  }
  let names = reference.inputNames;
  if (names === null) {
    const keys: Array<string> = Object.keys(input) as any;
    names = reference.inputNames = keys;
  }
  for (let i = reference.inputIndex; i < names.length; i++) {
    const slot = input[names[i]];
    if (isUnfulfilledReference(slot)) {
      reference.inputIndex = i;
      return slot;
    }
  }
  reference.inputIndex = names.length;
  return null;
}

function mapReference(
  response: Response,
  reference: InitializationReference,
): any {
  const input = reference.input;
  reference.input = null;
  const collection = reference.collection;
  if (collection !== null) {
    // Every entry is fulfilled now, so they can be added.
    fillCollection(collection, input);
    return collection;
  }
  // `map` is called outside of a parse here. If it starts something that the
  // model has to wait for, like a module load, that has to count against this
  // handler.
  const handler = reference.handler;
  const prevHandler = initializingHandler;
  const prevChunk = initializingChunk;
  initializingHandler = handler;
  if ((enableProfilerTimer && enableComponentPerformanceTrack) || __DEV__) {
    initializingChunk = handler.chunk;
  }
  try {
    return reference.map(
      response,
      input,
      reference.parentObject as any,
      reference.key,
    );
  } finally {
    initializingHandler = prevHandler;
    if ((enableProfilerTimer && enableComponentPerformanceTrack) || __DEV__) {
      initializingChunk = prevChunk;
    }
  }
}

function assignReferenceSlot(
  reference: InitializationReference,
  parentObject: Object,
  value: any,
): void {
  const {handler, key} = reference;
  // $FlowFixMe[constant-condition]
  if (usedWithSSR && parentObject === ELEMENT_FIELDS) {
    // The fields of an element built from its parts have no slot to write
    // to. Keep the value for waitForReference, which returns it if the
    // reference was fulfilled right away.
    reference.input = value;
  } else if (key !== __PROTO__) {
    parentObject[key] = value;
  }

  // If this is the root object for a model reference, where `handler.value`
  // is a stale `null`, the resolved value can be used directly.
  if (key === '' && handler.value === null) {
    if (isUnfulfilledReference(value)) {
      // `map` left another reference in the slot, like a Server Function
      // whose bound arguments have not arrived. The value comes through
      // that one.
      handler.root = value;
    } else {
      handler.value = value;
    }
  }

  // If the parent object is an unparsed React element tuple, or stands for
  // the fields of an element built from its parts, we also need to update the
  // props and owner of the parsed element object (i.e. handler.value).
  if (
    isElementFields(parentObject) &&
    typeof handler.value === 'object' &&
    handler.value !== null &&
    handler.value.$$typeof === REACT_ELEMENT_TYPE
  ) {
    const element: any = handler.value;
    switch (key) {
      case '3':
        element.props = value;
        break;
      case '4':
        if (__DEV__) {
          element._owner = value;
        }
        break;
      case '5':
        if (__DEV__) {
          element._debugStack = value;
        }
        break;
    }
  }
}

// Fulfills the reference: assigns the value to its slot, which does not
// change after this, and lets the references that were waiting for the slot
// continue on their paths.
function fulfillReferenceSlot(
  response: Response,
  reference: InitializationReference,
  value: any,
): void {
  reference.fulfilled = true;
  queueGroupCheckIfWaitingFor(response, reference);
  if (reference.key === 'then' && typeof value === 'function') {
    // A function in a `then` slot would make the containing object a thenable.
    // A reference that is fulfilled right away drops it in `createModel`. A
    // slot that is filled later is written here, so drop it here too.
    value = null;
  }
  if (reference.parentObject !== null) {
    assignReferenceSlot(reference, reference.parentObject, value);
  }

  // The references that were waiting for this slot continue on their paths.
  const waiters = reference.listeners;
  if (waiters !== null) {
    reference.listeners = null;
    for (let i = 0; i < waiters.length; i++) {
      const waiter = waiters[i];
      if (isUnfulfilledReference(value)) {
        // The slot holds another reference. The waiter waits for that one.
        addSlotListener(value, waiter);
      } else {
        continueReference(
          response,
          waiter,
          value,
          waiter.pathIndex === CONSTRUCT,
        );
      }
    }
  }
}

// Fulfilling one reference can let another one continue, which can let
// another one continue, and so on. They are queued and continued in a loop,
// so that a long chain does not overflow the stack.
function continueReference(
  response: Response,
  reference: InitializationReference,
  value: any,
  isConstructor: boolean,
): void {
  if (response._continuingReferences) {
    const queued = response._queuedReferences;
    if (queued === null) {
      response._queuedReferences = [{reference, value, isConstructor}];
    } else {
      queued.push({reference, value, isConstructor});
    }
    return;
  }
  response._continuingReferences = true;
  let next = 0;
  try {
    for (;;) {
      if (isConstructor) {
        try {
          constructReference(response, reference);
        } catch (error) {
          rejectReference(response, reference.handler, error);
        }
      } else {
        fulfillReference(response, reference, value, reference.pathIndex);
      }
      const queued = response._queuedReferences;
      if (queued === null || next === queued.length) {
        break;
      }
      const queuedReference = queued[next++];
      reference = queuedReference.reference;
      value = queuedReference.value;
      isConstructor = queuedReference.isConstructor;
    }
  } finally {
    response._queuedReferences = null;
    response._continuingReferences = false;
  }
}

// Chunks that wait on each other cannot be initialized one at a time. They
// are initialized together, once every reference in them is fulfilled and
// every reference that leads out of the group has been released.
//
// A check goes through a group's references one at a time, and stops at the
// first one that leads to a chunk that is not initialized. That is the
// reference the group waits for. If that chunk is in another group, and
// following the waits from that group leads back here, all those groups are
// merged into one, and the check goes on with the references that are left.
// A group with nothing left to wait for is initialized.
//
// A group waits on one reference at a time, so the waits form a forest. It
// is kept as a link-cut tree, which tells whether another group's waits
// lead back to the one being checked. Groups that do are merged instead of
// linked, so the forest has no loops.
function queueGroupCheck(
  response: Response,
  handler: InitializationHandler,
): void {
  const group = getBlockedGroup(handler);
  if (!group.checkQueued) {
    group.checkQueued = true;
    response._queuedGroupChecks.push(group);
  }
}

// A group stops at the first reference it has to wait for. When that
// reference is fulfilled or released, the group looks at the rest.
function queueGroupCheckIfWaitingFor(
  response: Response,
  reference: InitializationReference,
): void {
  const handler = reference.handler;
  if (
    handler.group !== null &&
    getBlockedGroup(handler).waitingFor === reference
  ) {
    queueGroupCheck(response, handler);
  }
}

function flushGroupChecks(response: Response): void {
  if (response._flushingGroupChecks || response._flushingChunkListeners) {
    // A wake is delivering listeners, and one of them started a parse. The
    // chunks that the wake has settled have not told all of their listeners
    // yet, so a check now could see a group whose member has failed without
    // the others knowing. The wake runs the checks when it is done.
    return;
  }
  response._flushingGroupChecks = true;
  const queued = response._queuedGroupChecks;
  let i = 0;
  try {
    // A check can queue more.
    for (; i < queued.length; i++) {
      checkBlockedGroup(response, queued[i]);
    }
  } finally {
    // If a check throws, the ones after it stay queued.
    queued.splice(0, i + 1);
    response._flushingGroupChecks = false;
  }
  flushCallbacks(response);
}

function flushCallbacks(response: Response): void {
  if (response._workDepth > 0) {
    // Callbacks are user code. They are called when the outermost parse or
    // wake returns, so that they never run in the middle of one.
    return;
  }
  const queued = response._queuedCallbacks;
  if (queued.length === 0) {
    return;
  }
  // A callback can start a parse or a wake. The callbacks that this queues
  // are called by this loop too.
  response._workDepth++;
  let thrown: null | {value: mixed} = null;
  try {
    for (let i = 0; i < queued.length; i++) {
      const callbacks = queued[i].callbacks;
      const value = queued[i].value;
      for (let j = 0; j < callbacks.length; j++) {
        try {
          const callback = callbacks[j];
          callback(value);
        } catch (error) {
          // The other callbacks are still called.
          if (thrown === null) {
            thrown = {value: error};
          }
        }
      }
    }
  } finally {
    queued.length = 0;
    if (pendingCallbacks === queued) {
      pendingCallbacks = null;
    }
    response._workDepth--;
  }
  if (thrown !== null) {
    throw thrown.value;
  }
}

// The group the handler is in. It starts out as the handler alone.
function getBlockedGroup(handler: InitializationHandler): BlockedGroup {
  let group: BlockedGroup;
  if (handler.group === null) {
    group = handler.group = {
      merged: null,
      size: 1,
      handlers: [handler],
      unchecked: handler.references === null ? [] : handler.references.slice(),
      waitingFor: null,
      checkQueued: false,
      pathParent: null,
      pathLeft: null,
      pathRight: null,
    };
    return group;
  }
  group = handler.group;
  while (group.merged !== null) {
    group = group.merged;
  }
  handler.group = group;
  return group;
}

function checkBlockedGroup(response: Response, queued: BlockedGroup): void {
  queued.checkQueued = false;
  let group = queued;
  while (group.merged !== null) {
    group = group.merged;
  }
  // Look again at the reference the group was waiting for, with the rest.
  cutWait(group);
  group.waitingFor = null;
  const first = group.handlers[0];
  if (
    first.errored ||
    first.chunk === null ||
    (first.chunk as SomeChunk<any>).status !== BLOCKED
  ) {
    return;
  }
  let unchecked = group.unchecked;
  while (unchecked.length > 0) {
    const reference = unchecked[unchecked.length - 1];
    if (reference.released) {
      unchecked.pop();
      continue;
    }
    if (!reference.fulfilled) {
      // The slot is not fulfilled yet. The group is checked again when it is.
      group.waitingFor = reference;
      return;
    }
    const target = response._handlers.get(reference.chunk);
    if (target === undefined) {
      // The chunk is not waiting for anything that a group check can see.
      group.waitingFor = reference;
      return;
    }
    const other = getBlockedGroup(target);
    if (other === group) {
      unchecked.pop();
      continue;
    }
    if (findWaitRoot(other) !== group) {
      // The waits from `other` do not lead back here.
      group.waitingFor = reference;
      linkWait(group, other);
      return;
    }
    // They do. These handlers all wait on each other and are one group now.
    const chain: Array<BlockedGroup> = [];
    let largest = group;
    for (let current = other; current !== group; ) {
      chain.push(current);
      if (current.size > largest.size) {
        largest = current;
      }
      const waitingFor = current.waitingFor;
      const next =
        waitingFor === null
          ? undefined
          : response._handlers.get(waitingFor.chunk);
      if (next === undefined) {
        // The waits don't lead back here after all.
        group.waitingFor = reference;
        return;
      }
      current = getBlockedGroup(next);
    }
    // The waits around the loop are cut before any member is linked to the
    // merged group, so that the forest never holds a loop.
    for (let i = 0; i < chain.length; i++) {
      cutWait(chain[i]);
    }
    if (largest !== group) {
      mergeBlockedGroups(largest, group);
      linkWait(group, largest);
    }
    for (let i = 0; i < chain.length; i++) {
      const member = chain[i];
      if (member !== largest) {
        mergeBlockedGroups(largest, member);
        linkWait(member, largest);
      }
    }
    largest.waitingFor = null;
    group = largest;
    unchecked = group.unchecked;
  }
  initializeBlockedGroup(response, group.handlers);
}

// The forest of waits is a link-cut tree in shared/ReactFlightWaitForest.
// A group's parent is the group its wait leads into, or the group it merged
// into.
function mergeBlockedGroups(into: BlockedGroup, other: BlockedGroup): void {
  other.merged = into;
  into.size += other.size;
  const unchecked = into.unchecked;
  const otherUnchecked = other.unchecked;
  for (let i = 0; i < otherUnchecked.length; i++) {
    unchecked.push(otherUnchecked[i]);
  }
  other.unchecked = [];
  const handlers = into.handlers;
  const otherHandlers = other.handlers;
  for (let i = 0; i < otherHandlers.length; i++) {
    handlers.push(otherHandlers[i]);
  }
  other.handlers = [];
}

// Mark every chunk of the group before waking any listener, since a
// listener can read one chunk through another.
function initializeBlockedGroup(
  response: Response,
  handlers: Array<InitializationHandler>,
): void {
  if (__DEV__) {
    // Every row of the group is complete now, so the debug entries that
    // were waiting for one of them can be created, before any row is
    // handed out.
    for (let i = 0; i < handlers.length; i++) {
      const references = handlers[i].references;
      if (references !== null) {
        for (let j = 0; j < references.length; j++) {
          createDebugEntry(response, references[j]);
        }
      }
    }
  }
  const initialized: Array<InitializedChunk<any>> = [];
  const listeners = [];
  for (let i = 0; i < handlers.length; i++) {
    const handler = handlers[i];
    const chunk = handler.chunk;
    if (
      handler.errored ||
      chunk === null ||
      (chunk as SomeChunk<any>).status !== BLOCKED
    ) {
      continue;
    }
    unregisterHandler(response, handler);
    initialized.push(chunk as any);
    listeners.push(
      markChunkInitialized(response, chunk, handler.value, handler.reason),
    );
  }
  for (let i = 0; i < initialized.length; i++) {
    wakeInitializedChunk(response, initialized[i], listeners[i]);
  }
}

function rejectReference(
  response: Response,
  handler: InitializationHandler,
  error: mixed,
): void {
  if (handler.errored) {
    // We've already errored. We could instead build up an AggregateError
    // but if there are multiple errors we just take the first one like
    // Promise.all.
    return;
  }
  const blockedValue = handler.value;
  const erroredHandler: ErroredInitializationHandler = handler as any;
  erroredHandler.errored = true;
  erroredHandler.value = null;
  erroredHandler.reason = error;
  const chunk = handler.chunk;
  if (chunk === null || chunk.status !== BLOCKED) {
    return;
  }
  unregisterHandler(response, handler);

  if (__DEV__) {
    if (
      typeof blockedValue === 'object' &&
      blockedValue !== null &&
      blockedValue.$$typeof === REACT_ELEMENT_TYPE
    ) {
      const element = blockedValue;
      // Conceptually the error happened inside this Element but right before
      // it was rendered. We don't have a client side component to render but
      // we can add some DebugInfo to explain that this was conceptually a
      // Server side error that errored inside this element. That way any stack
      // traces will point to the nearest JSX that errored - e.g. during
      // serialization.
      const erroredComponent: ReactComponentInfo = {
        name: getComponentNameFromType(element.type) || '',
        owner: element._owner,
      };
      // $FlowFixMe[cannot-write]
      erroredComponent.debugStack = element._debugStack;
      if (supportsCreateTask) {
        // $FlowFixMe[cannot-write]
        erroredComponent.debugTask = element._debugTask;
      }
      chunk._debugInfo.push(erroredComponent);
    }
  }

  triggerErrorOnChunk(response, chunk, error);
}

function waitForReference<T>(
  referencedChunk:
    | PendingChunk<T>
    | PendingWeakChunk<T>
    | BlockedChunk<T>
    | HaltedChunk<T>,
  parentObject: Object,
  key: string,
  response: Response,
  map: (response: Response, model: any, parentObject: Object, key: string) => T,
  path: Array<string>,
  isAwaitingDebugInfo: boolean, // DEV-only
): T {
  if (
    __DEV__ &&
    (response._debugChannel === undefined ||
      !response._debugChannel.hasReadable)
  ) {
    if (
      referencedChunk.status === PENDING &&
      isElementFields(parentObject) &&
      (key === '4' || key === '5')
    ) {
      // If the parent object is an unparsed React element tuple, and this is a reference
      // to the owner or debug stack. Then we expect the chunk to have been emitted earlier
      // in the stream. It might be blocked on other things but chunk should no longer be pending.
      // If it's still pending that suggests that it was referencing an object in the debug
      // channel, but no debug channel was wired up so it's missing. In this case we can just
      // drop the debug info instead of halting the whole stream.
      return null as any;
    }
  }

  const reference = createInitializationReference(
    response,
    addDependency(),
    referencedChunk,
    parentObject,
    key,
    map,
    path,
    isAwaitingDebugInfo,
  );
  addReferenceListener(referencedChunk, reference);

  if (
    path.length === 0 &&
    ((map as any) === createSet || (map as any) === createMap)
  ) {
    // Create the collection before its entries exist, so that an entry that
    // refers back to it gets this same object.
    const collection: Set<any> | Map<any, any> =
      (map as any) === createSet ? new Set() : new Map();
    reference.collection = collection;
    fulfillReferenceIfParsed(response, reference);
    return collection as any;
  }

  fulfillReferenceIfParsed(response, reference);
  if (key === __PROTO__) {
    return null as any;
  }
  if (reference.fulfilled) {
    // $FlowFixMe[constant-condition]
    if (usedWithSSR && parentObject === ELEMENT_FIELDS) {
      // Nothing is written to the fields of an element built from its
      // parts. See fulfillReferenceSlot.
      return reference.input;
    }
    return parentObject[key];
  }
  // The slot holds the reference until it is fulfilled.
  return reference as any;
}

function registerHandler(
  response: Response,
  handler: InitializationHandler,
  chunk: BlockedChunk<any>,
): void {
  handler.chunk = chunk;
  response._handlers.set(chunk, handler);
}

function unregisterHandler(
  response: Response,
  handler: InitializationHandler,
): void {
  const chunk = handler.chunk;
  if (chunk !== null) {
    response._handlers.delete(chunk);
  }
  handler.references = null;
}

function addDependency(): InitializationHandler {
  let handler: InitializationHandler;
  if (initializingHandler) {
    handler = initializingHandler;
    handler.deps++;
  } else {
    handler = initializingHandler = createInitializationHandler(null, 1);
  }
  return handler;
}

function createInitializationReference<T>(
  response: Response,
  handler: InitializationHandler,
  chunk: SomeChunk<any>,
  parentObject: null | Object,
  key: string,
  map: (response: Response, model: any, parentObject: Object, key: string) => T,
  path: Array<string>,
  isAwaitingDebugInfo: boolean, // DEV-only
): InitializationReference {
  const reference: InitializationReference = {
    $$typeof: UNFULFILLED_REFERENCE_TYPE,
    handler,
    parentObject,
    key,
    map,
    path,
    chunk,
    collection: null,
    released: false,
    fulfilled: false,
    pathIndex: 0,
    listeners: null,
    input: null,
    inputIndex: 0,
    inputNames: null,
    moduleWait: null,
  };
  if (__DEV__) {
    reference.isDebug = isAwaitingDebugInfo;
  }
  if (handler.references === null) {
    handler.references = [reference];
  } else {
    handler.references.push(reference);
  }
  if (handler.group !== null) {
    // A group check is already going through the handler's references. Add
    // this one to the ones it has not looked at yet.
    getBlockedGroup(handler).unchecked.push(reference);
  }
  return reference;
}

function addReferenceListener(
  chunk:
    | PendingChunk<any>
    | PendingWeakChunk<any>
    | BlockedChunk<any>
    | HaltedChunk<any>,
  reference: InitializationReference,
): void {
  reference.chunk = chunk;
  if (chunk.status === HALTED) {
    // A halted chunk never arrives, so this reference is never released.
    // TODO: Mark downstreams as halted too.
    return;
  }
  if (chunk.value === null) {
    chunk.value = [reference];
  } else {
    chunk.value.push(reference);
  }
  if (chunk.reason === null) {
    chunk.reason = [reference];
  } else {
    chunk.reason.push(reference);
  }
}

function loadServerReference<A: Iterable<any>, T>(
  response: Response,
  metaData: {
    id: any,
    bound: null | Thenable<Array<any>>,
    name?: string, // DEV-only
    env?: string, // DEV-only
    location?: ReactFunctionLocation, // DEV-only
  },
  parentObject: Object,
  key: string,
): (...A) => Promise<T> {
  if (key === 'then') {
    // This should never happen because we always serialize objects with then-functions
    // as "thenable" which reduces to a chunk with no other fields.
    return null as any;
  }
  const id = metaData.id;
  if (typeof id !== 'string') {
    return null as any;
  }
  if (!response._serverReferenceConfig) {
    // In the normal case, we can't load this Server Reference in the current environment and
    // we just return a proxy to it.
    return createBoundServerReference(
      metaData,
      response._callServer,
      response._encodeFormAction,
      __DEV__ ? response._debugFindSourceMapURL : undefined,
    );
  }
  // If we have a module mapping we can load the real version of this Server Reference.
  const serverReference: ClientReference<T> =
    resolveServerReference<$FlowFixMe>(response._serverReferenceConfig, id);

  const bound = metaData.bound;
  // Bound arguments that are one of our own chunks are read when that chunk
  // has initialized. Anything else could be a foreign thenable whose `then`
  // we must not call.
  const boundChunk: null | SomeChunk<any> =
    bound instanceof ReactPromise ? (bound as any) : null;

  function bindServerReference(args: any): any {
    let resolvedValue = requireModule(serverReference) as any;
    if (bound) {
      const boundArgs: Array<any> = isArray(args) ? args.slice(0) : [];
      boundArgs.unshift(null); // this
      resolvedValue = resolvedValue.bind.apply(resolvedValue, boundArgs);
    }
    registerBoundServerReference(
      resolvedValue,
      id,
      bound,
      response._encodeFormAction,
    );
    return resolvedValue;
  }

  const preloading: null | Thenable<any> = preloadModule(serverReference);
  if (!preloading && boundChunk === null) {
    return bindServerReference(null);
  }

  const handler = addDependency();

  function bindBoundServerReference(_response: Response, args: any): any {
    return bindServerReference(args);
  }

  if (boundChunk === null) {
    // The module loads as a chunk, like a client module's, and the function's
    // slot refers to it.
    const moduleChunk = createModuleChunk(response, preloading as any);
    const reference = createInitializationReference(
      response,
      handler,
      moduleChunk,
      parentObject,
      key,
      bindBoundServerReference,
      EMPTY_REFERENCE_PATH,
      false,
    );
    addReferenceListener(moduleChunk, reference);
    // The slot holds the reference until the function is there.
    return (key === __PROTO__ ? null : reference) as any;
  }

  // The bound arguments are waited for like any reference into their chunk,
  // so the arguments chunk and the model holding the function can wait on
  // each other like two models do.
  const chunk: SomeChunk<any> = boundChunk;
  const reference = createInitializationReference(
    response,
    handler,
    chunk,
    parentObject,
    key,
    bindBoundServerReference,
    EMPTY_REFERENCE_PATH,
    false,
  );
  if (preloading) {
    const moduleChunk = createModuleChunk(response, preloading);
    reference.moduleWait = waitForChunk(response, handler, moduleChunk);
  }
  // The server sends the bound arguments as a Promise. Start reading them in
  // a microtask, as awaiting that Promise would, so that one bound function
  // does not parse another one's arguments in the middle of its own parse.
  // The reference above already exists, so a group check can see that the
  // function waits for its arguments.
  Promise.resolve().then(() => {
    try {
      if (chunk.status === RESOLVED_MODEL) {
        initializeModelChunk(chunk);
      }
      switch (chunk.status) {
        case INITIALIZED:
          releaseReference(response, reference, chunk);
          break;
        case ERRORED:
          rejectReference(response, handler, chunk.reason);
          break;
        case BLOCKED:
        case PENDING:
        case PENDING_WEAK:
          addReferenceListener(chunk, reference);
          fulfillReferenceIfParsed(response, reference);
          break;
        // A halted chunk never arrives, and neither does the function.
      }
    } catch (error) {
      rejectReference(response, handler, error);
    }
    flushGroupChecks(response);
  });

  // The slot holds the reference until the function is there.
  return (key === __PROTO__ ? null : reference) as any;
}

function loadServerObjectReference(
  response: Response,
  metaData: {id: any, $$reference?: Object},
  parentObject: Object,
  key: string,
): mixed {
  // A Server Reference to an object is always opaque on the client, even if
  // we have a module mapping for Server References: unlike a function
  // reference, the module that produced it is only meant to be evaluated in a
  // true server environment. The reference can only be passed back to the
  // server, where it resolves to the object.
  // The server reuses this metadata when the same object occurs again.
  // Cache its handle so reference equality is preserved within this response.
  const existingReference = metaData.$$reference;
  if (existingReference !== undefined) {
    return existingReference;
  }
  const reference = createServerObjectReference(metaData.id);
  metaData.$$reference = reference;
  return reference;
}

function resolveLazy(value: any): mixed {
  while (
    typeof value === 'object' &&
    value !== null &&
    value.$$typeof === REACT_LAZY_TYPE
  ) {
    const payload: SomeChunk<any> = value._payload;
    if (payload.status === INITIALIZED) {
      value = payload.value;
      continue;
    }
    break;
  }

  return value;
}

function transferReferencedDebugInfo(
  receivingChunk: null | BlockedChunk<any>,
  referencedChunk: SomeChunk<any>,
): void {
  if (__DEV__) {
    // We add the debug info to the receiving chunk since the resolution of that
    // promise is also blocked by the referenced debug info. By adding it to
    // both we can track it even if the array/element/lazy is extracted, or if
    // the root is rendered as is.
    if (receivingChunk !== null) {
      const referencedDebugInfo = referencedChunk._debugInfo;
      const receivingDebugInfo = receivingChunk._debugInfo;
      // The receiving chunk takes each entry only once. A repeated entry
      // carries no information. An entry repeats in two ways:
      //
      // - the receiving chunk references the same chunk more than once
      // - two referenced chunks carry the same entry
      //
      // Without the set, the entries multiply along a chain of references.
      let receivedDebugInfo = receivingChunk._receivedDebugInfo;
      if (receivedDebugInfo === null) {
        receivedDebugInfo = receivingChunk._receivedDebugInfo = new Set();
      }
      for (let i = 0; i < referencedDebugInfo.length; ++i) {
        const debugInfoEntry = referencedDebugInfo[i];
        if (debugInfoEntry === undefined) {
          // A reserved entry that has not been initialized yet.
        } else if (debugInfoEntry.name != null) {
          debugInfoEntry as ReactComponentInfo;
          // We're not transferring Component info since we use Component info
          // in Debug info to fill in gaps between Fibers for the parent stack.
        } else if (!receivedDebugInfo.has(debugInfoEntry)) {
          receivedDebugInfo.add(debugInfoEntry);
          receivingDebugInfo.push(debugInfoEntry);
        }
      }
    }
  }
}

// Most references have no path, so they can all share the same empty array.
// It's never mutated because only paths with entries get spliced in place.
const EMPTY_REFERENCE_PATH: Array<string> = [];

function getOutlinedModel<T>(
  response: Response,
  reference: string,
  parentObject: Object,
  key: string,
  map: (response: Response, model: any, parentObject: Object, key: string) => T,
): T {
  // parseInt stops at the ':' so we only need to split when there's a path.
  const id = parseInt(reference, 16);
  const path =
    reference.indexOf(':') === -1 ? EMPTY_REFERENCE_PATH : reference.split(':');
  const chunk = getChunk(response, id);
  if (
    __DEV__ &&
    response._closed &&
    isElementFields(parentObject) &&
    // Slots 4 and 5 hold the element's owner and debug stack.
    (key === '4' || key === '5')
  ) {
    const missingChunks = response._missingChunks;
    // An unwired debug channel can leave owner and stack records absent. They
    // remain optional when a lazy element is first initialized after close.
    if (missingChunks !== null && missingChunks.has(id)) {
      return null as any;
    }
  }
  if (enableProfilerTimer && enableComponentPerformanceTrack) {
    if (initializingChunk !== null && isArray(initializingChunk._children)) {
      initializingChunk._children.push(chunk);
    }
  }
  switch (chunk.status) {
    case RESOLVED_MODEL:
      initializeModelChunk(chunk);
      break;
    case RESOLVED_MODULE:
      initializeModuleChunk(chunk);
      break;
  }
  // The status might have changed after initialization.
  switch (chunk.status) {
    case INITIALIZED:
      let value = chunk.value;
      for (let i = 1; i < path.length; i++) {
        while (
          typeof value === 'object' &&
          value !== null &&
          value.$$typeof === REACT_LAZY_TYPE
        ) {
          const referencedChunk: SomeChunk<any> = value._payload;
          switch (referencedChunk.status) {
            case RESOLVED_MODEL:
              initializeModelChunk(referencedChunk);
              break;
            case RESOLVED_MODULE:
              initializeModuleChunk(referencedChunk);
              break;
          }
          switch (referencedChunk.status) {
            case INITIALIZED: {
              value = referencedChunk.value;
              break;
            }
            case BLOCKED:
            case PENDING:
            case PENDING_WEAK:
            case HALTED: {
              return waitForReference(
                referencedChunk,
                parentObject,
                key,
                response,
                map,
                path.slice(i - 1),
                isInitializingDebugInfo,
              );
            }
            default: {
              // This is an error. Instead of erroring directly, we're going to encode this on
              // an initialization handler so that we can catch it at the nearest Element.
              if (initializingHandler) {
                const erroredHandler: ErroredInitializationHandler =
                  initializingHandler as any;
                erroredHandler.errored = true;
                erroredHandler.value = null;
                erroredHandler.reason = referencedChunk.reason;
              } else {
                initializingHandler = createErroredInitializationHandler(
                  referencedChunk.reason,
                );
              }
              return null as any;
            }
          }
        }
        const name = path[i];
        if (
          typeof value === 'object' &&
          value !== null &&
          (getPrototypeOf(value) === ObjectPrototype ||
            getPrototypeOf(value) === ArrayPrototype) &&
          hasOwnProperty.call(value, name)
        ) {
          value = value[name];
        } else {
          throw new Error('Invalid reference.');
        }
      }

      while (
        typeof value === 'object' &&
        value !== null &&
        value.$$typeof === REACT_LAZY_TYPE
      ) {
        // If what we're referencing is a Lazy it must be because we inserted one as a virtual node
        // while it was blocked by other data. If it's no longer blocked, we can unwrap it.
        const referencedChunk: SomeChunk<any> = value._payload;
        switch (referencedChunk.status) {
          case RESOLVED_MODEL:
            initializeModelChunk(referencedChunk);
            break;
          case RESOLVED_MODULE:
            initializeModuleChunk(referencedChunk);
            break;
        }
        switch (referencedChunk.status) {
          case INITIALIZED: {
            value = referencedChunk.value;
            continue;
          }
        }
        break;
      }

      const chunkValue = map(response, value, parentObject, key);
      if (__DEV__) {
        if (isElementFields(parentObject) && (key === '4' || key === '5')) {
          // If we're resolving the "owner" or "stack" slot of an Element array,
          // we don't call transferReferencedDebugInfo because this reference is
          // to a debug chunk.
        } else if (isInitializingDebugInfo) {
          // If we're resolving references as part of debug info resolution, we
          // don't call transferReferencedDebugInfo because these references are
          // to debug chunks.
        } else {
          transferReferencedDebugInfo(initializingChunk, chunk);
        }
      }
      return chunkValue;
    case PENDING:
    case PENDING_WEAK:
    case BLOCKED:
    case HALTED:
      return waitForReference(
        chunk,
        parentObject,
        key,
        response,
        map,
        path,
        isInitializingDebugInfo,
      );
    default:
      // This is an error. Instead of erroring directly, we're going to encode this on
      // an initialization handler so that we can catch it at the nearest Element.
      if (initializingHandler) {
        const erroredHandler: ErroredInitializationHandler =
          initializingHandler as any;
        erroredHandler.errored = true;
        erroredHandler.value = null;
        erroredHandler.reason = chunk.reason;
      } else {
        initializingHandler = createErroredInitializationHandler(chunk.reason);
      }
      // Placeholder
      return null as any;
  }
}

function createMap(
  response: Response,
  model: Array<[any, any]>,
): Map<any, any> {
  return new Map(model);
}

function createSet(response: Response, model: Array<any>): Set<any> {
  return new Set(model);
}

function createBlob(response: Response, model: Array<any>): Blob {
  return new Blob(model.slice(1), {type: model[0]});
}

function createFormData(
  response: Response,
  model: Array<[any, any]>,
): FormData {
  const formData = new FormData();
  for (let i = 0; i < model.length; i++) {
    formData.append(model[i][0], model[i][1]);
  }
  return formData;
}

function applyConstructor(
  response: Response,
  model: Function,
  parentObject: Object,
  key: string,
): void {
  Object.setPrototypeOf(parentObject, model.prototype);
  // Delete the property. It was just a placeholder.
  return undefined;
}

function defineLazyGetter<T>(
  response: Response,
  chunk: SomeChunk<T>,
  parentObject: Object,
  key: string,
): any {
  // We don't immediately initialize it even if it's resolved.
  // Instead, we wait for the getter to get accessed.
  if (key !== __PROTO__) {
    Object.defineProperty(parentObject, key, {
      get: function () {
        if (chunk.status === RESOLVED_MODEL) {
          // If it was now resolved, then we initialize it. This may then discover
          // a new set of lazy references that are then asked for eagerly in case
          // we get that deep.
          initializeModelChunk(chunk);
        }
        switch (chunk.status) {
          case INITIALIZED: {
            return chunk.value;
          }
          case ERRORED:
            throw chunk.reason;
        }
        // Otherwise, we didn't have enough time to load the object before it was
        // accessed or the connection closed. So we just log that it was omitted.
        // TODO: We should ideally throw here to indicate a difference.
        return OMITTED_PROP_ERROR;
      },
      // no-op: the walk function may try to reassign this property after
      // parseModelString returns. With the JSON.parse reviver, the engine's
      // internal CreateDataProperty silently failed. We use a no-op setter
      // to match that behavior in strict mode.
      set: function () {},
      enumerable: true,
      configurable: false,
    });
  }
  return null;
}

function extractIterator(response: Response, model: Array<any>): Iterator<any> {
  // $FlowFixMe[incompatible-use]: This uses raw Symbols because we're extracting from a native array.
  return model[Symbol.iterator]();
}

function createModel(
  response: Response,
  model: any,
  parentObject: Object,
  key: string,
): any {
  if (key === 'then' && typeof model === 'function') {
    // This should never happen because we always serialize objects with then-functions
    // as "thenable" which reduces to a chunk with no other fields.
    return null;
  }
  return model;
}

const mightHaveStaticConstructor = /\bclass\b.*\bstatic\b/;

function getInferredFunctionApproximate(code: string): () => void {
  let slicedCode;
  if (code.startsWith('Object.defineProperty(')) {
    slicedCode = code.slice('Object.defineProperty('.length);
  } else if (code.startsWith('(')) {
    slicedCode = code.slice(1);
  } else {
    slicedCode = code;
  }
  if (slicedCode.startsWith('async function')) {
    const idx = slicedCode.indexOf('(', 14);
    if (idx !== -1) {
      const name = slicedCode.slice(14, idx).trim();
      // eslint-disable-next-line no-eval
      return (0, eval)('({' + JSON.stringify(name) + ':async function(){}})')[
        name
      ];
    }
  } else if (slicedCode.startsWith('function')) {
    const idx = slicedCode.indexOf('(', 8);
    if (idx !== -1) {
      const name = slicedCode.slice(8, idx).trim();
      // eslint-disable-next-line no-eval
      return (0, eval)('({' + JSON.stringify(name) + ':function(){}})')[name];
    }
  } else if (slicedCode.startsWith('class')) {
    const idx = slicedCode.indexOf('{', 5);
    if (idx !== -1) {
      const name = slicedCode.slice(5, idx).trim();
      // eslint-disable-next-line no-eval
      return (0, eval)('({' + JSON.stringify(name) + ':class{}})')[name];
    }
  }
  return function () {};
}

// Decodes a `$` string in a model that a caller outside the client builds, inside
// `beginRow` and `endRow`. `parentObject` and `key` say where the value goes, so
// a reference that hasn't resolved yet can fill it in later. For an element's
// props, owner and debug stack, pass `ELEMENT_FIELDS` as the parent, with the
// key of the matching wire tuple slot ('3', '4' or '5').
export function decodeModelString(
  weakResponse: WeakResponse,
  parentObject: Object,
  key: string,
  value: string,
): any {
  return parseModelString(
    unwrapWeakResponse(weakResponse),
    parentObject,
    key,
    value,
  );
}

function parseModelString(
  response: Response,
  parentObject: Object,
  key: string,
  value: string,
): any {
  if (value[0] === '$') {
    if (value === '$') {
      // A very common symbol.
      if (key === '0') {
        // This is the first slot of an element tuple. We'll pop later when we
        // parse the array itself.
        beginElement();
      }
      return REACT_ELEMENT_TYPE;
    }
    switch (value[1]) {
      case '$': {
        // This was an escaped string value.
        return value.slice(1);
      }
      case 'L': {
        // Lazy node
        const id = parseInt(value.slice(2), 16);
        const chunk = getChunk(response, id);
        if (enableProfilerTimer && enableComponentPerformanceTrack) {
          if (
            initializingChunk !== null &&
            isArray(initializingChunk._children)
          ) {
            initializingChunk._children.push(chunk);
          }
        }
        // We create a React.lazy wrapper around any lazy values.
        // When passed into React, we'll know how to suspend on this.
        return createLazyChunkWrapper(chunk, 0);
      }
      case '@': {
        // Promise
        const id = parseInt(value.slice(2), 16);
        const chunk = getChunk(response, id);
        if (enableProfilerTimer && enableComponentPerformanceTrack) {
          if (
            initializingChunk !== null &&
            isArray(initializingChunk._children)
          ) {
            initializingChunk._children.push(chunk);
          }
        }
        return chunk;
      }
      case 'w': {
        if (enableFlightWeakThenables) {
          // Weak Promise
          const id = parseInt(value.slice(2), 16);
          const chunk = getWeakChunk(response, id);
          if (enableProfilerTimer && enableComponentPerformanceTrack) {
            if (
              initializingChunk !== null &&
              isArray(initializingChunk._children)
            ) {
              initializingChunk._children.push(chunk);
            }
          }
          return chunk;
        }
        return undefined;
      }
      case 'S': {
        // Symbol
        return Symbol.for(value.slice(2));
      }
      case 'y': {
        if (enableFlightLedgers) {
          // The total's declaration arrives before any model references to it.
          const record = getResponseLedgers(response).totals.get(
            parseInt(value.slice(2), 16),
          );
          if (record !== undefined) {
            const chunk = record.chunk;
            if (enableProfilerTimer && enableComponentPerformanceTrack) {
              if (
                initializingChunk !== null &&
                isArray(initializingChunk._children)
              ) {
                initializingChunk._children.push(chunk);
              }
            }
            return chunk;
          }
        }
        return undefined;
      }
      case 'h': {
        // Server Reference
        const ref = value.slice(2);
        return getOutlinedModel(
          response,
          ref,
          parentObject,
          key,
          loadServerReference,
        );
      }
      case 'H': {
        if (enableFlightObjectReferences) {
          // Server Reference to an object
          const ref = value.slice(2);
          return getOutlinedModel(
            response,
            ref,
            parentObject,
            key,
            loadServerObjectReference,
          );
        }
        return undefined;
      }
      case 'T': {
        // Temporary Reference
        const reference = '$' + value.slice(2);
        const temporaryReferences = response._tempRefs;
        if (temporaryReferences == null) {
          throw new Error(
            'Missing a temporary reference set but the RSC response returned a temporary reference. ' +
              'Pass a temporaryReference option with the set that was used with the reply.',
          );
        }
        return readTemporaryReference(temporaryReferences, reference);
      }
      case 'Q': {
        // Map
        const ref = value.slice(2);
        return getOutlinedModel(response, ref, parentObject, key, createMap);
      }
      case 'W': {
        // Set
        const ref = value.slice(2);
        return getOutlinedModel(response, ref, parentObject, key, createSet);
      }
      case 'B': {
        // Blob
        const ref = value.slice(2);
        return getOutlinedModel(response, ref, parentObject, key, createBlob);
      }
      case 'K': {
        // FormData
        const ref = value.slice(2);
        return getOutlinedModel(
          response,
          ref,
          parentObject,
          key,
          createFormData,
        );
      }
      case 'Z': {
        // Error
        if (__DEV__) {
          const ref = value.slice(2);
          return getOutlinedModel(
            response,
            ref,
            parentObject,
            key,
            resolveErrorDev,
          );
        } else {
          return resolveErrorProd(response);
        }
      }
      case 'i': {
        // Iterator
        const ref = value.slice(2);
        return getOutlinedModel(
          response,
          ref,
          parentObject,
          key,
          extractIterator,
        );
      }
      case 'I': {
        // $Infinity
        return Infinity;
      }
      case '-': {
        // $-0 or $-Infinity
        if (value === '$-0') {
          return -0;
        } else {
          return -Infinity;
        }
      }
      case 'N': {
        // $NaN
        return NaN;
      }
      case 'u': {
        // matches "$undefined"
        // Special encoding for `undefined` which can't be serialized as JSON otherwise.
        return undefined;
      }
      case 'D': {
        // Date
        return new Date(Date.parse(value.slice(2)));
      }
      case 'n': {
        // BigInt
        return BigInt(value.slice(2));
      }
      case 'P': {
        if (__DEV__) {
          // In DEV mode we allow debug objects to specify themselves as instances of
          // another constructor.
          const ref = value.slice(2);
          return getOutlinedModel(
            response,
            ref,
            parentObject,
            key,
            applyConstructor,
          );
        }
        //Fallthrough
      }
      case 'E': {
        if (__DEV__) {
          // In DEV mode we allow indirect eval to produce functions for logging.
          // This should not compile to eval() because then it has local scope access.
          const code = value.slice(2);
          try {
            // If this might be a class constructor with a static initializer or
            // static constructor then don't eval it. It might cause unexpected
            // side-effects. Instead, fallback to parsing out the function type
            // and name.
            if (!mightHaveStaticConstructor.test(code)) {
              // eslint-disable-next-line no-eval
              return (0, eval)(code);
            }
          } catch (x) {
            // Fallthrough to fallback case.
          }
          // We currently use this to express functions so we fail parsing it,
          // let's just return a blank function as a place holder.
          let fn;
          try {
            fn = getInferredFunctionApproximate(code);
            if (code.startsWith('Object.defineProperty(')) {
              const DESCRIPTOR = ',"name",{value:"';
              const idx = code.lastIndexOf(DESCRIPTOR);
              if (idx !== -1) {
                const name = JSON.parse(
                  code.slice(idx + DESCRIPTOR.length - 1, code.length - 2),
                );
                // $FlowFixMe[cannot-write]
                Object.defineProperty(fn, 'name', {value: name});
              }
            }
          } catch (_) {
            fn = function () {};
          }
          return fn;
        }
        // Fallthrough
      }
      case 'Y': {
        if (__DEV__) {
          if (value.length > 2) {
            const debugChannelCallback =
              response._debugChannel && response._debugChannel.callback;
            if (debugChannelCallback) {
              if (value[2] === '@') {
                // This is a deferred Promise.
                const ref = value.slice(3); // We assume this doesn't have a path just id.
                const id = parseInt(ref, 16);
                if (!response._chunks.has(id)) {
                  // We haven't seen this id before. Query the server to start sending it.
                  debugChannelCallback('P:' + ref);
                }
                // Start waiting. This now creates a pending chunk if it doesn't already exist.
                // This is the actual Promise we're waiting for.
                return getChunk(response, id);
              }
              const ref = value.slice(2); // We assume this doesn't have a path just id.
              const id = parseInt(ref, 16);
              if (!response._chunks.has(id)) {
                // We haven't seen this id before. Query the server to start sending it.
                debugChannelCallback('Q:' + ref);
              }
              // Start waiting. This now creates a pending chunk if it doesn't already exist.
              const chunk = getChunk(response, id);
              if (chunk.status === INITIALIZED) {
                // We already loaded this before. We can just use the real value.
                return chunk.value;
              }
              return defineLazyGetter(response, chunk, parentObject, key);
            }
          }

          // In DEV mode we encode omitted objects in logs as a getter that throws
          // so that when you try to access it on the client, you know why that
          // happened.
          if (key !== __PROTO__) {
            Object.defineProperty(parentObject, key, {
              get: function () {
                // TODO: We should ideally throw here to indicate a difference.
                return OMITTED_PROP_ERROR;
              },
              // no-op: the walk function may try to reassign this property
              // after parseModelString returns. With the JSON.parse reviver,
              // the engine's internal CreateDataProperty silently failed.
              // We use a no-op setter to match that behavior in strict mode.
              set: function () {},
              enumerable: true,
              configurable: false,
            });
          }
          return null;
        }
        // Fallthrough
      }
      default: {
        // We assume that anything else is a reference ID.
        const ref = value.slice(1);
        return getOutlinedModel(response, ref, parentObject, key, createModel);
      }
    }
  }
  return value;
}

function parseModelTuple(
  response: Response,
  value: {+[key: string]: JSONValue} | $ReadOnlyArray<JSONValue>,
): any {
  const tuple: [mixed, mixed, mixed, mixed] = value as any;

  if (tuple[0] === REACT_ELEMENT_TYPE) {
    // TODO: Consider having React just directly accept these arrays as elements.
    // Or even change the ReactElement type to be an array.
    // An owner or stack that is not there yet is null until its slot is
    // fulfilled. See fulfillReferenceSlot.
    return createElement(
      response,
      tuple[1],
      tuple[2],
      tuple[3],
      __DEV__ && !isUnfulfilledReference((tuple as any)[4])
        ? (tuple as any)[4]
        : null,
      __DEV__ && !isUnfulfilledReference((tuple as any)[5])
        ? (tuple as any)[5]
        : null,
      __DEV__ ? (tuple as any)[6] : 0,
    );
  }
  return value;
}

function missingCall() {
  throw new Error(
    'Trying to call a function from "use server" but the callServer option ' +
      'was not implemented in your router runtime.',
  );
}

function markIOStarted(this: Response) {
  this._debugIOStarted = true;
}

function ResponseInstance(
  this: $FlowFixMe,
  bundlerConfig: ServerConsumerModuleMap,
  serverReferenceConfig: null | ServerManifest,
  moduleLoading: ModuleLoading,
  callServer: void | CallServerCallback,
  encodeFormAction: void | EncodeFormActionCallback,
  nonce: void | string,
  temporaryReferences: void | TemporaryReferenceSet,
  allowPartialStream: boolean,
  findSourceMapURL: void | FindSourceMapURLCallback, // DEV-only
  replayConsole: boolean, // DEV-only
  environmentName: void | string, // DEV-only
  debugStartTime: void | number, // DEV-only
  debugEndTime: void | number, // DEV-only
  debugChannel: void | DebugChannel, // DEV-only
  debugRequestId: string | void, // DEV-only
) {
  const chunks: Map<number, SomeChunk<any>> = new Map();
  this._bundlerConfig = bundlerConfig;
  this._serverReferenceConfig = serverReferenceConfig;
  this._moduleLoading = moduleLoading;
  this._callServer = callServer !== undefined ? callServer : missingCall;
  this._encodeFormAction = encodeFormAction;
  this._nonce = nonce;
  this._chunks = chunks;
  this._handlers = new WeakMap();
  this._queuedReferences = null;
  this._continuingReferences = false;
  this._queuedChunkListeners = null;
  this._flushingChunkListeners = false;
  this._queuedGroupChecks = [];
  this._queuedCallbacks = [];
  this._workDepth = 0;
  this._flushingGroupChecks = false;
  // Preserve a leading U+FEFF instead of consuming it as an encoding signature.
  this._stringDecoder = createStringDecoder(true);
  this._closed = false;
  this._closedReason = null;
  this._allowPartialStream = allowPartialStream;
  this._tempRefs = temporaryReferences;
  if (enableFlightLedgers) {
    this._ledgers = null;
  }
  // $FlowFixMe[constant-condition]
  if (usedWithSSR) {
    this._readerContext = null;
  }
  if (enableProfilerTimer && enableComponentPerformanceTrack) {
    this._timeOrigin = 0;
    this._pendingInitialRender = null;
  }
  if (__DEV__) {
    this._pendingChunks = 0;
    this._missingChunks =
      debugChannel === undefined || !debugChannel.hasReadable
        ? new Set()
        : null;
    this._weakResponse = {
      weak: new WeakRef(this),
      response: this,
    };
    // TODO: The Flight Client can be used in a Client Environment too and we should really support
    // getting the owner there as well, but currently the owner of ReactComponentInfo is typed as only
    // supporting other ReactComponentInfo as owners (and not Fiber or Fizz's ComponentStackNode).
    // We need to update all the callsites consuming ReactComponentInfo owners to support those.
    // In the meantime we only check ReactSharedInteralsServer since we know that in an RSC environment
    // the only owners will be ReactComponentInfo.
    const rootOwner: null | ReactComponentInfo =
      ReactSharedInteralsServer === undefined ||
      ReactSharedInteralsServer.A === null
        ? null
        : (ReactSharedInteralsServer.A.getOwner() as any);

    this._debugRootOwner = rootOwner;
    this._debugRootStack =
      rootOwner !== null
        ? // TODO: Consider passing the top frame in so we can avoid internals showing up.
          new Error('react-stack-top-frame')
        : null;

    const rootEnv = environmentName === undefined ? 'Server' : environmentName;
    if (supportsCreateTask) {
      // Any stacks that appear on the server need to be rooted somehow on the client
      // so we create a root Task for this response which will be the root owner for any
      // elements created by the server. We use the "use server" string to indicate that
      // this is where we enter the server from the client.
      // TODO: Make this string configurable.
      this._debugRootTask = (console as any).createTask(
        '"use ' + rootEnv.toLowerCase() + '"',
      );
    }
    // Track the start of the fetch to the best of our knowledge.
    // Note: createFromFetch allows this to be marked at the start of the fetch
    // where as if you use createFromReadableStream from the body of the fetch
    // then the start time is when the headers resolved.
    this._debugStartTime =
      debugStartTime == null ? performance.now() : debugStartTime;
    this._debugIOStarted = false;
    // We consider everything before the first setTimeout task to be cached data
    // and is not considered I/O required to load the stream.
    setTimeout(markIOStarted.bind(this), 0);
    this._debugEndTime = debugEndTime === undefined ? null : debugEndTime;
    this._debugRequestId = debugRequestId;
    this._debugFindSourceMapURL = findSourceMapURL;
    this._debugChannel = debugChannel;
    this._blockedConsole = null;
    this._replayConsole = replayConsole;
    this._rootEnvironmentName = rootEnv;
    if (debugChannel) {
      if (debugChannelRegistry === null) {
        // We can't safely clean things up later, so we immediately close the
        // debug channel.
        closeDebugChannel(debugChannel);
        this._debugChannel = undefined;
      } else {
        // When a Response gets GC:ed because nobody is referring to any of the
        // objects that lazily load from the Response anymore, then we can close
        // the debug channel.
        debugChannelRegistry.register(this, debugChannel, this);
      }
    }
  }
  if (enableProfilerTimer && enableComponentPerformanceTrack) {
    // Since we don't know when recording of profiles will start and stop, we have to
    // mark the order over and over again.
    if (replayConsole) {
      markAllTracksInOrder();
    }
  }
}

export function createResponse(
  bundlerConfig: ServerConsumerModuleMap,
  serverReferenceConfig: null | ServerManifest,
  moduleLoading: ModuleLoading,
  callServer: void | CallServerCallback,
  encodeFormAction: void | EncodeFormActionCallback,
  nonce: void | string,
  temporaryReferences: void | TemporaryReferenceSet,
  allowPartialStream: boolean,
  findSourceMapURL: void | FindSourceMapURLCallback, // DEV-only
  replayConsole: boolean, // DEV-only
  environmentName: void | string, // DEV-only
  debugStartTime: void | number, // DEV-only
  debugEndTime: void | number, // DEV-only
  debugChannel: void | DebugChannel, // DEV-only
  debugRequestId: string | void, // DEV-only
): WeakResponse {
  if (__DEV__) {
    // We use eval to create fake function stacks which includes Component stacks.
    // A warning would be noise if you used Flight without Components and don't encounter
    // errors. We're warning eagerly so that you configure your environment accordingly
    // before you encounter an error.
    checkEvalAvailabilityOnceDev();
  }

  return getWeakResponse(
    // $FlowFixMe[invalid-constructor]: the shapes are exact here but Flow doesn't like constructors
    new ResponseInstance(
      bundlerConfig,
      serverReferenceConfig,
      moduleLoading,
      callServer,
      encodeFormAction,
      nonce,
      temporaryReferences,
      allowPartialStream,
      findSourceMapURL,
      replayConsole,
      environmentName,
      debugStartTime,
      debugEndTime,
      debugChannel,
      debugRequestId,
    ),
  );
}

export type StreamState = {
  _rowState: RowParserState,
  _rowID: number, // parts of a row ID parsed so far
  _rowTag: number, // 0 indicates that we're currently parsing the row ID
  _rowLength: number, // remaining bytes in the row. 0 indicates that we're looking for a newline.
  _buffer: Array<Uint8Array>, // chunks received so far as part of this row
  _debugInfo: ReactIOInfo, // DEV-only
  _debugTargetChunkSize: number, // DEV-only
};

export function createStreamState(
  weakResponse: WeakResponse, // DEV-only
  streamDebugValue: mixed, // DEV-only
): StreamState {
  const streamState: StreamState = {
    _rowState: 0,
    _rowID: 0,
    _rowTag: 0,
    _rowLength: 0,
    _buffer: [],
  } as Omit<StreamState, '_debugInfo' | '_debugTargetChunkSize'> as any;
  if (__DEV__) {
    const response = unwrapWeakResponse(weakResponse);
    // Create an entry for the I/O to load the stream itself.
    const debugValuePromise = Promise.resolve(streamDebugValue);
    (debugValuePromise as any).status = 'fulfilled';
    (debugValuePromise as any).value = streamDebugValue;
    streamState._debugInfo = {
      name: 'rsc stream',
      start: response._debugStartTime,
      end: response._debugStartTime, // will be updated once we finish a chunk
      byteSize: 0, // will be updated as we resolve a data chunk
      value: debugValuePromise,
      owner: response._debugRootOwner,
      debugStack: response._debugRootStack,
      debugTask: response._debugRootTask,
    };
    streamState._debugTargetChunkSize = MIN_CHUNK_SIZE;
  }
  return streamState;
}

// Depending on set up the chunks of a TLS connection can vary in size. However in practice it's often
// at 64kb or even multiples of 64kb. It can also be smaller but in practice it also happens that 64kb
// is around what you can download on fast 4G connection in 300ms which is what we throttle reveals at
// anyway. The net effect is that in practice, you won't really reveal anything in smaller units than
// 64kb if they're revealing at maximum speed in production. Therefore we group smaller chunks into
// these larger chunks since in production that's more realistic.
// TODO: If the stream is compressed, then you could fit much more in a single 300ms so maybe it should
// actually be larger.
const MIN_CHUNK_SIZE = 65536;

function incrementChunkDebugInfo(
  streamState: StreamState,
  chunkLength: number,
): void {
  if (__DEV__) {
    const debugInfo: ReactIOInfo = streamState._debugInfo;
    const endTime = performance.now();
    const previousEndTime = debugInfo.end;
    const newByteLength = (debugInfo.byteSize as any as number) + chunkLength;
    if (
      newByteLength > streamState._debugTargetChunkSize ||
      endTime > previousEndTime + 10
    ) {
      // This new chunk would overshoot the chunk size so therefore we treat it as its own new chunk
      // by cloning the old one. Similarly, if some time has passed we assume that it was actually
      // due to the server being unable to flush chunks faster e.g. due to I/O so it would be a
      // new chunk in production even if the buffer hasn't been reached.
      streamState._debugInfo = {
        name: debugInfo.name,
        start: debugInfo.start,
        end: endTime,
        byteSize: newByteLength,
        value: debugInfo.value,
        owner: debugInfo.owner,
        debugStack: debugInfo.debugStack,
        debugTask: debugInfo.debugTask,
      };
      streamState._debugTargetChunkSize = newByteLength + MIN_CHUNK_SIZE;
    } else {
      // Otherwise we reuse the old chunk but update the end time and byteSize to the latest.
      // $FlowFixMe[cannot-write]
      debugInfo.end = endTime;
      // $FlowFixMe[cannot-write]
      debugInfo.byteSize = newByteLength;
    }
  }
}

function addAsyncInfo(chunk: SomeChunk<any>, asyncInfo: ReactAsyncInfo): void {
  const value = resolveLazy(chunk.value);
  if (
    typeof value === 'object' &&
    value !== null &&
    (isArray(value) ||
      typeof value[ASYNC_ITERATOR] === 'function' ||
      value.$$typeof === REACT_ELEMENT_TYPE ||
      value.$$typeof === REACT_LAZY_TYPE)
  ) {
    if (isArray(value._debugInfo)) {
      // $FlowFixMe[method-unbinding]
      value._debugInfo.push(asyncInfo);
    } else if (!Object.isFrozen(value)) {
      // TODO: Debug info is dropped for frozen elements. See the TODO in
      // moveDebugInfoFromChunkToInnerValue.
      Object.defineProperty(value as any, '_debugInfo', {
        configurable: false,
        enumerable: false,
        writable: true,
        value: [asyncInfo],
      });
    }
  } else {
    // $FlowFixMe[method-unbinding]
    chunk._debugInfo.push(asyncInfo);
  }
}

function resolveChunkDebugInfo(
  response: Response,
  streamState: StreamState,
  chunk: SomeChunk<any>,
): void {
  if (__DEV__) {
    // Only include stream information after a macrotask. Any chunk processed
    // before that is considered cached data.
    if (response._debugIOStarted) {
      // Add the currently resolving chunk's debug info representing the stream
      // to the Promise that was waiting on the stream, or its underlying value.
      const asyncInfo: ReactAsyncInfo = {awaited: streamState._debugInfo};
      if (chunk.status === PENDING || chunk.status === BLOCKED) {
        const boundAddAsyncInfo = addAsyncInfo.bind(null, chunk, asyncInfo);
        chunk.then(boundAddAsyncInfo, boundAddAsyncInfo);
      } else {
        addAsyncInfo(chunk, asyncInfo);
      }
    }
  }
}

function resolveDebugHalt(response: Response, id: number): void {
  const chunks = response._chunks;
  let chunk = chunks.get(id);
  if (!chunk) {
    chunks.set(id, (chunk = createPendingChunk(response)));
  } else {
  }
  if (
    chunk.status !== PENDING &&
    chunk.status !== PENDING_WEAK &&
    chunk.status !== BLOCKED
  ) {
    return;
  }
  haltChunk(response, chunk);
}

function resolveModel(
  response: Response,
  id: number,
  model: UninitializedModel,
  streamState: StreamState,
): void {
  const chunks = response._chunks;
  const chunk = chunks.get(id);
  if (!chunk) {
    const newChunk: ResolvedModelChunk<any> = createResolvedModelChunk(
      response,
      model,
    );
    if (__DEV__) {
      resolveChunkDebugInfo(response, streamState, newChunk);
    }
    chunks.set(id, newChunk);
  } else {
    if (__DEV__) {
      resolveChunkDebugInfo(response, streamState, chunk);
    }
    resolveModelChunk(response, chunk, model);
  }
}

function resolveText(
  response: Response,
  id: number,
  text: string,
  streamState: StreamState,
): void {
  const chunks = response._chunks;
  const chunk = chunks.get(id);
  if (chunk && chunk.status !== PENDING) {
    // If we get more data to an already resolved ID, we assume that it's
    // a stream chunk since any other row shouldn't have more than one entry.
    const streamChunk: InitializedStreamChunk<any> = chunk as any;
    const controller = streamChunk.reason;
    controller.enqueueValue(text);
    return;
  }
  if (chunk) {
    releasePendingChunk(response, chunk);
  }
  const newChunk = createInitializedTextChunk(response, text);
  if (__DEV__) {
    resolveChunkDebugInfo(response, streamState, newChunk);
  }
  chunks.set(id, newChunk);
}

function resolveBuffer(
  response: Response,
  id: number,
  buffer: $ArrayBufferView | ArrayBuffer,
  streamState: StreamState,
): void {
  const chunks = response._chunks;
  const chunk = chunks.get(id);
  if (chunk && chunk.status !== PENDING) {
    // If we get more data to an already resolved ID, we assume that it's
    // a stream chunk since any other row shouldn't have more than one entry.
    const streamChunk: InitializedStreamChunk<any> = chunk as any;
    const controller = streamChunk.reason;
    controller.enqueueValue(buffer);
    return;
  }
  if (chunk) {
    releasePendingChunk(response, chunk);
  }
  const newChunk = createInitializedBufferChunk(response, buffer);
  if (__DEV__) {
    resolveChunkDebugInfo(response, streamState, newChunk);
  }
  chunks.set(id, newChunk);
}

function resolveModule(
  response: Response,
  id: number,
  model: UninitializedModel,
  streamState: StreamState,
): void {
  const chunks = response._chunks;
  const chunk = chunks.get(id);
  const prevHandler = initializingHandler;
  initializingHandler = null;
  let clientReferenceMetadata: ClientReferenceMetadata;
  try {
    clientReferenceMetadata = parseModel(response, model);
    if (initializingHandler !== null) {
      // We resolve the client reference below and have nothing to wait on,
      // so the metadata can't reference a row that hasn't arrived.
      throw new Error(
        'A client reference was blocked on a row that has not been received yet. ' +
          'This is a bug in React.',
      );
    }
  } finally {
    initializingHandler = prevHandler;
  }
  const clientReference = resolveClientReference<$FlowFixMe>(
    response._bundlerConfig,
    clientReferenceMetadata,
  );

  // $FlowFixMe[constant-condition]
  const readerContext = usedWithSSR ? response._readerContext : null;
  if (readerContext === null) {
    prepareDestinationForModule(
      response._moduleLoading,
      response._nonce,
      clientReferenceMetadata,
    );
  } else {
    readerContext(
      prepareDestinationForModule.bind(
        null,
        response._moduleLoading,
        response._nonce,
        clientReferenceMetadata,
      ),
    );
  }

  // TODO: Add an option to encode modules that are lazy loaded.
  // For now we preload all modules as early as possible since it's likely
  // that we'll need them.
  const promise = preloadModule(clientReference);
  if (promise) {
    let blockedChunk: BlockedChunk<any>;
    if (!chunk) {
      // Technically, we should just treat promise as the chunk in this
      // case. Because it'll just behave as any other promise.
      blockedChunk = createBlockedChunk(response);
      chunks.set(id, blockedChunk);
    } else {
      releasePendingChunk(response, chunk);
      // This can't actually happen because we don't have any forward
      // references to modules.
      blockedChunk = chunk as any;
      blockedChunk.status = BLOCKED;
    }
    if (__DEV__) {
      resolveChunkDebugInfo(response, streamState, blockedChunk);
    }
    promise.then(
      () => resolveModuleChunk(response, blockedChunk, clientReference),
      error => triggerErrorOnChunk(response, blockedChunk, error),
    );
  } else {
    if (!chunk) {
      const newChunk = createResolvedModuleChunk(response, clientReference);
      if (__DEV__) {
        resolveChunkDebugInfo(response, streamState, newChunk);
      }
      chunks.set(id, newChunk);
    } else {
      if (__DEV__) {
        resolveChunkDebugInfo(response, streamState, chunk);
      }
      // This can't actually happen because we don't have any forward
      // references to modules.
      resolveModuleChunk(response, chunk, clientReference);
    }
  }
}

function resolveStream<T: ReadableStream | $AsyncIterable<any, any, void>>(
  response: Response,
  id: number,
  stream: T,
  controller: FlightStreamController,
  streamState: StreamState,
): void {
  const chunks = response._chunks;
  const chunk = chunks.get(id);
  if (!chunk) {
    const newChunk = createInitializedStreamChunk(response, stream, controller);
    if (__DEV__) {
      resolveChunkDebugInfo(response, streamState, newChunk);
    }
    chunks.set(id, newChunk);
    return;
  }
  if (__DEV__) {
    resolveChunkDebugInfo(response, streamState, chunk);
  }
  if (chunk.status !== PENDING) {
    // We already resolved. We didn't expect to see this.
    return;
  }

  const resolveListeners = chunk.value;

  if (__DEV__) {
    // Initialize any debug info and block the initializing chunk on any
    // unresolved entries.
    if (chunk._debugChunk != null) {
      const prevHandler = initializingHandler;
      const prevChunk = initializingChunk;
      initializingHandler = null;
      const cyclicChunk: BlockedChunk<T> = chunk as any;
      cyclicChunk.status = BLOCKED;
      cyclicChunk.value = null;
      cyclicChunk.reason = null;
      if ((enableProfilerTimer && enableComponentPerformanceTrack) || __DEV__) {
        initializingChunk = cyclicChunk;
      }
      let blockedOnDebugInfo = false;
      try {
        initializeDebugChunk(response, chunk);
        if (initializingHandler !== null) {
          if (initializingHandler.errored) {
            // Ignore error parsing debug info, we'll report the original error instead.
          } else if (initializingHandler.deps > 0) {
            // Leave blocked until we can resolve all the debug info.
            initializingHandler.value = stream;
            initializingHandler.reason = controller;
            const handler = initializingHandler;
            registerHandler(response, handler, cyclicChunk);
            // The stream is initialized like a model: once its references are
            // released, or together with a group.
            queueGroupCheck(response, handler);
            blockedOnDebugInfo = true;
          }
        }
      } finally {
        initializingHandler = prevHandler;
        initializingChunk = prevChunk;
      }
      if (blockedOnDebugInfo) {
        flushGroupChecks(response);
        return;
      }
    }
  }

  const resolvedChunk: InitializedStreamChunk<T> = chunk as any;
  resolvedChunk.status = INITIALIZED;
  resolvedChunk.value = stream;
  resolvedChunk.reason = controller;
  if (resolveListeners !== null) {
    wakeChunk(response, resolveListeners, chunk.value, chunk as any);
  } else {
    if (__DEV__) {
      processChunkDebugInfo(response, resolvedChunk, stream);
    }
  }
}

function startReadableStream<T>(
  response: Response,
  id: number,
  type: void | 'bytes',
  streamState: StreamState,
): void {
  let controller: ReadableStreamController = null as any;
  let closed = false;
  let canceled = false;
  const stream = new ReadableStream({
    type: type,
    start(c) {
      controller = c;
    },
    cancel() {
      // The consumer is done with the stream. Rows that are still arriving
      // for it are dropped.
      canceled = true;
      closed = true;
      previousBlockedChunk = null;
    },
  });
  let previousBlockedChunk: SomeChunk<T> | null = null;
  function enqueue(value: T): void {
    if (!canceled) {
      controller.enqueue(value);
    }
  }
  function fail(error: mixed): void {
    if (!canceled) {
      // $FlowFixMe[incompatible-type]
      controller.error(error);
    }
  }
  function closeStream(): void {
    if (canceled) {
      return;
    }
    controller.close();
    // Closing a byte stream leaves a BYOB read that is already waiting
    // pending. Only responding to its request settles it.
    // $FlowFixMe[prop-missing]
    const byobRequest = type === 'bytes' ? controller.byobRequest : null;
    if (byobRequest != null) {
      byobRequest.respond(0);
    }
  }
  const flightController = {
    enqueueValue(value: T): void {
      if (canceled) {
        return;
      }
      if (previousBlockedChunk === null) {
        enqueue(value);
      } else {
        // We're still waiting on a previous chunk so we can't enqueue quite yet.
        previousBlockedChunk.then(function () {
          enqueue(value);
        });
      }
    },
    enqueueModel(json: UninitializedModel): void {
      if (canceled) {
        return;
      }
      if (previousBlockedChunk === null) {
        // If we're not blocked on any other chunks, we can try to eagerly initialize
        // this as a fast-path to avoid awaiting them.
        const chunk: ResolvedModelChunk<T> = createResolvedModelChunk(
          response,
          json,
        );
        initializeModelChunk(chunk);
        const initializedChunk: SomeChunk<T> = chunk;
        if (initializedChunk.status === INITIALIZED) {
          enqueue(initializedChunk.value);
        } else {
          chunk.then(enqueue, fail);
          previousBlockedChunk = chunk;
        }
      } else {
        // We're still waiting on a previous chunk so we can't enqueue quite yet.
        const blockedChunk = previousBlockedChunk;
        const chunk: SomeChunk<T> = createPendingChunk(response);
        chunk.then(v => {
          if (previousBlockedChunk === chunk) {
            // We were still the last chunk so we can now clear the queue and return
            // to synchronous emitting.
            previousBlockedChunk = null;
          }
          enqueue(v);
        }, fail);
        previousBlockedChunk = chunk;
        blockedChunk.then(function () {
          resolveModelChunk(response, chunk, json);
        });
      }
    },
    close(json: UninitializedModel): void {
      if (closed) {
        return;
      }
      closed = true;
      if (previousBlockedChunk === null) {
        closeStream();
      } else {
        const blockedChunk = previousBlockedChunk;
        // We shouldn't get any more enqueues after this so we can set it back to null.
        previousBlockedChunk = null;
        blockedChunk.then(closeStream);
      }
    },
    error(error: mixed): void {
      if (closed) {
        return;
      }
      closed = true;
      if (previousBlockedChunk === null) {
        // $FlowFixMe[incompatible-type]
        controller.error(error);
      } else {
        const blockedChunk = previousBlockedChunk;
        // We shouldn't get any more enqueues after this so we can set it back to null.
        previousBlockedChunk = null;
        blockedChunk.then(() => fail(error));
      }
    },
  };
  resolveStream(response, id, stream, flightController, streamState);
}

function asyncIterator(this: $AsyncIterator<any, any, void>) {
  // Self referencing iterator.
  return this;
}

function createIterator<T>(
  next: (arg: void) => SomeChunk<IteratorResult<T, T>>,
): $AsyncIterator<T, T, void> {
  const iterator: any = {
    next: next,
    // TODO: Add return/throw as options for aborting.
  };
  // TODO: The iterator could inherit the AsyncIterator prototype which is not exposed as
  // a global but exists as a prototype of an AsyncGenerator. However, it's not needed
  // to satisfy the iterable protocol.
  (iterator as any)[ASYNC_ITERATOR] = asyncIterator;
  return iterator;
}

function startAsyncIterable<T>(
  response: Response,
  id: number,
  iterator: boolean,
  streamState: StreamState,
): void {
  const buffer: Array<SomeChunk<IteratorResult<T, T>>> = [];
  let closed = false;
  let nextWriteIndex = 0;
  const flightController = {
    enqueueValue(value: T): void {
      if (nextWriteIndex === buffer.length) {
        buffer[nextWriteIndex] = createInitializedIteratorResultChunk(
          response,
          value,
          false,
        );
      } else {
        const chunk: PendingChunk<IteratorResult<T, T>> = buffer[
          nextWriteIndex
        ] as any;
        const resolveListeners = chunk.value;
        const rejectListeners = chunk.reason;
        const initializedChunk: InitializedChunk<IteratorResult<T, T>> =
          chunk as any;
        initializedChunk.status = INITIALIZED;
        initializedChunk.value = {done: false, value: value};
        initializedChunk.reason = null;
        if (resolveListeners !== null) {
          wakeChunkIfInitialized(
            response,
            chunk,
            resolveListeners,
            rejectListeners,
          );
        }
      }
      nextWriteIndex++;
    },
    enqueueModel(value: UninitializedModel): void {
      if (nextWriteIndex === buffer.length) {
        buffer[nextWriteIndex] = createResolvedIteratorResultChunk(
          response,
          value,
          false,
        );
      } else {
        resolveIteratorResultChunk(
          response,
          buffer[nextWriteIndex],
          value,
          false,
        );
      }
      nextWriteIndex++;
    },
    close(value: UninitializedModel): void {
      if (closed) {
        return;
      }
      closed = true;
      if (nextWriteIndex === buffer.length) {
        buffer[nextWriteIndex] = createResolvedIteratorResultChunk(
          response,
          value,
          true,
        );
      } else {
        resolveIteratorResultChunk(
          response,
          buffer[nextWriteIndex],
          value,
          true,
        );
      }
      nextWriteIndex++;
      while (nextWriteIndex < buffer.length) {
        // In generators, any extra reads from the iterator have the value undefined.
        resolveIteratorResultChunk(
          response,
          buffer[nextWriteIndex++],
          '"$undefined"',
          true,
        );
      }
    },
    error(error: Error): void {
      if (closed) {
        return;
      }
      closed = true;
      if (nextWriteIndex === buffer.length) {
        buffer[nextWriteIndex] =
          createPendingChunk<IteratorResult<T, T>>(response);
      }
      while (nextWriteIndex < buffer.length) {
        triggerErrorOnChunk(response, buffer[nextWriteIndex++], error);
      }
    },
  };

  const iterable: $AsyncIterable<T, T, void> = {} as any;
  // $FlowFixMe[cannot-write]
  iterable[ASYNC_ITERATOR] = (): $AsyncIterator<T, T, void> => {
    let nextReadIndex = 0;
    return createIterator(arg => {
      if (arg !== undefined) {
        throw new Error(
          'Values cannot be passed to next() of AsyncIterables passed to Client Components.',
        );
      }
      if (nextReadIndex === buffer.length) {
        if (closed) {
          // $FlowFixMe[invalid-constructor] Flow doesn't support functions as constructors
          return new ReactPromise(
            INITIALIZED,
            {done: true, value: undefined},
            null,
          );
        }
        buffer[nextReadIndex] =
          createPendingChunk<IteratorResult<T, T>>(response);
      }
      return buffer[nextReadIndex++];
    });
  };

  // TODO: If it's a single shot iterator we can optimize memory by cleaning up the buffer after
  // reading through the end, but currently we favor code size over this optimization.
  resolveStream(
    response,
    id,
    iterator ? iterable[ASYNC_ITERATOR]() : iterable,
    flightController,
    streamState,
  );
}

function stopStream(
  response: Response,
  id: number,
  row: UninitializedModel,
): void {
  const chunks = response._chunks;
  const chunk = chunks.get(id);
  if (!chunk || chunk.status !== INITIALIZED) {
    // We didn't expect not to have an existing stream;
    return;
  }
  if (__DEV__) {
    if (--response._pendingChunks === 0) {
      // We're no longer waiting for any more chunks. We can release the strong
      // reference to the response. We'll regain it if we ask for any more data
      // later on.
      response._weakResponse.response = null;
    }
  }
  const streamChunk: InitializedStreamChunk<any> = chunk as any;
  const controller = streamChunk.reason;
  controller.close(row === '' ? '"$undefined"' : row);
}

type ErrorWithDigest = Error & {digest?: string};
function resolveErrorProd(response: Response): Error {
  if (__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'resolveErrorProd should never be called in development mode. Use resolveErrorDev instead. This is a bug in React.',
    );
  }
  const error = new Error(
    'An error occurred in the Server Components render. The specific message is omitted in production' +
      ' builds to avoid leaking sensitive details. A digest property is included on this error instance which' +
      ' may provide additional details about the nature of the error.',
  );
  error.stack = 'Error: ' + error.message;
  return error;
}

function resolveErrorDev(
  response: Response,
  errorInfo: ReactErrorInfoDev,
): Error {
  return createErrorDev(response, errorInfo, null);
}

// The cause and the errors are parsed into `details`, or into the Error itself
// if `details` is null.
function createErrorDev(
  response: Response,
  errorInfo: ReactErrorInfoDev,
  details: null | {cause?: mixed, errors?: mixed},
): Error {
  const name = errorInfo.name;
  const message = errorInfo.message;
  const stack = errorInfo.stack;
  const env = errorInfo.env;

  if (!__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'resolveErrorDev should never be called in production mode. Use resolveErrorProd instead. This is a bug in React.',
    );
  }

  let error;
  const isAggregateError =
    typeof AggregateError !== 'undefined' && 'errors' in errorInfo;
  // The cause and the errors are parsed into the Error below, once it exists.
  const callStack = buildFakeCallStack(
    response,
    stack,
    env,
    false,
    isAggregateError
      ? // $FlowFixMe[incompatible-use]
        AggregateError.bind(
          null,
          [],
          message ||
            'An error occurred in the Server Components render but no message was provided',
        )
      : // $FlowFixMe[incompatible-use]
        Error.bind(
          null,
          message ||
            'An error occurred in the Server Components render but no message was provided',
        ),
  );

  let ownerTask: null | ConsoleTask = null;
  if (errorInfo.owner != null) {
    const ownerRef = errorInfo.owner.slice(1);
    // TODO: This is not resilient to the owner loading later in an Error like a debug channel.
    // The whole error serialization should probably go through the regular model at least for DEV.
    // The owner is only read here. If it has not arrived, the Error is created
    // without it. Its cause and its errors do not wait for it, so it is looked
    // up outside of their handler.
    const prevHandler = initializingHandler;
    initializingHandler = null;
    let owner;
    try {
      owner = getOutlinedModel(response, ownerRef, {}, '', createModel);
    } finally {
      initializingHandler = prevHandler;
    }
    if (owner !== null && !isUnfulfilledReference(owner)) {
      ownerTask = initializeFakeTask(response, owner);
    }
  }

  if (ownerTask === null) {
    const rootTask = getRootTask(response, env);
    if (rootTask != null) {
      error = rootTask.run(callStack);
    } else {
      error = callStack();
    }
  } else {
    error = ownerTask.run(callStack);
  }

  (error as any).name = name;
  (error as any).environmentName = env;
  // We don't serialize Error.cause or AggregateError.errors in prod so we
  // never need to deserialize them there.
  // $FlowFixMe[constant-condition]
  if (__DEV__ && 'cause' in errorInfo) {
    if (details === null) {
      // Not enumerable, like the `cause` that the Error constructor sets.
      Object.defineProperty(error, 'cause', {
        configurable: true,
        enumerable: false,
        writable: true,
        value: reviveModel(
          response,
          // $FlowFixMe[incompatible-type] -- Flow thinks `cause` in `cause?: JSONValue` can be undefined after `in` check.
          errorInfo.cause as JSONValue,
          error,
          'cause',
        ),
      });
    } else {
      details.cause = reviveModel(
        response,
        // $FlowFixMe[incompatible-type] -- Flow thinks `cause` in `cause?: JSONValue` can be undefined after `in` check.
        errorInfo.cause as JSONValue,
        details,
        'cause',
      );
    }
  }
  if (__DEV__ && isAggregateError) {
    const target: any = details === null ? error : details;
    target.errors = reviveModel(
      response,
      // $FlowFixMe[incompatible-type]
      errorInfo.errors as JSONValue,
      target,
      'errors',
    );
  }
  return error;
}

function assignErrorDetails(
  error: Error,
  details: {cause?: mixed, errors?: mixed},
): void {
  if ('cause' in details) {
    // Not enumerable, like the `cause` that the Error constructor sets.
    Object.defineProperty(error, 'cause', {
      configurable: true,
      enumerable: false,
      writable: true,
      value: details.cause,
    });
  }
  if ('errors' in details) {
    (error as any).errors = details.errors;
  }
}

function resolveErrorModel(
  response: Response,
  id: number,
  row: UninitializedModel,
  streamState: StreamState,
): void {
  const chunks = response._chunks;
  const chunk = chunks.get(id);
  const errorInfo = JSON.parse(row);
  let error;
  if (__DEV__) {
    // An Error row is handed out right away, before its cause and its errors
    // have loaded. They are parsed on the side, like a model of their own, and
    // assigned to the Error once nothing in them is missing.
    const details: {cause?: mixed, errors?: mixed} = {};
    const prevHandler = initializingHandler;
    initializingHandler = null;
    try {
      error = createErrorDev(response, errorInfo, details);
      const handler = initializingHandler;
      if (handler === null) {
        assignErrorDetails(error, details);
      } else if (!handler.errored) {
        const blockedChunk: BlockedChunk<typeof details> =
          createBlockedChunk(response);
        handler.value = details;
        registerHandler(response, handler, blockedChunk);
        queueGroupCheck(response, handler);
        blockedChunk.then(assignErrorDetails.bind(null, error), () => {
          // A cause that failed to load is left out.
        });
      }
    } finally {
      initializingHandler = prevHandler;
    }
    flushGroupChecks(response);
  } else {
    error = resolveErrorProd(response);
  }
  (error as any).digest = errorInfo.digest;
  const errorWithDigest: ErrorWithDigest = error as any;
  if (!chunk) {
    const newChunk: ErroredChunk<any> = createErrorChunk(
      response,
      errorWithDigest,
    );
    if (__DEV__) {
      resolveChunkDebugInfo(response, streamState, newChunk);
    }
    chunks.set(id, newChunk);
  } else {
    if (__DEV__) {
      resolveChunkDebugInfo(response, streamState, chunk);
    }
    triggerErrorOnChunk(response, chunk, errorWithDigest);
  }
}

function resolveHint<Code: HintCode>(
  response: Response,
  code: Code,
  model: UninitializedModel,
): void {
  const hintModel: HintModel<Code> = parseModel(response, model);
  // $FlowFixMe[constant-condition]
  const readerContext = usedWithSSR ? response._readerContext : null;
  if (readerContext === null) {
    dispatchHint(code, hintModel);
  } else {
    readerContext(dispatchHint.bind(null, code, hintModel));
  }
}

// Ledger rows form a graph alongside the model. We can decode them without
// initializing model chunks, preserving the laziness of the main response.
// Once the stream closes, each total is computed from this graph on demand.

// The shared record plus the chunk the total resolves through.
type LedgerTotalRecord = {
  chunk: SomeChunk<mixed>,
  type: Ledger<empty>,
  pendingCaptureUnits: Array<UnitRecord>,
  graph: null | LedgerGraph,
  cell: null | LedgerCell,
  visitedUnits: null | WeakSet<UnitRecord>,
  entries: null | Array<mixed>,
};

type ResponseLedgers = {
  totals: Map<number, LedgerTotalRecord>,
  types: Map<number, Ledger<empty>>,
  units: Map<number, UnitRecord>,
  isTracking: boolean,
  dirtyUnits: null | UnitRecord,
  // A closed graph can never change again.
  closed: boolean,
};

function getResponseLedgers(response: Response): ResponseLedgers {
  let ledgers = response._ledgers;
  if (ledgers === null) {
    response._ledgers = ledgers = {
      totals: new Map(),
      types: new Map(),
      units: new Map(),
      isTracking: false,
      dirtyUnits: null,
      closed: false,
    };
  }
  return ledgers;
}

// Ending the main stream makes every total available. Finish totals with
// waiting readers or earlier polls so they can release their graphs; leave
// unread totals lazy.
//
// Even if the stream closes early (due to an abort, an error, Partial
// Prefetching, etc) we still compute the totals for what was already decoded.
function resolveLedgerTotalsAtClose(response: Response): void {
  if (!enableFlightLedgers) {
    return;
  }
  const ledgers = response._ledgers;
  if (ledgers !== null) {
    ledgers.closed = true;
    ledgers.totals.forEach(record => {
      const chunk = record.chunk;
      if (chunk.status === PENDING) {
        releasePendingChunk(response, chunk);
        const resolveListeners = chunk.value;
        const rejectListeners = chunk.reason;
        const resolvedChunk: ResolvedLedgerChunk<mixed> = chunk as any;
        resolvedChunk.status = RESOLVED_LEDGER;
        resolvedChunk.value = record;
        // Only DEV needs the response, to process debug info. Holding it in
        // production would keep the whole response alive for as long as an
        // unread total is.
        resolvedChunk.reason = __DEV__ ? response : null;
        if (resolveListeners !== null) {
          initializeLedgerChunk(resolvedChunk);
          wakeChunkIfInitialized(
            response,
            chunk,
            resolveListeners,
            rejectListeners,
          );
        } else if (record.cell !== null) {
          // Forwarding may have polled this total without subscribing to its
          // promise. Finalize it now so the token can release the response graph.
          initializeLedgerChunk(resolvedChunk);
        }
      }
    });
  }
}

function initializeLedgerChunk<T>(chunk: ResolvedLedgerChunk<T>): void {
  const record = chunk.value;
  const response = chunk.reason;
  const state = cloneLedgerCellValue(readLedgerTotal(record));
  // An unwritten min/max ledger resolves to undefined.
  const total = state === null ? undefined : state;
  const initializedChunk: InitializedChunk<mixed> = chunk as any;
  initializedChunk.status = INITIALIZED;
  initializedChunk.value = total;
  initializedChunk.reason = null;
  if (__DEV__ && response !== null) {
    processChunkDebugInfo(response, initializedChunk, total);
  }
}

function resolveLedgerType(response: Response, id: number, row: string): void {
  let kind: LedgerKind;
  switch (row.charCodeAt(0)) {
    case 48 /* "0" */:
      kind = BIT_LEDGER;
      break;
    case 49 /* "1" */:
      kind = MASK_LEDGER;
      break;
    case 50 /* "2" */:
      kind = MIN_LEDGER;
      break;
    case 51 /* "3" */:
      kind = MAX_LEDGER;
      break;
    case 52 /* "4" */:
      kind = SET_LEDGER;
      break;
    default:
      return;
  }
  getResponseLedgers(response).types.set(id, {kind});
}

function resolveLedgerTotal(response: Response, id: number, row: string): void {
  const typeId = parseInt(row, 16);
  const ledgers = getResponseLedgers(response);
  const type = ledgers.types.get(typeId);
  if (type === undefined) {
    return;
  }
  const chunk: SomeChunk<mixed> = createPendingChunk(response);
  const record: LedgerTotalRecord = {
    chunk,
    type,
    pendingCaptureUnits: [],
    graph: ledgers,
    cell: null,
    visitedUnits: null,
    entries: null,
  };
  ledgers.totals.set(id, record);
  // Marked so a server serializing this total into its own response forwards
  // the record instead of awaiting the chunk.
  // TODO: Stamping fields onto a ReactPromise gives total chunks a second
  // shape and stores these fields outside the object. A dedicated chunk
  // constructor would avoid both at the cost of duplicating the pending
  // bookkeeping; not worth it for the few totals a response declares.
  const decoded: DecodedLedgerTotal = chunk as any;
  decoded.$$typeof = REACT_LEDGER_TOTAL_TYPE;
  decoded.total = record;
}

function getOrCreateUnit(ledgers: ResponseLedgers, id: number): UnitRecord {
  let unit = ledgers.units.get(id);
  if (unit === undefined) {
    unit = {
      children: null,
      capturedLedgers: null,
      cells: null,
      references: null,
      isQueued: false,
      nextDirty: null,
      newEntries: null,
    };
    ledgers.units.set(id, unit);
  }
  return unit;
}

// Coalesce changes until the next poll. Every started total consumes the same
// queue before it is cleared; later readers use their cached reductions.
function markUnitDirty(ledgers: ResponseLedgers, unit: UnitRecord): void {
  if (!ledgers.isTracking || unit.isQueued) {
    return;
  }
  unit.isQueued = true;
  unit.nextDirty = ledgers.dirtyUnits;
  ledgers.dirtyUnits = unit;
}

// Creator and total declarations arrive first. Reuse references may create a
// placeholder earlier; fill that same record so existing edges stay connected.
function resolveUnitDeclaration(
  response: Response,
  id: number,
  row: string,
): void {
  const declaration: LedgerUnitDeclaration = parseModel(response, row);
  const ledgers = getResponseLedgers(response);
  const units = ledgers.units;
  const unit = getOrCreateUnit(ledgers, id);
  const creatorId = declaration[0];
  if (creatorId !== null) {
    const creator = units.get(parseInt(creatorId, 16));
    if (creator !== undefined) {
      let children = creator.children;
      if (children === null) {
        creator.children = children = [];
      }
      children.push(unit);
      markUnitDirty(ledgers, creator);
    }
  }
  const totalIds = declaration[1];
  if (totalIds.length !== 0) {
    // This unit starts a capture occurrence for each listed total. Occurrences
    // can arrive after earlier polls, so queue them for the next traversal.
    const totals = ledgers.totals;
    const list: Array<Ledger<empty>> = [];
    for (let i = 0; i < totalIds.length; i++) {
      const record = totals.get(parseInt(totalIds[i], 16));
      if (record !== undefined) {
        list.push(record.type);
        record.pendingCaptureUnits.push(unit);
      }
    }
    unit.capturedLedgers = list;
  }
  markUnitDirty(ledgers, unit);
}

function resolveLedgerDelta(response: Response, id: number, row: string): void {
  // The type declaration determines the decoded payload's shape.
  const delta: [string, any] = parseModel(response, row);
  const ledgers = getResponseLedgers(response);
  const unit = ledgers.units.get(id);
  if (unit === undefined) {
    return;
  }
  const type = ledgers.types.get(parseInt(delta[0], 16));
  if (type === undefined) {
    return;
  }
  markUnitDirty(ledgers, unit);
  let cells = unit.cells;
  if (cells === null) {
    unit.cells = cells = new Map();
  }
  let cell = cells.get(type);
  if (cell === undefined) {
    cells.set(type, (cell = createLedgerCell(type)));
  }
  switch (cell.kind) {
    case BIT_LEDGER:
      cell.state = true;
      break;
    case MASK_LEDGER: {
      const state: number = delta[1];
      cell.state = (cell.state | state) >>> 0;
      break;
    }
    case MIN_LEDGER: {
      const state: number = delta[1];
      const previous = cell.state;
      if (previous === null || state < previous) {
        cell.state = state;
      }
      break;
    }
    case MAX_LEDGER: {
      const state: number = delta[1];
      const previous = cell.state;
      if (previous === null || state > previous) {
        cell.state = state;
      }
      break;
    }
    default: {
      const entries: Array<mixed> = delta[1];
      const state = cell.state;
      // A queued unit records its new entries for the totals that already
      // visited it.
      let added: void | Array<mixed>;
      if (unit.isQueued) {
        let newEntries = unit.newEntries;
        if (newEntries === null) {
          unit.newEntries = newEntries = new Map();
        }
        added = newEntries.get(type);
        if (added === undefined) {
          newEntries.set(type, (added = []));
        }
      }
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (added === undefined) {
          state.add(entry);
        } else if (!state.has(entry)) {
          state.add(entry);
          added.push(entry);
        }
      }
    }
  }
}

function resolveUnitReferences(
  response: Response,
  id: number,
  row: string,
): void {
  const references: LedgerReferencesRow = parseModel(response, row);
  const ledgers = getResponseLedgers(response);
  const units = ledgers.units;
  const unit = units.get(id);
  if (unit === undefined) {
    return;
  }
  markUnitDirty(ledgers, unit);
  let list = unit.references;
  if (list === null) {
    unit.references = list = [];
  }
  for (let i = 0; i < references.length; i++) {
    const target = getOrCreateUnit(ledgers, parseInt(references[i], 16));
    list.push(target);
  }
}

const supportsCreateTask = __DEV__ && !!(console as any).createTask;

type FakeFunction<T> = (() => T) => T;
const fakeFunctionCache: Map<string, FakeFunction<any>> = __DEV__
  ? new Map()
  : (null as any);

let fakeFunctionIdx = 0;
function createFakeFunction<T>(
  name: string,
  filename: string,
  sourceMap: null | string,
  line: number,
  col: number,
  enclosingLine: number,
  enclosingCol: number,
  environmentName: string,
): FakeFunction<T> {
  // This creates a fake copy of a Server Module. It represents a module that has already
  // executed on the server but we re-execute a blank copy for its stack frames on the client.

  const comment =
    '/* This module was rendered by a Server Component. Turn on Source Maps to see the server source. */';

  if (!name) {
    // An eval:ed function with no name gets the name "eval". We give it something more descriptive.
    name = '<anonymous>';
  }
  const encodedName = JSON.stringify(name);
  // We generate code where the call is at the line and column of the server executed code.
  // This allows us to use the original source map as the source map of this fake file to
  // point to the original source.
  let code;
  // Normalize line/col to zero based.
  if (enclosingLine < 1) {
    enclosingLine = 0;
  } else {
    enclosingLine--;
  }
  if (enclosingCol < 1) {
    enclosingCol = 0;
  } else {
    enclosingCol--;
  }
  if (line < 1) {
    line = 0;
  } else {
    line--;
  }
  if (col < 1) {
    col = 0;
  } else {
    col--;
  }
  if (line < enclosingLine || (line === enclosingLine && col < enclosingCol)) {
    // Protection against invalid enclosing information. Should not happen.
    enclosingLine = 0;
    enclosingCol = 0;
  }
  if (line < 1) {
    // Fit everything on the first line.
    const minCol = encodedName.length + 3;
    let enclosingColDistance = enclosingCol - minCol;
    if (enclosingColDistance < 0) {
      enclosingColDistance = 0;
    }
    let colDistance = col - enclosingColDistance - minCol - 3;
    if (colDistance < 0) {
      colDistance = 0;
    }
    code =
      '({' +
      encodedName +
      ':' +
      ' '.repeat(enclosingColDistance) +
      '_=>' +
      ' '.repeat(colDistance) +
      '_()})';
  } else if (enclosingLine < 1) {
    // Fit just the enclosing function on the first line.
    const minCol = encodedName.length + 3;
    let enclosingColDistance = enclosingCol - minCol;
    if (enclosingColDistance < 0) {
      enclosingColDistance = 0;
    }
    code =
      '({' +
      encodedName +
      ':' +
      ' '.repeat(enclosingColDistance) +
      '_=>' +
      '\n'.repeat(line - enclosingLine) +
      ' '.repeat(col) +
      '_()})';
  } else if (enclosingLine === line) {
    // Fit the enclosing function and callsite on same line.
    let colDistance = col - enclosingCol - 3;
    if (colDistance < 0) {
      colDistance = 0;
    }
    code =
      '\n'.repeat(enclosingLine - 1) +
      '({' +
      encodedName +
      ':\n' +
      ' '.repeat(enclosingCol) +
      '_=>' +
      ' '.repeat(colDistance) +
      '_()})';
  } else {
    // This is the ideal because we can always encode any position.
    code =
      '\n'.repeat(enclosingLine - 1) +
      '({' +
      encodedName +
      ':\n' +
      ' '.repeat(enclosingCol) +
      '_=>' +
      '\n'.repeat(line - enclosingLine) +
      ' '.repeat(col) +
      '_()})';
  }

  if (enclosingLine < 1) {
    // If the function starts at the first line, we append the comment after.
    code = code + '\n' + comment;
  } else {
    // Otherwise we prepend the comment on the first line.
    code = comment + code;
  }

  if (filename.startsWith('/')) {
    // If the filename starts with `/` we assume that it is a file system file
    // rather than relative to the current host. Since on the server fully qualified
    // stack traces use the file path.
    // TODO: What does this look like on Windows?
    filename = 'file://' + filename;
  }

  if (sourceMap) {
    // We use the prefix about://React/ to separate these from other files listed in
    // the Chrome DevTools. We need a "host name" and not just a protocol because
    // otherwise the group name becomes the root folder. Ideally we don't want to
    // show these at all but there's two reasons to assign a fake URL.
    // 1) A printed stack trace string needs a unique URL to be able to source map it.
    // 2) If source maps are disabled or fails, you should at least be able to tell
    //    which file it was.
    code +=
      '\n//# sourceURL=about://React/' +
      encodeURIComponent(environmentName) +
      '/' +
      encodeURI(filename) +
      '?' +
      fakeFunctionIdx++;
    code += '\n//# sourceMappingURL=' + sourceMap;
  } else if (filename) {
    code += '\n//# sourceURL=' + encodeURI(filename);
  } else {
    code += '\n//# sourceURL=<anonymous>';
  }

  let fn: FakeFunction<T>;
  try {
    // eslint-disable-next-line no-eval
    fn = (0, eval)(code)[name];
  } catch (x) {
    // If eval fails, such as if in an environment that doesn't support it,
    // we fallback to creating a function here. It'll still have the right
    // name but it'll lose line/column number and file name.
    fn = function (_) {
      return _();
    };
    // Using the usual {[name]: _() => _()}.bind() trick to avoid minifiers
    // doesn't work here since this will produce `Object.*` names.
    Object.defineProperty(
      fn,
      // $FlowFixMe[cannot-write] -- `name` is configurable though.
      'name',
      {value: name},
    );
  }
  return fn;
}

function buildFakeCallStack<T>(
  response: Response,
  stack: ReactStackTrace,
  environmentName: string,
  useEnclosingLine: boolean,
  innerCall: () => T,
): () => T {
  let callStack = innerCall;
  for (let i = 0; i < stack.length; i++) {
    const frame = stack[i];
    const frameKey =
      frame.join('-') +
      '-' +
      environmentName +
      (useEnclosingLine ? '-e' : '-n');
    let fn = fakeFunctionCache.get(frameKey);
    if (fn === undefined) {
      const [name, filename, line, col, enclosingLine, enclosingCol] = frame;
      const findSourceMapURL = response._debugFindSourceMapURL;
      const sourceMap = findSourceMapURL
        ? findSourceMapURL(filename, environmentName)
        : null;
      fn = createFakeFunction(
        name,
        filename,
        sourceMap,
        line,
        col,
        useEnclosingLine ? line : enclosingLine,
        useEnclosingLine ? col : enclosingCol,
        environmentName,
      );
      // TODO: This cache should technically live on the response since the _debugFindSourceMapURL
      // function is an input and can vary by response.
      fakeFunctionCache.set(frameKey, fn);
    }
    callStack = fn.bind(null, callStack);
  }
  return callStack;
}

function getRootTask(
  response: Response,
  childEnvironmentName: string,
): null | ConsoleTask {
  const rootTask = response._debugRootTask;
  if (!rootTask) {
    return null;
  }
  if (response._rootEnvironmentName !== childEnvironmentName) {
    // If the root most owner component is itself in a different environment than the requested
    // environment then we create an extra task to indicate that we're transitioning into it.
    // Like if one environment just requests another environment.
    const createTaskFn = (console as any).createTask.bind(
      console,
      '"use ' + childEnvironmentName.toLowerCase() + '"',
    );
    return rootTask.run(createTaskFn);
  }
  return rootTask;
}

function initializeFakeTask(
  response: Response,
  debugInfo: ReactComponentInfo | ReactAsyncInfo | ReactIOInfo,
): null | ConsoleTask {
  if (!supportsCreateTask) {
    return null;
  }
  if (debugInfo.stack == null) {
    // If this is an error, we should've really already initialized the task.
    // If it's null, we can't initialize a task.
    return null;
  }
  const cachedEntry = debugInfo.debugTask;
  if (cachedEntry !== undefined) {
    return cachedEntry;
  }

  // Workaround for a bug where Chrome Performance tracking uses the enclosing line/column
  // instead of the callsite. For ReactAsyncInfo/ReactIOInfo, the only thing we're going
  // to use the fake task for is the Performance tracking so we encode the enclosing line/
  // column at the callsite to get a better line number. We could do this for Components too
  // but we're going to use those for other things too like console logs and it's not worth
  // duplicating. If this bug is every fixed in Chrome, this should be set to false.
  const useEnclosingLine = debugInfo.key === undefined;

  const stack = debugInfo.stack;
  const env: string =
    debugInfo.env == null ? response._rootEnvironmentName : debugInfo.env;
  const ownerEnv: string =
    debugInfo.owner == null || debugInfo.owner.env == null
      ? response._rootEnvironmentName
      : debugInfo.owner.env;
  const ownerTask =
    debugInfo.owner == null
      ? null
      : initializeFakeTask(response, debugInfo.owner);
  const taskName =
    // This is the boundary between two environments so we'll annotate the task name.
    // We assume that the stack frame of the entry into the new environment was done
    // from the old environment. So we use the owner's environment as the current.
    env !== ownerEnv
      ? '"use ' + env.toLowerCase() + '"'
      : // Some unfortunate pattern matching to refine the type.
        debugInfo.key !== undefined
        ? getServerComponentTaskName(debugInfo as any as ReactComponentInfo)
        : debugInfo.name !== undefined
          ? getIOInfoTaskName(debugInfo as any as ReactIOInfo)
          : getAsyncInfoTaskName(debugInfo as any as ReactAsyncInfo);
  // $FlowFixMe[cannot-write]: We consider this part of initialization.
  return (debugInfo.debugTask = buildFakeTask(
    response,
    ownerTask,
    stack,
    taskName,
    ownerEnv,
    useEnclosingLine,
  ));
}

function buildFakeTask(
  response: Response,
  ownerTask: null | ConsoleTask,
  stack: ReactStackTrace,
  taskName: string,
  env: string,
  useEnclosingLine: boolean,
): ConsoleTask {
  const createTaskFn = (console as any).createTask.bind(console, taskName);
  const callStack = buildFakeCallStack(
    response,
    stack,
    env,
    useEnclosingLine,
    createTaskFn,
  );
  if (ownerTask === null) {
    const rootTask = getRootTask(response, env);
    if (rootTask != null) {
      return rootTask.run(callStack);
    } else {
      return callStack();
    }
  } else {
    return ownerTask.run(callStack);
  }
}

const createFakeJSXCallStack = {
  react_stack_bottom_frame: function (
    response: Response,
    stack: ReactStackTrace,
    environmentName: string,
  ): Error {
    const callStackForError = buildFakeCallStack(
      response,
      stack,
      environmentName,
      false,
      fakeJSXCallSite,
    );
    return callStackForError();
  },
};

const createFakeJSXCallStackInDEV: (
  response: Response,
  stack: ReactStackTrace,
  environmentName: string,
) => Error = __DEV__
  ? // We use this technique to trick minifiers to preserve the function name.
    (createFakeJSXCallStack.react_stack_bottom_frame.bind(
      createFakeJSXCallStack,
    ) as any)
  : (null as any);

// v8 (Chromium, Node.js) defaults to 10
// SpiderMonkey (Firefox) does not support Error.stackTraceLimit
// JSC (Safari) defaults to 100
// The lower the limit, the more likely we'll not reach react_stack_bottom_frame
// The higher the limit, the slower Error() is when not inspecting with a debugger.
// When inspecting with a debugger, Error.stackTraceLimit has no impact on Error() performance (in v8).
const ownerStackTraceLimit = 10;

/** @noinline */
function fakeJSXCallSite() {
  // This extra call frame represents the JSX creation function. We always pop this frame
  // off before presenting so it needs to be part of the stack.
  let error;
  const previousStackTraceLimit = Error.stackTraceLimit;
  Error.stackTraceLimit = ownerStackTraceLimit;
  error = Error('react-stack-top-frame'); // eslint-disable-line prefer-const
  Error.stackTraceLimit = previousStackTraceLimit;
  return error;
}

function initializeFakeStack(
  response: Response,
  debugInfo: ReactComponentInfo | ReactAsyncInfo | ReactIOInfo,
): void {
  const cachedEntry = debugInfo.debugStack;
  if (cachedEntry !== undefined) {
    return;
  }
  if (debugInfo.stack != null) {
    const stack = debugInfo.stack;
    const env = debugInfo.env == null ? '' : debugInfo.env;
    // $FlowFixMe[cannot-write]
    debugInfo.debugStack = createFakeJSXCallStackInDEV(response, stack, env);
  }
  const owner = debugInfo.owner;
  if (owner != null) {
    // Initialize any owners not yet initialized.
    initializeFakeStack(response, owner);
    if (owner.debugLocation === undefined && debugInfo.debugStack != null) {
      // If we are the child of this owner, then the owner should be the bottom frame
      // our stack. We can use it as the implied location of the owner.
      owner.debugLocation = debugInfo.debugStack;
    }
  }
}

function initializeDebugInfo(
  response: Response,
  debugInfo: ReactDebugInfoEntry,
): ReactDebugInfoEntry {
  if (!__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'initializeDebugInfo should never be called in production mode. This is a bug in React.',
    );
  }
  if (debugInfo.stack !== undefined) {
    const componentInfoOrAsyncInfo: ReactComponentInfo | ReactAsyncInfo =
      // $FlowFixMe[incompatible-type]
      debugInfo;
    // We eagerly initialize the fake task because this resolving happens outside any
    // render phase so we're not inside a user space stack at this point. If we waited
    // to initialize it when we need it, we might be inside user code.
    initializeFakeTask(response, componentInfoOrAsyncInfo);
  }
  if (debugInfo.owner == null && response._debugRootOwner != null) {
    const componentInfoOrAsyncInfo: ReactComponentInfo | ReactAsyncInfo =
      // $FlowFixMe[incompatible-type]: By narrowing `owner` to `null`, we narrowed `debugInfo` to `ReactComponentInfo`
      debugInfo;
    // $FlowFixMe[cannot-write]
    componentInfoOrAsyncInfo.owner = response._debugRootOwner;
    // We clear the parsed stack frames to indicate that it needs to be re-parsed from debugStack.
    // $FlowFixMe[cannot-write]
    componentInfoOrAsyncInfo.stack = null;
    // We override the stack if we override the owner since the stack where the root JSX
    // was created on the server isn't very useful but where the request was made is.
    // $FlowFixMe[cannot-write]
    componentInfoOrAsyncInfo.debugStack = response._debugRootStack;
    // $FlowFixMe[cannot-write]
    componentInfoOrAsyncInfo.debugTask = response._debugRootTask;
  } else if (debugInfo.stack !== undefined) {
    const componentInfoOrAsyncInfo: ReactComponentInfo | ReactAsyncInfo =
      // $FlowFixMe[incompatible-type]
      debugInfo;
    initializeFakeStack(response, componentInfoOrAsyncInfo);
  }
  if (enableProfilerTimer && enableComponentPerformanceTrack) {
    if (typeof debugInfo.time === 'number') {
      // Adjust the time to the current environment's time space.
      // Since this might be a deduped object, we clone it to avoid
      // applying the adjustment twice.
      debugInfo = {
        time: debugInfo.time + response._timeOrigin,
      };
    }
  }
  return debugInfo;
}

function resolveDebugModel(
  response: Response,
  id: number,
  json: UninitializedModel,
): void {
  const parentChunk = getChunk(response, id);
  if (
    parentChunk.status === INITIALIZED ||
    parentChunk.status === ERRORED ||
    parentChunk.status === HALTED ||
    parentChunk.status === BLOCKED
  ) {
    // We shouldn't really get debug info late. It's too late to add it after we resolved.
    return;
  }
  if (
    // Modules don't carry debug rows.
    parentChunk.status === RESOLVED_MODULE ||
    // Ledger totals are outside the model chunk map, so debug rows can't target them.
    parentChunk.status === RESOLVED_LEDGER
  ) {
    return;
  }
  const previousChunk = parentChunk._debugChunk;
  const debugChunk: ResolvedModelChunk<ReactDebugInfoEntry> =
    createResolvedModelChunk(response, json);
  debugChunk._debugChunk = previousChunk; // Linked list of the debug chunks
  parentChunk._debugChunk = debugChunk;
  initializeDebugChunk(response, parentChunk);
  if (
    __DEV__ &&
    (debugChunk as any as SomeChunk<any>).status === BLOCKED &&
    (response._debugChannel === undefined ||
      !response._debugChannel.hasReadable)
  ) {
    if (json[0] === '"' && json[1] === '$') {
      const path = json.slice(2, json.length - 1).split(':');
      const outlinedId = parseInt(path[0], 16);
      const chunk = getChunk(response, outlinedId);
      if (chunk.status === PENDING) {
        // We expect the debug chunk to have been emitted earlier in the stream. It might be
        // blocked on other things but chunk should no longer be pending.
        // If it's still pending that suggests that it was referencing an object in the debug
        // channel, but no debug channel was wired up so it's missing. In this case we can just
        // drop the debug info instead of halting the whole stream.
        parentChunk._debugChunk = previousChunk;
      }
    }
  }
}

let currentOwnerInDEV: null | ReactComponentInfo = null;
function getCurrentStackInDEV(): string {
  if (__DEV__) {
    const owner: null | ReactComponentInfo = currentOwnerInDEV;
    if (owner === null) {
      return '';
    }
    return getOwnerStackByComponentInfoInDev(owner);
  }
  return '';
}

const replayConsoleWithCallStack = {
  react_stack_bottom_frame: function (
    response: Response,
    payload: ConsoleEntry,
  ): void {
    const methodName = payload[0];
    const stackTrace = payload[1];
    const owner = payload[2];
    const env = payload[3];
    const args = payload.slice(4);

    // There really shouldn't be anything else on the stack atm.
    const prevStack = ReactSharedInternals.getCurrentStack;
    ReactSharedInternals.getCurrentStack = getCurrentStackInDEV;
    currentOwnerInDEV =
      owner === null ? (response._debugRootOwner as any) : owner;

    try {
      const callStack = buildFakeCallStack(
        response,
        stackTrace,
        env,
        false,
        bindToConsole(methodName, args, env),
      );
      if (owner != null) {
        const task = initializeFakeTask(response, owner);
        initializeFakeStack(response, owner);
        if (task !== null) {
          task.run(callStack);
          return;
        }
      }
      const rootTask = getRootTask(response, env);
      if (rootTask != null) {
        rootTask.run(callStack);
        return;
      }
      callStack();
    } finally {
      currentOwnerInDEV = null;
      ReactSharedInternals.getCurrentStack = prevStack;
    }
  },
};

const replayConsoleWithCallStackInDEV: (
  response: Response,
  payload: ConsoleEntry,
) => void = __DEV__
  ? // We use this technique to trick minifiers to preserve the function name.
    (replayConsoleWithCallStack.react_stack_bottom_frame.bind(
      replayConsoleWithCallStack,
    ) as any)
  : (null as any);

type ConsoleEntry = [
  string,
  ReactStackTrace,
  null | ReactComponentInfo,
  string,
  mixed,
];

function resolveConsoleEntry(
  response: Response,
  json: UninitializedModel,
): void {
  if (!__DEV__) {
    // These errors should never make it into a build so we don't need to encode them in codes.json
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'resolveConsoleEntry should never be called in production mode. This is a bug in React.',
    );
  }

  if (!response._replayConsole) {
    return;
  }

  const blockedChunk = response._blockedConsole;
  if (blockedChunk == null) {
    // If we're not blocked on any other chunks, we can try to eagerly initialize
    // this as a fast-path to avoid awaiting them.
    const chunk: ResolvedModelChunk<ConsoleEntry> = createResolvedModelChunk(
      response,
      json,
    );
    initializeModelChunk(chunk);
    const initializedChunk: SomeChunk<ConsoleEntry> = chunk;
    if (initializedChunk.status === INITIALIZED) {
      replayConsoleWithCallStackInDEV(response, initializedChunk.value);
    } else {
      chunk.then(
        v => replayConsoleWithCallStackInDEV(response, v),
        e => {
          // Ignore console errors for now. Unnecessary noise.
        },
      );
      response._blockedConsole = chunk;
    }
  } else {
    // We're still waiting on a previous chunk so we can't enqueue quite yet.
    const chunk: SomeChunk<ConsoleEntry> = createPendingChunk(response);
    chunk.then(
      v => replayConsoleWithCallStackInDEV(response, v),
      e => {
        // Ignore console errors for now. Unnecessary noise.
      },
    );
    response._blockedConsole = chunk;
    const unblock = () => {
      if (response._blockedConsole === chunk) {
        // We were still the last chunk so we can now clear the queue and return
        // to synchronous emitting.
        response._blockedConsole = null;
      }
      resolveModelChunk(response, chunk, json);
    };
    blockedChunk.then(unblock, unblock);
  }
}

function initializeIOInfo(response: Response, ioInfo: ReactIOInfo): void {
  if (ioInfo.stack !== undefined) {
    initializeFakeTask(response, ioInfo);
    initializeFakeStack(response, ioInfo);
  }
  // Adjust the time to the current environment's time space.
  // $FlowFixMe[cannot-write]
  ioInfo.start += response._timeOrigin;
  // $FlowFixMe[cannot-write]
  ioInfo.end += response._timeOrigin;

  if (enableComponentPerformanceTrack && response._replayConsole) {
    const env = response._rootEnvironmentName;
    const promise = ioInfo.value;
    if (promise) {
      const thenable: Thenable<mixed> = promise as any;
      switch (thenable.status) {
        case INITIALIZED:
          logIOInfo(ioInfo, env, thenable.value);
          break;
        case ERRORED:
          logIOInfoErrored(ioInfo, env, thenable.reason);
          break;
        default:
          // If we haven't resolved the Promise yet, wait to log until have so we can include
          // its data in the log.
          promise.then(
            logIOInfo.bind(null, ioInfo, env),
            logIOInfoErrored.bind(null, ioInfo, env),
          );
          break;
      }
    } else {
      logIOInfo(ioInfo, env, undefined);
    }
  }
}

function resolveIOInfo(
  response: Response,
  id: number,
  model: UninitializedModel,
): void {
  const chunks = response._chunks;
  let chunk = chunks.get(id);
  const prevIsInitializingDebugInfo = isInitializingDebugInfo;
  isInitializingDebugInfo = true;
  try {
    if (!chunk) {
      chunk = createResolvedModelChunk(response, model);
      chunks.set(id, chunk);
      initializeModelChunk(chunk);
    } else {
      resolveModelChunk(response, chunk, model);
      if (chunk.status === RESOLVED_MODEL) {
        initializeModelChunk(chunk);
      }
    }
  } finally {
    isInitializingDebugInfo = prevIsInitializingDebugInfo;
  }
  if (chunk.status === INITIALIZED) {
    initializeIOInfo(response, chunk.value);
  } else {
    chunk.then(
      v => {
        initializeIOInfo(response, v);
      },
      e => {
        // Ignore debug info errors for now. Unnecessary noise.
      },
    );
  }
}

function mergeBuffer(
  buffer: Array<Uint8Array>,
  lastChunk: Uint8Array,
): Uint8Array {
  const l = buffer.length;
  // Count the bytes we'll need
  let byteLength = lastChunk.length;
  for (let i = 0; i < l; i++) {
    byteLength += buffer[i].byteLength;
  }
  // Allocate enough contiguous space
  const result = new Uint8Array(byteLength);
  let offset = 0;
  // Copy all the buffers into it.
  for (let i = 0; i < l; i++) {
    const chunk = buffer[i];
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  result.set(lastChunk, offset);
  return result;
}

function resolveTypedArray(
  response: Response,
  id: number,
  buffer: Array<Uint8Array>,
  lastChunk: Uint8Array,
  constructor: any,
  bytesPerElement: number,
  streamState: StreamState,
): void {
  // If the view fits into one original buffer, we just reuse that buffer instead of
  // copying it out to a separate copy. This means that it's not always possible to
  // transfer these values to other threads without copying first since they may
  // share array buffer. For this to work, it must also have bytes aligned to a
  // multiple of a size of the type.
  const chunk =
    buffer.length === 0 && lastChunk.byteOffset % bytesPerElement === 0
      ? lastChunk
      : mergeBuffer(buffer, lastChunk);
  // TODO: The transfer protocol of RSC is little-endian. If the client isn't little-endian
  // we should convert it instead. In practice big endian isn't really Web compatible so it's
  // somewhat safe to assume that browsers aren't going to run it, but maybe there's some SSR
  // server that's affected.
  const view: $ArrayBufferView = new constructor(
    chunk.buffer,
    chunk.byteOffset,
    chunk.byteLength / bytesPerElement,
  );
  resolveBuffer(response, id, view, streamState);
}

function logComponentInfo(
  response: Response,
  root: SomeChunk<any>,
  componentInfo: ReactComponentInfo,
  trackIdx: number,
  startTime: number,
  componentEndTime: number,
  childrenEndTime: number,
  isLastComponent: boolean,
): void {
  // $FlowFixMe[incompatible-type]: Refined.
  if (
    isLastComponent &&
    root.status === ERRORED &&
    root.reason !== response._closedReason
  ) {
    // If this is the last component to render before this chunk rejected, then conceptually
    // this component errored. If this was a cancellation then it wasn't this component that
    // errored.
    logComponentErrored(
      componentInfo,
      trackIdx,
      startTime,
      componentEndTime,
      childrenEndTime,
      response._rootEnvironmentName,
      root.reason,
      response._debugRequestId,
    );
  } else {
    logComponentRender(
      componentInfo,
      trackIdx,
      startTime,
      componentEndTime,
      childrenEndTime,
      response._rootEnvironmentName,
      response._debugRequestId,
    );
  }
}

function flushComponentPerformance(
  response: Response,
  root: SomeChunk<any>,
  trackIdx: number, // Next available track
  trackTime: number, // The time after which it is available,
  parentEndTime: number,
): ProfilingResult {
  if (!enableProfilerTimer || !enableComponentPerformanceTrack) {
    // eslint-disable-next-line react-internal/prod-error-codes
    throw new Error(
      'flushComponentPerformance should never be called in production mode. This is a bug in React.',
    );
  }
  // Write performance.measure() entries for Server Components in tree order.
  // This must be done at the end to collect the end time from the whole tree.
  if (!isArray(root._children)) {
    // We have already written this chunk. If this was a cycle, then this will
    // be -Infinity and it won't contribute to the parent end time.
    // If this was already emitted by another sibling then we reused the same
    // chunk in two places. We should extend the current end time as if it was
    // rendered as part of this tree.
    const previousResult: ProfilingResult = root._children;
    const previousEndTime = previousResult.endTime;
    if (
      parentEndTime > -Infinity &&
      parentEndTime < previousEndTime &&
      previousResult.component !== null
    ) {
      // Log a placeholder for the deduped value under this child starting
      // from the end of the self time of the parent and spanning until the
      // the deduped end.
      logDedupedComponentRender(
        previousResult.component,
        trackIdx,
        parentEndTime,
        previousEndTime,
        response._rootEnvironmentName,
      );
    }
    // Since we didn't bump the track this time, we just return the same track.
    previousResult.track = trackIdx;
    return previousResult;
  }
  const children = root._children;

  // First find the start time of the first component to know if it was running
  // in parallel with the previous.
  let debugInfo = null;
  if (__DEV__) {
    debugInfo = root._debugInfo;
    if (debugInfo.length === 0 && root.status === 'fulfilled') {
      const resolvedValue = resolveLazy(root.value);
      if (
        typeof resolvedValue === 'object' &&
        resolvedValue !== null &&
        (isArray(resolvedValue) ||
          typeof resolvedValue[ASYNC_ITERATOR] === 'function' ||
          resolvedValue.$$typeof === REACT_ELEMENT_TYPE ||
          resolvedValue.$$typeof === REACT_LAZY_TYPE) &&
        isArray(resolvedValue._debugInfo)
      ) {
        // It's possible that the value has been given the debug info.
        // In that case we need to look for it on the resolved value.
        debugInfo = resolvedValue._debugInfo;
      }
    }
  }
  if (debugInfo) {
    let startTime = 0;
    for (let i = 0; i < debugInfo.length; i++) {
      const info = debugInfo[i];
      if (typeof info.time === 'number') {
        startTime = info.time;
      }
      if (typeof info.name === 'string') {
        if (startTime < trackTime) {
          // The start time of this component is before the end time of the previous
          // component on this track so we need to bump the next one to a parallel track.
          trackIdx++;
        }
        trackTime = startTime;
        break;
      }
    }
    for (let i = debugInfo.length - 1; i >= 0; i--) {
      const info = debugInfo[i];
      if (typeof info.time === 'number') {
        if (info.time > parentEndTime) {
          parentEndTime = info.time;
          break; // We assume the highest number is at the end.
        }
      }
    }
  }

  const result: ProfilingResult = {
    track: trackIdx,
    endTime: -Infinity,
    component: null,
  };
  root._children = result;
  let childrenEndTime = -Infinity;
  let childTrackIdx = trackIdx;
  let childTrackTime = trackTime;
  for (let i = 0; i < children.length; i++) {
    const childResult = flushComponentPerformance(
      response,
      children[i],
      childTrackIdx,
      childTrackTime,
      parentEndTime,
    );
    if (childResult.component !== null) {
      result.component = childResult.component;
    }
    childTrackIdx = childResult.track;
    const childEndTime = childResult.endTime;
    if (childEndTime > childTrackTime) {
      childTrackTime = childEndTime;
    }
    if (childEndTime > childrenEndTime) {
      childrenEndTime = childEndTime;
    }
  }

  if (debugInfo) {
    // Write debug info in reverse order (just like stack traces).
    let componentEndTime = 0;
    let isLastComponent = true;
    let endTime = -1;
    let endTimeIdx = -1;
    for (let i = debugInfo.length - 1; i >= 0; i--) {
      const info = debugInfo[i];
      if (typeof info.time !== 'number') {
        continue;
      }
      if (componentEndTime === 0) {
        // Last timestamp is the end of the last component.
        componentEndTime = info.time;
      }
      const time = info.time;
      if (endTimeIdx > -1) {
        // Now that we know the start and end time, we can emit the entries between.
        for (let j = endTimeIdx - 1; j > i; j--) {
          const candidateInfo = debugInfo[j];
          if (typeof candidateInfo.name === 'string') {
            if (componentEndTime > childrenEndTime) {
              childrenEndTime = componentEndTime;
            }
            // $FlowFixMe[incompatible-type]: Refined.
            const componentInfo: ReactComponentInfo = candidateInfo;
            logComponentInfo(
              response,
              root,
              componentInfo,
              trackIdx,
              time,
              componentEndTime,
              childrenEndTime,
              isLastComponent,
            );
            componentEndTime = time; // The end time of previous component is the start time of the next.
            // Track the root most component of the result for deduping logging.
            result.component = componentInfo;
            isLastComponent = false;
          } else if (
            candidateInfo.awaited &&
            // Skip awaits on client resources since they didn't block the server component.
            candidateInfo.awaited.env != null
          ) {
            if (endTime > childrenEndTime) {
              childrenEndTime = endTime;
            }
            // $FlowFixMe[incompatible-type]: Refined.
            const asyncInfo: ReactAsyncInfo = candidateInfo;
            const env = response._rootEnvironmentName;
            const promise = asyncInfo.awaited.value;
            if (promise) {
              const thenable: Thenable<mixed> = promise as any;
              switch (thenable.status) {
                case INITIALIZED:
                  logComponentAwait(
                    asyncInfo,
                    trackIdx,
                    time,
                    endTime,
                    env,
                    thenable.value,
                    response._debugRequestId,
                  );
                  break;
                case ERRORED:
                  logComponentAwaitErrored(
                    asyncInfo,
                    trackIdx,
                    time,
                    endTime,
                    env,
                    thenable.reason,
                    response._debugRequestId,
                  );
                  break;
                default:
                  // We assume that we should have received the data by now since this is logged at the
                  // end of the response stream. This is more sensitive to ordering so we don't wait
                  // to log it.
                  logComponentAwait(
                    asyncInfo,
                    trackIdx,
                    time,
                    endTime,
                    env,
                    undefined,
                    response._debugRequestId,
                  );
                  break;
              }
            } else {
              logComponentAwait(
                asyncInfo,
                trackIdx,
                time,
                endTime,
                env,
                undefined,
                response._debugRequestId,
              );
            }
          }
        }
      } else {
        // Anything between the end and now was aborted if it has no end time.
        // Either because the client stream was aborted reading it or the server stream aborted.
        endTime = time; // If we don't find anything else the endTime is the start time.
        for (let j = debugInfo.length - 1; j > i; j--) {
          const candidateInfo = debugInfo[j];
          if (typeof candidateInfo.name === 'string') {
            if (componentEndTime > childrenEndTime) {
              childrenEndTime = componentEndTime;
            }
            // $FlowFixMe[incompatible-type]: Refined.
            const componentInfo: ReactComponentInfo = candidateInfo;
            const env = response._rootEnvironmentName;
            logComponentAborted(
              componentInfo,
              trackIdx,
              time,
              componentEndTime,
              childrenEndTime,
              env,
              response._debugRequestId,
            );
            componentEndTime = time; // The end time of previous component is the start time of the next.
            // Track the root most component of the result for deduping logging.
            result.component = componentInfo;
            isLastComponent = false;
          } else if (
            candidateInfo.awaited &&
            // Skip awaits on client resources since they didn't block the server component.
            candidateInfo.awaited.env != null
          ) {
            // If we don't have an end time for an await, that means we aborted.
            const asyncInfo: ReactAsyncInfo = candidateInfo;
            const env = response._rootEnvironmentName;
            if (asyncInfo.awaited.end > endTime) {
              endTime = asyncInfo.awaited.end; // Take the end time of the I/O as the await end.
            }
            if (endTime > childrenEndTime) {
              childrenEndTime = endTime;
            }
            logComponentAwaitAborted(
              asyncInfo,
              trackIdx,
              time,
              endTime,
              env,
              response._debugRequestId,
            );
          }
        }
      }
      endTime = time; // The end time of the next entry is this time.
      endTimeIdx = i;
    }
  }
  result.endTime = childrenEndTime;
  return result;
}

function flushInitialRenderPerformance(response: Response): void {
  if (
    enableProfilerTimer &&
    enableComponentPerformanceTrack &&
    response._replayConsole
  ) {
    const rootChunk = getChunk(response, 0);
    if (isArray(rootChunk._children)) {
      markAllTracksInOrder();
      flushComponentPerformance(response, rootChunk, 0, -Infinity, -Infinity);
    }
  }
}

function processFullBinaryRow(
  response: Response,
  streamState: StreamState,
  id: number,
  tag: number,
  buffer: Array<Uint8Array>,
  chunk: Uint8Array,
): void {
  switch (tag) {
    case 65 /* "A" */:
      // We must always clone to extract it into a separate buffer instead of just a view.
      resolveBuffer(
        response,
        id,
        mergeBuffer(buffer, chunk).buffer,
        streamState,
      );
      return;
    case 79 /* "O" */:
      resolveTypedArray(response, id, buffer, chunk, Int8Array, 1, streamState);
      return;
    case 111 /* "o" */:
      resolveBuffer(
        response,
        id,
        buffer.length === 0 ? chunk : mergeBuffer(buffer, chunk),
        streamState,
      );
      return;
    case 85 /* "U" */:
      resolveTypedArray(
        response,
        id,
        buffer,
        chunk,
        Uint8ClampedArray,
        1,
        streamState,
      );
      return;
    case 83 /* "S" */:
      resolveTypedArray(
        response,
        id,
        buffer,
        chunk,
        Int16Array,
        2,
        streamState,
      );
      return;
    case 115 /* "s" */:
      resolveTypedArray(
        response,
        id,
        buffer,
        chunk,
        Uint16Array,
        2,
        streamState,
      );
      return;
    case 76 /* "L" */:
      resolveTypedArray(
        response,
        id,
        buffer,
        chunk,
        Int32Array,
        4,
        streamState,
      );
      return;
    case 108 /* "l" */:
      resolveTypedArray(
        response,
        id,
        buffer,
        chunk,
        Uint32Array,
        4,
        streamState,
      );
      return;
    case 71 /* "G" */:
      resolveTypedArray(
        response,
        id,
        buffer,
        chunk,
        Float32Array,
        4,
        streamState,
      );
      return;
    case 103 /* "g" */:
      resolveTypedArray(
        response,
        id,
        buffer,
        chunk,
        Float64Array,
        8,
        streamState,
      );
      return;
    case 77 /* "M" */:
      resolveTypedArray(
        response,
        id,
        buffer,
        chunk,
        BigInt64Array,
        8,
        streamState,
      );
      return;
    case 109 /* "m" */:
      resolveTypedArray(
        response,
        id,
        buffer,
        chunk,
        BigUint64Array,
        8,
        streamState,
      );
      return;
    case 86 /* "V" */:
      resolveTypedArray(response, id, buffer, chunk, DataView, 1, streamState);
      return;
  }

  const stringDecoder = response._stringDecoder;
  let row = '';
  for (let i = 0; i < buffer.length; i++) {
    row += readPartialStringChunk(stringDecoder, buffer[i]);
  }
  row += readFinalStringChunk(stringDecoder, chunk);
  processFullStringRow(response, streamState, id, tag, row);
}

function processFullStringRow(
  response: Response,
  streamState: StreamState,
  id: number,
  tag: number,
  row: string,
): void {
  switch (tag) {
    case 73 /* "I" */: {
      resolveModule(response, id, row, streamState);
      return;
    }
    case 72 /* "H" */: {
      const code: HintCode = row[0] as any;
      resolveHint(response, code, row.slice(1));
      return;
    }
    case 69 /* "E" */: {
      resolveErrorModel(response, id, row, streamState);
      return;
    }
    case 84 /* "T" */: {
      resolveText(response, id, row, streamState);
      return;
    }
    case 78 /* "N" */: {
      if (enableProfilerTimer) {
        // Track the time origin for future debug info. We track it relative
        // to the current environment's time space.
        const timeOrigin: number = +row;
        response._timeOrigin =
          timeOrigin -
          // $FlowFixMe[prop-missing]
          performance.timeOrigin;
        return;
      }
      // Fallthrough to share the error with Debug and Console entries.
    }
    case 68 /* "D" */: {
      if (__DEV__) {
        resolveDebugModel(response, id, row);
        return;
      }
      // Fallthrough to share the error with Console entries.
    }
    case 74 /* "J" */: {
      if (enableProfilerTimer) {
        resolveIOInfo(response, id, row);
        return;
      }
      // Fallthrough to share the error with Console entries.
    }
    case 87 /* "W" */: {
      if (__DEV__) {
        resolveConsoleEntry(response, row);
        return;
      }
      throw new Error(
        'Failed to read a RSC payload created by a development version of React ' +
          'on the server while using a production version on the client. Always use ' +
          'matching versions on the server and the client.',
      );
    }
    case 82 /* "R" */: {
      startReadableStream(response, id, undefined, streamState);
      return;
    }
    // Fallthrough
    case 114 /* "r" */: {
      startReadableStream(response, id, 'bytes', streamState);
      return;
    }
    // Fallthrough
    case 88 /* "X" */: {
      startAsyncIterable(response, id, false, streamState);
      return;
    }
    // Fallthrough
    case 120 /* "x" */: {
      startAsyncIterable(response, id, true, streamState);
      return;
    }
    // Fallthrough
    case 67 /* "C" */: {
      stopStream(response, id, row);
      return;
    }
    case 75 /* "K" */: {
      if (enableFlightLedgers) {
        resolveLedgerType(response, id, row);
        return;
      }
      // Fallthrough to be treated as model data.
    }
    case 89 /* "Y" */: {
      if (enableFlightLedgers) {
        resolveLedgerTotal(response, id, row);
        return;
      }
      // Fallthrough to be treated as model data.
    }
    case 81 /* "Q" */: {
      if (enableFlightLedgers) {
        resolveUnitDeclaration(response, id, row);
        return;
      }
      // Fallthrough to be treated as model data.
    }
    case 90 /* "Z" */: {
      if (enableFlightLedgers) {
        resolveLedgerDelta(response, id, row);
        return;
      }
      // Fallthrough to be treated as model data.
    }
    case 70 /* "F" */: {
      if (enableFlightLedgers) {
        resolveUnitReferences(response, id, row);
        return;
      }
      // Fallthrough to be treated as model data.
    }
    // Fallthrough
    default: /* """ "{" "[" "t" "f" "n" "0" - "9" */ {
      if (__DEV__ && row === '') {
        resolveDebugHalt(response, id);
        return;
      }
      // We assume anything else is JSON.
      resolveModel(response, id, row, streamState);
      return;
    }
  }
}

// The entry points for a tee (see shared/ReactFlightTee) that a string row
// can't take. A tee gets whole rows from a Flight Server in the same process,
// in emit order. It reads each string row with processStringChunk, and the
// length-prefixed rows arrive here instead, without their framing.

export function processWireText(
  weakResponse: WeakResponse,
  streamState: StreamState,
  id: number,
  text: string,
): void {
  if (hasGCedResponse(weakResponse)) {
    return;
  }
  const response = unwrapWeakResponse(weakResponse);
  incrementChunkDebugInfo(streamState, text.length);
  resolveText(response, id, text, streamState);
}

export function processWireBinary(
  weakResponse: WeakResponse,
  streamState: StreamState,
  id: number,
  tag: number,
  bytes: Uint8Array,
): void {
  if (hasGCedResponse(weakResponse)) {
    return;
  }
  const response = unwrapWeakResponse(weakResponse);
  incrementChunkDebugInfo(streamState, bytes.byteLength);
  // The server's destination still has to write these bytes, so copy them, as
  // reading them from a stream would. The copy also owns its whole buffer.
  const copy = bytes.slice();
  if (tag === 98 /* "b" */) {
    resolveBuffer(response, id, copy, streamState);
  } else {
    processFullBinaryRow(response, streamState, id, tag, [], copy);
  }
}

// Hints and module preinits dispatch into the ambient renderer, which Fizz
// finds through AsyncLocalStorage. A tee's rows arrive in the server's
// render, so the tee routes them to its reader's context instead.
export function setReaderContext(
  weakResponse: WeakResponse,
  runInReaderContext: null | ((task: () => void) => void),
): void {
  const response = unwrapWeakResponse(weakResponse);
  response._readerContext = runInReaderContext;
}

export function processBinaryChunk(
  weakResponse: WeakResponse,
  streamState: StreamState,
  chunk: Uint8Array,
): void {
  if (hasGCedResponse(weakResponse)) {
    // Ignore more chunks if we've already GC:ed all listeners.
    return;
  }
  const response = unwrapWeakResponse(weakResponse);
  let i = 0;
  let rowState = streamState._rowState;
  let rowID = streamState._rowID;
  let rowTag = streamState._rowTag;
  let rowLength = streamState._rowLength;
  const buffer = streamState._buffer;
  const chunkLength = chunk.length;
  incrementChunkDebugInfo(streamState, chunkLength);
  while (i < chunkLength) {
    let lastIdx = -1;
    switch (rowState) {
      case ROW_ID: {
        const byte = chunk[i++];
        if (byte === 58 /* ":" */) {
          // Finished the rowID, next we'll parse the tag.
          rowState = ROW_TAG;
        } else {
          rowID = (rowID << 4) | (byte > 96 ? byte - 87 : byte - 48);
        }
        continue;
      }
      case ROW_TAG: {
        const resolvedRowTag = chunk[i];
        if (
          resolvedRowTag === 84 /* "T" */ ||
          resolvedRowTag === 65 /* "A" */ ||
          resolvedRowTag === 79 /* "O" */ ||
          resolvedRowTag === 111 /* "o" */ ||
          resolvedRowTag === 98 /* "b" */ ||
          resolvedRowTag === 85 /* "U" */ ||
          resolvedRowTag === 83 /* "S" */ ||
          resolvedRowTag === 115 /* "s" */ ||
          resolvedRowTag === 76 /* "L" */ ||
          resolvedRowTag === 108 /* "l" */ ||
          resolvedRowTag === 71 /* "G" */ ||
          resolvedRowTag === 103 /* "g" */ ||
          resolvedRowTag === 77 /* "M" */ ||
          resolvedRowTag === 109 /* "m" */ ||
          resolvedRowTag === 86 /* "V" */
        ) {
          rowTag = resolvedRowTag;
          rowState = ROW_LENGTH;
          i++;
        } else if (
          (resolvedRowTag > 64 && resolvedRowTag < 91) /* "A"-"Z" */ ||
          resolvedRowTag === 35 /* "#" */ ||
          resolvedRowTag === 114 /* "r" */ ||
          resolvedRowTag === 120 /* "x" */
        ) {
          rowTag = resolvedRowTag;
          rowState = ROW_CHUNK_BY_NEWLINE;
          i++;
        } else {
          rowTag = 0;
          rowState = ROW_CHUNK_BY_NEWLINE;
          // This was an unknown tag so it was probably part of the data.
        }
        continue;
      }
      case ROW_LENGTH: {
        const byte = chunk[i++];
        if (byte === 44 /* "," */) {
          // Finished the rowLength, next we'll buffer up to that length.
          rowState = ROW_CHUNK_BY_LENGTH;
        } else {
          rowLength = (rowLength << 4) | (byte > 96 ? byte - 87 : byte - 48);
        }
        continue;
      }
      case ROW_CHUNK_BY_NEWLINE: {
        // We're looking for a newline
        lastIdx = chunk.indexOf(10 /* "\n" */, i);
        break;
      }
      case ROW_CHUNK_BY_LENGTH: {
        // We're looking for the remaining byte length
        lastIdx = i + rowLength;
        if (lastIdx > chunk.length) {
          lastIdx = -1;
        }
        break;
      }
    }
    const offset = chunk.byteOffset + i;
    if (lastIdx > -1) {
      // We found the last chunk of the row
      const length = lastIdx - i;
      const lastChunk = new Uint8Array(chunk.buffer, offset, length);

      // Check if this is a Uint8Array for a byte stream. We enqueue it
      // immediately but need to determine if we can use zero-copy or must copy.
      if (rowTag === 98 /* "b" */) {
        resolveBuffer(
          response,
          rowID,
          // If we're at the end of the RSC chunk, no more parsing will access
          // this buffer and we don't need to copy the chunk to allow detaching
          // the buffer, otherwise we need to copy.
          lastIdx === chunkLength ? lastChunk : lastChunk.slice(),
          streamState,
        );
      } else {
        // Process all other row types.
        processFullBinaryRow(
          response,
          streamState,
          rowID,
          rowTag,
          buffer,
          lastChunk,
        );
      }

      // Reset state machine for a new row
      i = lastIdx;
      if (rowState === ROW_CHUNK_BY_NEWLINE) {
        // If we're trailing by a newline we need to skip it.
        i++;
      }
      rowState = ROW_ID;
      rowTag = 0;
      rowID = 0;
      rowLength = 0;
      buffer.length = 0;
    } else {
      // The rest of this row is in a future chunk.
      const length = chunk.byteLength - i;
      const remainingSlice = new Uint8Array(chunk.buffer, offset, length);

      // For byte streams, we can enqueue the partial row immediately without
      // copying since we're at the end of the RSC chunk and no more parsing
      // will access this buffer.
      if (rowTag === 98 /* "b" */) {
        // Update how many bytes we're still waiting for. We need to do this
        // before enqueueing, as enqueue will detach the buffer and byteLength
        // will become 0.
        rowLength -= remainingSlice.byteLength;
        resolveBuffer(response, rowID, remainingSlice, streamState);
      } else {
        // For other row types, stash the rest of the current chunk until we can
        // process the full row.
        buffer.push(remainingSlice);
        // Update how many bytes we're still waiting for. If we're looking for
        // a newline, this doesn't hurt since we'll just ignore it.
        rowLength -= remainingSlice.byteLength;
      }
      break;
    }
  }
  streamState._rowState = rowState;
  streamState._rowID = rowID;
  streamState._rowTag = rowTag;
  streamState._rowLength = rowLength;
}

export function processStringChunk(
  weakResponse: WeakResponse,
  streamState: StreamState,
  chunk: string,
): void {
  if (hasGCedResponse(weakResponse)) {
    // Ignore more chunks if we've already GC:ed all listeners.
    return;
  }
  const response = unwrapWeakResponse(weakResponse);
  // This is a fork of processBinaryChunk that takes a string as input.
  // This can't be just any binary chunk coverted to a string. It needs to be
  // in the same offsets given from the Flight Server. E.g. if it's shifted by
  // one byte then it won't line up to the UCS-2 encoding. It also needs to
  // be valid Unicode. Also binary chunks cannot use this even if they're
  // value Unicode. Large strings are encoded as binary and cannot be passed
  // here. Basically, only if Flight Server gave you this string as a chunk,
  // you can use it here.
  let i = 0;
  let rowState = streamState._rowState;
  let rowID = streamState._rowID;
  let rowTag = streamState._rowTag;
  let rowLength = streamState._rowLength;
  const buffer = streamState._buffer;
  const chunkLength = chunk.length;
  incrementChunkDebugInfo(streamState, chunkLength);
  while (i < chunkLength) {
    let lastIdx = -1;
    switch (rowState) {
      case ROW_ID: {
        const byte = chunk.charCodeAt(i++);
        if (byte === 58 /* ":" */) {
          // Finished the rowID, next we'll parse the tag.
          rowState = ROW_TAG;
        } else {
          rowID = (rowID << 4) | (byte > 96 ? byte - 87 : byte - 48);
        }
        continue;
      }
      case ROW_TAG: {
        const resolvedRowTag = chunk.charCodeAt(i);
        if (
          resolvedRowTag === 84 /* "T" */ ||
          resolvedRowTag === 65 /* "A" */ ||
          resolvedRowTag === 79 /* "O" */ ||
          resolvedRowTag === 111 /* "o" */ ||
          resolvedRowTag === 85 /* "U" */ ||
          resolvedRowTag === 83 /* "S" */ ||
          resolvedRowTag === 115 /* "s" */ ||
          resolvedRowTag === 76 /* "L" */ ||
          resolvedRowTag === 108 /* "l" */ ||
          resolvedRowTag === 71 /* "G" */ ||
          resolvedRowTag === 103 /* "g" */ ||
          resolvedRowTag === 77 /* "M" */ ||
          resolvedRowTag === 109 /* "m" */ ||
          resolvedRowTag === 86 /* "V" */
        ) {
          rowTag = resolvedRowTag;
          rowState = ROW_LENGTH;
          i++;
        } else if (
          (resolvedRowTag > 64 && resolvedRowTag < 91) /* "A"-"Z" */ ||
          resolvedRowTag === 114 /* "r" */ ||
          resolvedRowTag === 120 /* "x" */
        ) {
          rowTag = resolvedRowTag;
          rowState = ROW_CHUNK_BY_NEWLINE;
          i++;
        } else {
          rowTag = 0;
          rowState = ROW_CHUNK_BY_NEWLINE;
          // This was an unknown tag so it was probably part of the data.
        }
        continue;
      }
      case ROW_LENGTH: {
        const byte = chunk.charCodeAt(i++);
        if (byte === 44 /* "," */) {
          // Finished the rowLength, next we'll buffer up to that length.
          rowState = ROW_CHUNK_BY_LENGTH;
        } else {
          rowLength = (rowLength << 4) | (byte > 96 ? byte - 87 : byte - 48);
        }
        continue;
      }
      case ROW_CHUNK_BY_NEWLINE: {
        // We're looking for a newline
        lastIdx = chunk.indexOf('\n', i);
        break;
      }
      case ROW_CHUNK_BY_LENGTH: {
        if (rowTag !== 84) {
          throw new Error(
            'Binary RSC chunks cannot be encoded as strings. ' +
              'This is a bug in the wiring of the React streams.',
          );
        }
        // For a large string by length, we don't know how many unicode characters
        // we are looking for but we can assume that the raw string will be its own
        // chunk. We add extra validation that the length is at least within the
        // possible byte range it could possibly be to catch mistakes.
        if (rowLength < chunk.length || chunk.length > rowLength * 3) {
          throw new Error(
            'String chunks need to be passed in their original shape. ' +
              'Not split into smaller string chunks. ' +
              'This is a bug in the wiring of the React streams.',
          );
        }
        lastIdx = chunk.length;
        break;
      }
    }
    if (lastIdx > -1) {
      // We found the last chunk of the row
      if (buffer.length > 0) {
        // If we had a buffer already, it means that this chunk was split up into
        // binary chunks preceeding it.
        throw new Error(
          'String chunks need to be passed in their original shape. ' +
            'Not split into smaller string chunks. ' +
            'This is a bug in the wiring of the React streams.',
        );
      }
      const lastChunk = chunk.slice(i, lastIdx);
      processFullStringRow(response, streamState, rowID, rowTag, lastChunk);
      // Reset state machine for a new row
      i = lastIdx;
      if (rowState === ROW_CHUNK_BY_NEWLINE) {
        // If we're trailing by a newline we need to skip it.
        i++;
      }
      rowState = ROW_ID;
      rowTag = 0;
      rowID = 0;
      rowLength = 0;
      buffer.length = 0;
    } else if (chunk.length !== i) {
      // The rest of this row is in a future chunk. We only support passing the
      // string from chunks in their entirety. Not split up into smaller string chunks.
      // We could support this by buffering them but we shouldn't need to for
      // this use case.
      throw new Error(
        'String chunks need to be passed in their original shape. ' +
          'Not split into smaller string chunks. ' +
          'This is a bug in the wiring of the React streams.',
      );
    }
  }
  streamState._rowState = rowState;
  streamState._rowID = rowID;
  streamState._rowTag = rowTag;
  streamState._rowLength = rowLength;
}

function parseModel<T>(response: Response, json: UninitializedModel): T {
  const rawModel = JSON.parse(json);
  // Pass a wrapper object as parentObject to match the original JSON.parse
  // reviver behavior, where the root value's reviver receives {"": rootValue}
  // as `this`. This ensures parentObject is never null when accessed downstream.
  return reviveModel(response, rawModel, {'': rawModel}, '');
}

function reviveModel(
  response: Response,
  value: JSONValue,
  parentObject: Object,
  key: string,
): any {
  if (typeof value === 'string') {
    if (value[0] === '$') {
      return parseModelString(response, parentObject, key, value);
    }
    return value;
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      (value as any)[i] = reviveModel(response, value[i], value, '' + i);
    }
    // $FlowFixMe[invalid-compare]
    if (value[0] === REACT_ELEMENT_TYPE) {
      // React element tuple
      return parseModelTuple(response, value);
    }
    return value;
  }
  // Plain object
  for (const k in value) {
    if (hasOwnProperty.call(value, k)) {
      if (k === __PROTO__) {
        delete (value as any)[k];
      } else {
        const walked = reviveModel(response, (value as any)[k], value, k);
        if (walked !== undefined) {
          (value as any)[k] = walked;
        } else {
          delete (value as any)[k];
        }
      }
    }
  }
  return value;
}

// Ledger rows only arrive on the main stream, so its totals are final once it
// ends, even if a separate debug channel is still open. Entry points that read
// a debug channel call this when the main stream ends; close() calls it too.
export function resolveLedgerTotals(weakResponse: WeakResponse): void {
  if (hasGCedResponse(weakResponse)) {
    return;
  }
  resolveLedgerTotalsAtClose(unwrapWeakResponse(weakResponse));
}

export function close(weakResponse: WeakResponse): void {
  // In case there are any remaining unresolved chunks, they won't be resolved
  // now. So we either error or halt them depending on whether partial streams
  // are allowed.
  // TODO: Ideally we should be able to bail out early if we kept a ref count of
  // pending chunks.
  if (hasGCedResponse(weakResponse)) {
    return;
  }
  const response = unwrapWeakResponse(weakResponse);
  if (response._allowPartialStream) {
    // For partial streams, we halt pending chunks instead of erroring them.
    response._closed = true;
    // Resolve totals for the received prefix before halting unfinished chunks.
    resolveLedgerTotalsAtClose(response);
    response._chunks.forEach((chunk, id) => {
      if (
        chunk.status === PENDING ||
        (enableFlightWeakThenables && chunk.status === PENDING_WEAK)
      ) {
        if (__DEV__ && response._missingChunks !== null) {
          response._missingChunks.add(id);
        }
        haltChunk(response, chunk);
      } else if (chunk.status === INITIALIZED && chunk.reason !== null) {
        // Stream chunk - close gracefully instead of erroring.
        chunk.reason.close('"$undefined"');
      }
    });
    if (__DEV__) {
      const debugChannel = response._debugChannel;
      if (debugChannel !== undefined) {
        closeDebugChannel(debugChannel);
        response._debugChannel = undefined;
        if (debugChannelRegistry !== null) {
          debugChannelRegistry.unregister(response);
        }
      }
    }
  } else {
    reportGlobalError(weakResponse, new Error('Connection closed.'));
  }
}

function getCurrentOwnerInDEV(): null | ReactComponentInfo {
  return currentOwnerInDEV;
}

export function injectIntoDevTools(): boolean {
  const internals: Object = {
    bundleType: __DEV__ ? 1 : 0, // Might add PROFILE later.
    version: rendererVersion,
    rendererPackageName: rendererPackageName,
    currentDispatcherRef: ReactSharedInternals,
    // Enables DevTools to detect reconciler version rather than renderer version
    // which may not match for third party renderers.
    reconcilerVersion: ReactVersion,
    getCurrentComponentInfo: getCurrentOwnerInDEV,
  };
  return injectInternals(internals);
}
