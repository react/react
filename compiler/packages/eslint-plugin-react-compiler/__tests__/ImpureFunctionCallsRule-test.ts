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
        name: 'Random UUID in an event handler is not flagged',
        code: normalizeIndent`
      function Component() {
        return <button onClick={() => console.log(crypto.randomUUID())}>Create</button>;
      }
    `,
      },
      {
        name: 'Random UUID in an effect is not flagged',
        code: normalizeIndent`
      import {useEffect} from 'react';
      function Component() {
        useEffect(() => {
          console.log(crypto.randomUUID());
        }, []);
        return <div />;
      }
    `,
      },
      {
        name: 'Random UUID in a lazy state initializer is not flagged',
        code: normalizeIndent`
      import {useState} from 'react';
      function Component() {
        const [id] = useState(() => crypto.randomUUID());
        return <div id={id} />;
      }
    `,
      },
      {
        name: 'A local crypto binding is not treated as the global',
        code: normalizeIndent`
      function Component({crypto}) {
        return <div>{crypto.randomUUID()}</div>;
      }
    `,
      },
      {
        name: 'Date constructed from a timestamp is not flagged',
        code: normalizeIndent`
      function Component({ timestamp }) {
        const date = new Date(timestamp);
        return <Foo date={date} />;
      }
    `,
      },
    ],
    invalid: [
      {
        name: 'Random UUID during render is impure',
        code: normalizeIndent`
      function Component() {
        return <div>{crypto.randomUUID()}</div>;
      }
    `,
        errors: [
          makeTestCaseError('Cannot call impure function during render'),
        ],
      },
      {
        name: 'Random UUID in useMemo is impure',
        code: normalizeIndent`
      import {useMemo} from 'react';
      function Component() {
        const id = useMemo(() => crypto.randomUUID(), []);
        return <div id={id} />;
      }
    `,
        errors: [
          makeTestCaseError('Cannot call impure function during render'),
        ],
      },
      {
        name: 'Random UUID in a render-phase state reset is impure',
        code: normalizeIndent`
      import {useState} from 'react';
      function useRequestKey(value) {
        const [state, setState] = useState(() => ({value, key: crypto.randomUUID()}));
        if (state.value !== value) {
          setState({value, key: crypto.randomUUID()});
        }
        return state.key;
      }
    `,
        errors: [
          {
            ...makeTestCaseError('Cannot call impure function during render'),
            line: 6,
          },
        ],
      },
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
    ],
  },
);
