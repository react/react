/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Verifies that the built runtime does not ship any module-level directive
 * other than "use strict". Unknown directives such as "use no memo" cause
 * bundlers to emit MODULE_LEVEL_DIRECTIVE warnings for consumers that inline
 * dependencies. See https://github.com/react/react/issues/38691.
 */

import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

const DIST_FILE = fileURLToPath(new URL('../dist/index.js', import.meta.url));

function main() {
  const source = fs.readFileSync(DIST_FILE, 'utf8');
  const sourceFile = ts.createSourceFile(
    DIST_FILE,
    source,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
    ts.ScriptKind.JS
  );

  const directives = [];
  for (const statement of sourceFile.statements) {
    if (
      ts.isExpressionStatement(statement) &&
      ts.isStringLiteral(statement.expression)
    ) {
      directives.push(statement.expression.text);
    } else {
      break;
    }
  }

  const unexpected = directives.filter(directive => directive !== 'use strict');
  if (unexpected.length > 0) {
    console.error(
      `Unexpected module-level directive(s) in ${DIST_FILE}: ${unexpected.join(
        ', '
      )}`
    );
    process.exitCode = 1;
    return;
  }

  console.log('dist/index.js has no unexpected module-level directives.');
}

main();
