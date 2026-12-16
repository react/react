/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {RuleTester} from 'eslint';
import {allRules} from '../src/shared/ReactCompiler';

const ESLintTesterV8 = require('eslint-v8').RuleTester;

type CompilerTestCases = {
  valid: RuleTester.ValidTestCase[];
  invalid: RuleTester.InvalidTestCase[];
};

// Each file uses newer Flow syntax next to a component that modifies its
// props, so the rule only reports if the file was parsed.
const syntaxTests: CompilerTestCases = {
  valid: [],
  invalid: [
    ['match', 'const label = match (kind) {\n  1 => "one",\n  _ => "other",\n};'],
    ['records', 'record Point {\n  x: number,\n}'],
    ['decorators', '@observer\nclass Store {}'],
    ['a definite assignment assertion', 'class Box {\n  value!: number;\n}'],
    ['readonly', 'type Props = {readonly label: string};'],
    ['in/out variance', 'type Box<in T, out U> = (T) => U;'],
    [
      'export async component',
      'export async component Page() {\n  return <div />;\n}',
    ],
  ].map(([syntax, code]) => ({
    name: `Checks files that use ${syntax}`,
    filename: 'component.js',
    code: `${code}\n\ncomponent MyComponent(a: {key: string}) {\n  a.key = 'value';\n  return <div />;\n}\n`,
    errors: [{message: /Modifying component props/}],
  })),
};

const eslintTester = new ESLintTesterV8({
  parser: require.resolve('flow-eslint'),
  parserOptions: {
    sourceType: 'module',
  },
});
eslintTester.run(
  'react-compiler (newer Flow syntax)',
  allRules['immutability'].rule,
  syntaxTests,
);
