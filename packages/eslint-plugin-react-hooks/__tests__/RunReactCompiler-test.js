/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @jest-environment node
 */

'use strict';

const runReactCompiler = require('../src/shared/RunReactCompiler').default;
const {Linter, SourceCode} = require('eslint-v9');

let currentFilename = null;

const testRule = {
  meta: {},
  create(context) {
    currentFilename = context.filename;
    runReactCompiler({
      sourceCode: context.sourceCode,
      filename: context.filename,
      userOpts: {},
    });
    return {};
  },
};

test('keeps all recently used compiler results after a non-head cache hit', () => {
  const linter = new Linter({configType: 'eslintrc'});
  linter.defineRule('test-rule', testRule);

  const sourceCode = `
    function Component() {
      return <div>{Math.random()}</div>;
    }
  `;
  const filenames = ['lru-a.js', 'lru-b.js', 'lru-c.js'];
  const cacheMisses = new Map();
  const originalGetAllComments = SourceCode.prototype.getAllComments;

  SourceCode.prototype.getAllComments = function () {
    if (currentFilename != null) {
      cacheMisses.set(
        currentFilename,
        (cacheMisses.get(currentFilename) ?? 0) + 1
      );
    }
    return originalGetAllComments.call(this);
  };

  try {
    [...filenames, ...filenames].forEach(filename => {
      linter.verify(
        sourceCode,
        {
          parserOptions: {ecmaVersion: 2020, ecmaFeatures: {jsx: true}},
          rules: {'test-rule': 'error'},
        },
        filename
      );
    });
  } finally {
    SourceCode.prototype.getAllComments = originalGetAllComments;
  }

  expect(cacheMisses).toEqual(
    new Map([
      ['lru-a.js', 1],
      ['lru-b.js', 1],
      ['lru-c.js', 1],
    ])
  );
});

test('keeps a cached result when a hit wraps to the physical start', () => {
  const linter = new Linter({configType: 'eslintrc'});
  linter.defineRule('test-rule', testRule);

  const sourceCode = `
    function Component() {
      return <div>{Math.random()}</div>;
    }
  `;
  const filenames = Array.from({length: 10}, (_, index) => `wrap-${index}.js`);
  const cacheMisses = new Map();
  const originalGetAllComments = SourceCode.prototype.getAllComments;

  SourceCode.prototype.getAllComments = function () {
    if (currentFilename != null) {
      cacheMisses.set(
        currentFilename,
        (cacheMisses.get(currentFilename) ?? 0) + 1
      );
    }
    return originalGetAllComments.call(this);
  };

  try {
    [...filenames, 'wrap-new.js', filenames[9], 'wrap-new.js'].forEach(
      filename => {
        linter.verify(
          sourceCode,
          {
            parserOptions: {ecmaVersion: 2020, ecmaFeatures: {jsx: true}},
            rules: {'test-rule': 'error'},
          },
          filename
        );
      }
    );
  } finally {
    SourceCode.prototype.getAllComments = originalGetAllComments;
  }

  const expectedCacheMisses = new Map(filenames.map(filename => [filename, 1]));
  expectedCacheMisses.set('wrap-new.js', 1);
  expect(cacheMisses).toEqual(expectedCacheMisses);
});
