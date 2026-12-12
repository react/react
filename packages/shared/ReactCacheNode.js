/**
 * Copyright (c) Meta Platforms, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Argument trie for cache(). Object and function arguments are weak keys.
// Each node can be both a result and a prefix of a longer argument list.
export const UNTERMINATED = 0;
export const TERMINATED = 1;
export const ERRORED = 2;

export type CacheRoot = WeakMap<Object, CacheNode>;
export type CacheNode = {
  s: 0 | 1 | 2,
  v: mixed,
  o: null | WeakMap<Object, CacheNode>,
  p: null | Map<mixed, CacheNode>,
  u: mixed, // Flight ledger unit
};

function createCacheNode(): CacheNode {
  return {s: UNTERMINATED, v: undefined, o: null, p: null, u: null};
}

function isObjectKey(arg: mixed): boolean {
  return (
    typeof arg === 'function' ||
    // $FlowFixMe[invalid-compare]
    (typeof arg === 'object' && arg !== null)
  );
}

export function getCacheNode(
  storage: CacheRoot,
  fn: Function,
  args: $ReadOnlyArray<mixed>,
): CacheNode {
  const root = storage.get(fn);
  let node: CacheNode;
  if (root === undefined) {
    node = createCacheNode();
    storage.set(fn, node);
  } else {
    node = root;
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const children = isObjectKey(arg)
      ? node.o || (node.o = new WeakMap())
      : node.p || (node.p = new Map());
    let child = children.get(arg as any);
    if (child === undefined) {
      child = createCacheNode();
      children.set(arg as any, child);
    }
    node = child;
  }
  return node;
}

export function readCacheEntry(node: CacheNode): mixed {
  if (node.s === ERRORED) {
    throw node.v;
  }
  return node.v;
}

export function cacheValue(node: CacheNode, value: mixed): mixed {
  node.s = TERMINATED;
  node.v = value;
  return value;
}
