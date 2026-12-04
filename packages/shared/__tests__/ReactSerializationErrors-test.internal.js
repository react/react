/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */
'use strict';

describe('ReactSerializationErrors', () => {
  let describeObjectForErrorMessage;

  beforeEach(() => {
    jest.resetModules();
    describeObjectForErrorMessage =
      require('shared/ReactSerializationErrors').describeObjectForErrorMessage;
  });

  it('describes a non-circular object with an unserializable field', () => {
    const obj = {fn() {}};
    expect(describeObjectForErrorMessage(obj, 'fn')).toBe(
      '\n  {fn: function fn}\n       ^^^^^^^^^^^',
    );
  });

  it('does not overflow the stack on a circular object', () => {
    const obj = {fn() {}};
    obj.self = obj;
    expect(describeObjectForErrorMessage(obj, 'fn')).toBe(
      '\n  {fn: function fn, self: ...}\n       ^^^^^^^^^^^',
    );
  });

  it('does not overflow the stack on a circular array', () => {
    const arr = [() => {}];
    arr.push(arr);
    expect(describeObjectForErrorMessage(arr, '0')).toBe(
      '\n  [function, ...]\n   ^^^^^^^^',
    );
  });

  it('does not overflow the stack on an indirect cycle', () => {
    const a = {fn() {}};
    const b = {a};
    a.b = b;
    expect(describeObjectForErrorMessage(a, 'fn')).toBe(
      '\n  {fn: function fn, b: {a: ...}}\n       ^^^^^^^^^^^',
    );
    expect(describeObjectForErrorMessage(b, 'a')).toBe(
      '\n  {a: {fn: ..., b: ...}}\n      ^^^^^^^^^^^^^^^^^',
    );
  });

  it('describes shared but acyclic references normally', () => {
    const shared = {x: 1};
    const obj = {a: shared, b: shared};
    expect(describeObjectForErrorMessage(obj)).toBe('{a: {x: 1}, b: {x: 1}}');
  });

  it('does not leak ancestors when a getter throws', () => {
    const obj = {
      get boom() {
        throw new Error('boom');
      },
    };
    expect(() => describeObjectForErrorMessage(obj)).toThrow('boom');
    const ok = {x: 1};
    expect(describeObjectForErrorMessage(ok)).toBe('{x: 1}');
    // A second call with the same object must not be mistaken for a cycle.
    expect(() => describeObjectForErrorMessage(obj)).toThrow('boom');
  });
});
