/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {transformFromAstSync, transformSync} from '@babel/core';
import * as BabelParser from '@babel/parser';
import invariant from 'invariant';
import BabelPluginReactCompiler from '../Babel/BabelPlugin';

function compile(source: string, isJest: boolean = true): string {
  const ast = BabelParser.parse(source, {
    sourceType: 'module',
    plugins: ['jsx'],
  });
  const result = transformFromAstSync(ast, source, {
    filename: 'test.jsx',
    caller: {name: isJest ? 'babel-jest' : 'standalone-test'},
    configFile: false,
    babelrc: false,
    plugins: [[BabelPluginReactCompiler, {panicThreshold: 'all_errors'}]],
  });
  invariant(result?.code != null, 'Expected compiled output');
  return result.code;
}

function hoist(source: string): void {
  transformSync(source, {
    configFile: false,
    babelrc: false,
    parserOpts: {plugins: ['jsx']},
    plugins: [require('babel-plugin-jest-hoist')],
  });
}

it('preserves hoistable mock factories while compiling other components', () => {
  const output = compile(`
    jest.mock('./Button', () => {
      const Button = props => (
        <button onClick={() => console.log('click')}>{props.label}</button>
      );
      return {Button};
    });
    export function Other(props) {
      return <div>{props.label}</div>;
    }
  `);
  expect(output).toContain('const $ = _c(');
  expect(() => hoist(output)).not.toThrow();
});

it('does not suppress compilation inside a non-hoisted mock factory', () => {
  const output = compile(`
    jest.doMock('./Button', () => {
      function Button(props) {
        'use memo';
        return <button>{props.label}</button>;
      }
      return {Button};
    });
  `);
  expect(output).toContain('const $ = _c(');
});

it('does not treat a locally bound jest object as the Jest global', () => {
  const output = compile(`
    const jest = {mock: callback => callback()};
    jest.mock(() => {
      function Button(props) {
        'use memo';
        return <button>{props.label}</button>;
      }
      return {Button};
    });
  `);
  expect(output).toContain('const $ = _c(');
});

it('preserves mock factories using an aliased import from @jest/globals', () => {
  const output = compile(`
    import {jest as testJest} from '@jest/globals';
    testJest.mock('./Button', () => {
      function Button(props) {
        'use memo';
        return <button>{props.label}</button>;
      }
      return {Button};
    });
  `);
  expect(output).not.toContain('react/compiler-runtime');
  expect(() => hoist(output)).not.toThrow();
});

it('keeps standalone compilation of mock factories unchanged', () => {
  const output = compile(
    `
    jest.mock('./Button', () => {
      function Button(props) {
        'use memo';
        return <button>{props.label}</button>;
      }
      return {Button};
    });
  `,
    false,
  );
  expect(output).toContain('const $ = _c(');
});

it.each([
  ["import * as JestGlobals from '@jest/globals';", 'JestGlobals.jest'],
  ['', "jest.unmock('./Other')"],
  [
    "import {jest as testJest} from '@jest/globals';",
    "testJest.mock('./Other', () => ({}))",
  ],
  [
    "import * as JestGlobals from '@jest/globals';",
    'JestGlobals.jest.disableAutomock()',
  ],
])('preserves hoisted factories for %s %s', (imports, receiver) => {
  const output = compile(`
    ${imports}
    ${receiver}.mock('./Button', () => {
      const Button = props => <button>{props.label}</button>;
      return {Button};
    });
  `);
  expect(output).not.toContain('react/compiler-runtime');
  expect(() => hoist(output)).not.toThrow();
});

it.each([
  "import * as JestGlobals from './other-globals';",
  'const JestGlobals = {jest: {mock: (_name, factory) => factory()}};',
])('compiles factories on unrelated namespace objects: %s', imports => {
  const output = compile(`
    ${imports}
    JestGlobals.jest.mock('./Button', () => {
      function Button(props) {
        'use memo';
        return <button>{props.label}</button>;
      }
      return {Button};
    });
  `);
  expect(output).toContain('const $ = _c(');
});
