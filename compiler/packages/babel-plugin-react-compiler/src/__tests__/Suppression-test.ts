/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {parse} from '@babel/parser';
import traverse, {NodePath} from '@babel/traverse';
import * as t from '@babel/types';

import {
  filterSuppressionsThatAffectFunction,
  findProgramSuppressions,
} from '../Entrypoint/Suppression';

function parseFunctions(source: string): {
  comments: Array<t.Comment>;
  functions: Array<NodePath<t.Function>>;
} {
  const ast = parse(source, {sourceType: 'module', errorRecovery: true});
  const functions: Array<NodePath<t.Function>> = [];
  traverse(ast, {
    FunctionDeclaration(path) {
      functions.push(path);
    },
  });
  return {comments: ast.comments ?? [], functions};
}

describe('ESLint suppressions', () => {
  it('stops a block suppression at its matching enable comment', () => {
    const {comments, functions} = parseFunctions(`
      /* eslint-disable react-hooks/rules-of-hooks */
      function Suppressed() {}
      /* eslint-enable react-hooks/rules-of-hooks */
      function Enabled() {}
    `);

    const suppressions = findProgramSuppressions(
      comments,
      ['react-hooks/rules-of-hooks'],
      false,
    );

    expect(suppressions).toHaveLength(1);
    expect(suppressions[0].enableComment?.value).toContain('eslint-enable');
    expect(
      filterSuppressionsThatAffectFunction(suppressions, functions[0]),
    ).toHaveLength(1);
    expect(
      filterSuppressionsThatAffectFunction(suppressions, functions[1]),
    ).toHaveLength(0);
  });

  it('supports multiple disable/enable blocks in one file', () => {
    const {comments, functions} = parseFunctions(`
      /* eslint-disable react-hooks/rules-of-hooks */
      function FirstSuppressed() {}
      /* eslint-enable react-hooks/rules-of-hooks */
      function FirstEnabled() {}
      /* eslint-disable react-hooks/rules-of-hooks */
      function SecondSuppressed() {}
      /* eslint-enable react-hooks/rules-of-hooks */
      function SecondEnabled() {}
    `);

    const suppressions = findProgramSuppressions(
      comments,
      ['react-hooks/rules-of-hooks'],
      false,
    );

    expect(suppressions).toHaveLength(2);
    for (const suppression of suppressions) {
      expect(suppression.enableComment?.value).toContain('eslint-enable');
    }
    expect(
      filterSuppressionsThatAffectFunction(suppressions, functions[0]),
    ).toHaveLength(1);
    expect(
      filterSuppressionsThatAffectFunction(suppressions, functions[1]),
    ).toHaveLength(0);
    expect(
      filterSuppressionsThatAffectFunction(suppressions, functions[2]),
    ).toHaveLength(1);
    expect(
      filterSuppressionsThatAffectFunction(suppressions, functions[3]),
    ).toHaveLength(0);
  });

  it('keeps an unmatched disable open to the end of the file', () => {
    const {comments, functions} = parseFunctions(`
      /* eslint-disable react-hooks/rules-of-hooks */
      function BeforeEnable() {}
      /* eslint-enable react-hooks/rules-of-hooks */
      function AfterEnable() {}
    `);

    const unmatched = findProgramSuppressions(
      comments.slice(0, 1),
      ['react-hooks/rules-of-hooks'],
      false,
    );

    expect(unmatched).toHaveLength(1);
    expect(unmatched[0].enableComment).toBe(null);
    expect(
      filterSuppressionsThatAffectFunction(unmatched, functions[0]),
    ).toHaveLength(1);
    expect(
      filterSuppressionsThatAffectFunction(unmatched, functions[1]),
    ).toHaveLength(1);
  });

  it('does not restart an open block on a nested disable comment', () => {
    const {comments, functions} = parseFunctions(`
      /* eslint-disable react-hooks/rules-of-hooks */
      /* eslint-disable react-hooks/exhaustive-deps */
      function Suppressed() {}
      /* eslint-enable react-hooks/rules-of-hooks */
      function Enabled() {}
    `);

    const suppressions = findProgramSuppressions(
      comments,
      ['react-hooks/rules-of-hooks', 'react-hooks/exhaustive-deps'],
      false,
    );

    expect(
      filterSuppressionsThatAffectFunction(suppressions, functions[0]),
    ).toHaveLength(1);
    expect(
      filterSuppressionsThatAffectFunction(suppressions, functions[1]),
    ).toHaveLength(0);
  });
});
