/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import assign from 'shared/assign';
import isArray from 'shared/isArray';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from './ReactHooks';

type SelectorMeta = {
  keys: Array<string>,
  drillKeys: Array<string>,
  parentKeys: Array<string>,
  lastKey: string,
  hasMultipleKeys: boolean,
  get: (obj: any) => any,
  getParent: (obj: any) => any,
};

export type GlobalSelector<T> = string | ((obj: any) => T);

const initialState: {[key: string]: any} = {};
const listenersBySelector: Map<string, Set<() => void>> = new Map();
const functionListeners: Set<() => void> = new Set();
let state: any = initialState;

const pendingCallbacks: Set<() => void> = new Set();
let updateScheduled = false;

function enqueueMicrotask(callback: () => void): void {
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(callback);
  } else if (typeof Promise === 'function') {
    Promise.resolve().then(callback);
  } else {
    setTimeout(callback, 0);
  }
}

function flushNotifications(): void {
  updateScheduled = false;
  const callbacks = Array.from(pendingCallbacks);
  pendingCallbacks.clear();
  for (let i = 0; i < callbacks.length; i++) {
    callbacks[i]();
  }
}

function scheduleNotification(callback: () => void): void {
  pendingCallbacks.add(callback);
  if (!updateScheduled) {
    updateScheduled = true;
    enqueueMicrotask(flushNotifications);
  }
}

function isSubPath(parent: string, child: string): boolean {
  return child.startsWith(parent + '.') || child.startsWith(parent + '[');
}

function notifyUpdate(updatedSelector?: string): void {
  if (!updatedSelector) {
    listenersBySelector.forEach(set => {
      set.forEach(scheduleNotification);
    });
  } else {
    listenersBySelector.forEach((set, sel) => {
      if (
        sel === updatedSelector ||
        isSubPath(updatedSelector, sel) ||
        isSubPath(sel, updatedSelector)
      ) {
        set.forEach(scheduleNotification);
      }
    });
  }
  functionListeners.forEach(scheduleNotification);
}

function subscribe(selector: string, callback: () => void): () => void {
  let set = listenersBySelector.get(selector);
  if (!set) {
    set = new Set();
    listenersBySelector.set(selector, set);
  }
  const listenerSet = set;
  listenerSet.add(callback);
  return () => {
    listenerSet.delete(callback);
    if (listenerSet.size === 0) {
      listenersBySelector.delete(selector);
    }
  };
}

function subscribeFn(callback: () => void): () => void {
  functionListeners.add(callback);
  return () => {
    functionListeners.delete(callback);
  };
}

const selectorCache: Map<string, SelectorMeta> = new Map();

function compileGetter(keysList: Array<string>): (obj: any) => any {
  const len = keysList.length;
  if (len === 0) {
    return obj => obj;
  }
  if (len === 1) {
    const k0 = keysList[0];
    return obj => (obj == null ? undefined : obj[k0]);
  }
  if (len === 2) {
    const k0 = keysList[0];
    const k1 = keysList[1];
    return obj => {
      if (obj == null) {
        return undefined;
      }
      const v = obj[k0];
      return v == null ? undefined : v[k1];
    };
  }
  return obj => {
    let val = obj;
    for (let i = 0; i < len; i++) {
      if (val == null) {
        return undefined;
      }
      val = val[keysList[i]];
    }
    return val;
  };
}

function getMeta(selector: mixed): SelectorMeta | null {
  if (typeof selector !== 'string') {
    return null;
  }
  let meta = selectorCache.get(selector);
  if (!meta) {
    const keys = selector.replace(/\[(\d+)\]/g, '.$1').split('.');
    const drillKeys = keys.slice(1);
    const parentKeys = keys.slice(1, -1);
    const lastKey = keys[keys.length - 1];
    meta = {
      keys,
      drillKeys,
      parentKeys,
      lastKey,
      hasMultipleKeys: keys.length > 1,
      get: compileGetter(drillKeys),
      getParent: compileGetter(parentKeys),
    };
    selectorCache.set(selector, meta);
  }
  return meta;
}

function cloneContainer(container: any): any {
  return isArray(container) ? container.slice() : assign({}, container);
}

function debugState(currentState: any = null): void {
  if (__DEV__) {
    setTimeout(() => {
      try {
        if (typeof window !== 'undefined') {
          (window as any).GLOBAL_STATE = currentState || state;
        }
      } catch (_error) {}
    }, 0);
  }
}

export function useGlobalSelector<T = any>(selector: GlobalSelector<T>): T {
  const meta = useMemo(() => getMeta(selector), [selector]);
  const fnFlag = typeof selector === 'function';
  const getSnapshot = useCallback((): T => {
    try {
      if (fnFlag && typeof selector === 'function') {
        return selector(state);
      }
      if (meta !== null && meta.hasMultipleKeys) {
        return meta.get(state);
      }
      return state;
    } catch (_error) {
      return undefined as any;
    }
  }, [selector, meta, fnFlag]);
  const customSubscribe = useCallback(
    (callback: () => void) =>
      fnFlag ? subscribeFn(callback) : subscribe(selector as any, callback),
    [selector, fnFlag],
  );
  return useSyncExternalStore(customSubscribe, getSnapshot, getSnapshot);
}

export function useGlobalState<T = any>(
  selector: string,
  val?: T,
): [T, (newVal?: T) => void] {
  const meta = useMemo(() => getMeta(selector), [selector]);
  const initialised = useRef(false);
  const setSlice = useCallback(
    (newVal?: T) => {
      const value: any = newVal === undefined ? {} : newVal;
      if (meta !== null && meta.hasMultipleKeys) {
        const nextState = cloneContainer(state);
        let slice = nextState;
        for (let i = 0; i < meta.parentKeys.length; i++) {
          const key = meta.parentKeys[i];
          const child = slice[key];
          if (child == null) {
            throw new Error(
              selector.replace(/(\[|\.)[^.\[\]]+\]?$/, '') + ' not found',
            );
          }
          const clonedChild = cloneContainer(child);
          slice[key] = clonedChild;
          slice = clonedChild;
        }
        slice[meta.lastKey] = value;
        state = nextState;
        notifyUpdate(selector);
      } else {
        state = assign({}, state, value);
        notifyUpdate();
      }
      debugState(state);
    },
    [meta, selector],
  );
  useEffect(() => {
    if (val !== undefined && !initialised.current) {
      initialised.current = true;
      setSlice(val);
    }
  }, [val, setSlice]);
  const getSnapshot = useCallback((): T => {
    try {
      return meta !== null && meta.hasMultipleKeys ? meta.get(state) : state;
    } catch (_error) {
      return undefined as any;
    }
  }, [meta]);
  const customSubscribe = useCallback(
    (callback: () => void) => subscribe(selector, callback),
    [selector],
  );
  const sliced = useSyncExternalStore(
    customSubscribe,
    getSnapshot,
    getSnapshot,
  );
  return [sliced, setSlice];
}
