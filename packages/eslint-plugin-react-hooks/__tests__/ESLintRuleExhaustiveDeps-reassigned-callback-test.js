/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @jest-environment node
 */

'use strict';

const ESLintTesterV7 = require('eslint-v7').RuleTester;
const ESLintTesterV9 = require('eslint-v9').RuleTester;
const rule = require('../src/rules/ExhaustiveDeps').default;

const tests = {
  valid: [
    `
      const callback = () => {};
      function Component() {
        useEffect(callback, []);
      }
    `,
    `
      let callback = () => {};
      function Component() {
        useEffect(callback, []);
      }
    `,
    `
      let callback = () => {};
      callback = () => {};
      function Component() {
        useEffect(callback, [callback]);
      }
    `,
    `
      let callback = () => {};
      callback = () => {};
      function Component() {
        const callback = () => {};
        useEffect(callback, []);
      }
    `,
    `
      let callback = () => {};
      callback = () => {};
      function Component() {
        useEffect(callback);
      }
    `,
    `
      import {callback} from './callbacks';
      function Component() {
        useEffect(callback, []);
      }
    `,
  ],
  invalid: [
    `
      let callback = () => console.log('initial');
      function Component({tick}) {
        useEffect(callback, [tick]);
      }
      callback = () => console.log('replacement');
    `,
    `
      let callback = () => {};
      function replaceCallback() {
        callback = () => {};
      }
      function Component() {
        useEffect(callback, []);
      }
    `,
    `
      function Component({first, second}) {
        let callback = () => console.log(first);
        callback = () => console.log(second);
        useEffect(callback, [first]);
      }
    `,
    `
      function callback() {}
      callback = () => {};
      function Component() {
        useEffect(callback, []);
      }
    `,
  ].map(code => ({
    code,
    errors: [
      {
        message:
          'React Hook useEffect received a function whose dependencies are unknown. ' +
          'Pass an inline function instead.',
      },
    ],
  })),
};

describe('exhaustive-deps reassigned callbacks', () => {
  [
    ['babel-eslint', '@babel/eslint-parser'],
    ['hermes-eslint', 'hermes-eslint'],
    ['@typescript-eslint/parser-v2', '@typescript-eslint/parser-v2'],
    ['@typescript-eslint/parser-v3', '@typescript-eslint/parser-v3'],
    ['@typescript-eslint/parser-v4', '@typescript-eslint/parser-v4'],
    ['@typescript-eslint/parser-v5', '@typescript-eslint/parser-v5'],
  ].forEach(([legacyParser, parser]) => {
    new ESLintTesterV7({
      parser: require.resolve(legacyParser),
      parserOptions: {ecmaVersion: 6, sourceType: 'module'},
    }).run(`ESLint v7, ${legacyParser}`, rule, tests);

    new ESLintTesterV9({
      languageOptions: {
        parser: require(parser),
        ecmaVersion: 6,
        sourceType: 'module',
      },
    }).run(`ESLint v9, ${parser}`, rule, tests);
  });
});
