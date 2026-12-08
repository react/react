/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  ErrorCategory,
  getRuleForCategory,
} from 'babel-plugin-react-compiler/src/CompilerError';
import {normalizeIndent, testRule, makeTestCaseError} from './shared-utils';
import {allRules} from '../src/rules/ReactCompilerRule';

testRule(
  'no impure function calls rule',
  allRules[getRuleForCategory(ErrorCategory.Purity).name].rule,
  {
    valid: [
      {
        name: 'Date constructed from a timestamp is not flagged',
        code: normalizeIndent`
      function Component({ timestamp }) {
        const date = new Date(timestamp);
        return <Foo date={date} />;
      }
    `,
      },
      {
        name: 'Temporal.Now in event handler, effect, and lazy useState initializer is allowed',
        code: normalizeIndent`
      import { useEffect, useState } from 'react';
      function Component({ iso }) {
        const [mountedAt, setMountedAt] = useState(() => Temporal.Now.instant());
        const parsed = Temporal.Instant.from(iso);
        useEffect(() => {
          setMountedAt(Temporal.Now.instant());
        }, []);
        const onClick = () => setMountedAt(Temporal.Now.zonedDateTimeISO());
        return <button onClick={onClick}>{String(mountedAt)}{String(parsed)}</button>;
      }
    `,
      },
      {
        name: 'Locally shadowed Temporal is not flagged',
        code: normalizeIndent`
      function Component({ Temporal }) {
        const at = Temporal.Now.instant();
        return <Foo at={at} />;
      }
    `,
      },
    ],
    invalid: [
      {
        name: 'Known impure function calls are caught',
        code: normalizeIndent`
      function Component() {
        const date = Date.now();
        const now = performance.now();
        const rand = Math.random();
        return <Foo date={date} now={now} rand={rand} />;
      }
    `,
        errors: [
          makeTestCaseError('Cannot call impure function during render'),
          makeTestCaseError('Cannot call impure function during render'),
          makeTestCaseError('Cannot call impure function during render'),
        ],
      },
      {
        name: 'Zero-argument Date constructor is impure',
        code: normalizeIndent`
      function Component() {
        const date = new Date();
        const time = new Date().getTime();
        const year = new Date().getFullYear();
        return <Foo date={date} time={time} year={year} />;
      }
    `,
        errors: [
          makeTestCaseError('Cannot call impure function during render'),
          makeTestCaseError('Cannot call impure function during render'),
          makeTestCaseError('Cannot call impure function during render'),
        ],
      },
      {
        name: 'Temporal.Now methods during render are caught',
        code: normalizeIndent`
      function Component() {
        const a = Temporal.Now.instant();
        const b = Temporal.Now.zonedDateTimeISO();
        const c = Temporal.Now.plainDateTimeISO();
        const d = Temporal.Now.plainDateISO();
        const e = Temporal.Now.plainTimeISO();
        const f = Temporal.Now.timeZoneId();
        return <Foo a={a} b={b} c={c} d={d} e={e} f={f} />;
      }
    `,
        errors: [
          makeTestCaseError('Cannot call impure function during render'),
          makeTestCaseError('Cannot call impure function during render'),
          makeTestCaseError('Cannot call impure function during render'),
          makeTestCaseError('Cannot call impure function during render'),
          makeTestCaseError('Cannot call impure function during render'),
          makeTestCaseError('Cannot call impure function during render'),
        ],
      },
      {
        name: 'Temporal.Now.instant in render-phase setState is caught',
        code: normalizeIndent`
      import { useState } from 'react';
      function useTimestamp(value) {
        const [state, setState] = useState(() => ({ value, at: Temporal.Now.instant() }));
        if (state.value !== value) {
          setState({ value, at: Temporal.Now.instant() });
        }
        return state.at;
      }
    `,
        errors: [
          makeTestCaseError('Cannot call impure function during render'),
        ],
      },
    ],
  },
);
