/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment node
 */

'use strict';

let React;
let ReactNoop;
let Scheduler;
let act;
let waitFor;
let startTransition;
let useState;
let useEffect;
let useLayoutEffect;
let Activity;
let Suspense;

// An urgent update that goes into a boundary that the interrupted render was
// also changing. Interrupts after every component, and checks that what's left
// is the same as if there was no interruption.
describe('ReactResumingBoundaries', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({startTransition, useState, useEffect, useLayoutEffect} = React);
    ({Activity, Suspense} = React);
    ({act, waitFor} = require('internal-test-utils'));
  });

  const boundaries = {
    'a visible Activity': (page, children) => (
      <Activity mode="visible">{children}</Activity>
    ),
    'an Activity being hidden': (page, children) => (
      <Activity mode={page === 0 ? 'visible' : 'hidden'}>{children}</Activity>
    ),
    'an Activity being revealed': (page, children) => (
      <Activity mode={page === 0 ? 'hidden' : 'visible'}>{children}</Activity>
    ),
    'a hidden Activity': (page, children) => (
      <Activity mode="hidden">{children}</Activity>
    ),
    'an Activity in a revealed Activity': (page, children) => (
      <Activity mode={page === 0 ? 'hidden' : 'visible'}>
        <Activity mode="visible">{children}</Activity>
      </Activity>
    ),
    Suspense: (page, children) => (
      <Suspense fallback="Loading">{children}</Suspense>
    ),
  };

  // Returns the final screen and the effects that are left mounted.
  async function run(renderBoundary, target, interruptAfter) {
    const set = {};
    const mounted = {};
    function Item({name, page}) {
      const [count, setCount] = useState(0);
      set[name] = setCount;
      Scheduler.log('render');
      const value = `${name}${page}:${count}`;
      useLayoutEffect(() => {
        mounted['layout ' + value] = (mounted['layout ' + value] || 0) + 1;
        return () => {
          mounted['layout ' + value]--;
        };
      }, [value]);
      useEffect(() => {
        mounted['passive ' + value] = (mounted['passive ' + value] || 0) + 1;
        return () => {
          mounted['passive ' + value]--;
        };
      }, [value]);
      return <span prop={value} />;
    }
    function App() {
      const [page, setPage] = useState(0);
      set.page = setPage;
      return (
        <>
          <Item name="Before" page={page} />
          {renderBoundary(
            page,
            <>
              <Item name="In1" page={page} />
              <div>
                <Item name="In2" page={page} />
                {page === 1 ? <Item name="New" page={page} /> : null}
              </div>
              <Item name="In3" page={page} />
            </>,
          )}
          <Item name="After1" page={page} />
          <Item name="After2" page={page} />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();
    let wasInterrupted = true;
    const urgent = () => set[target](c => c + 1);
    await act(async () => {
      startTransition(() => {
        set.page(1);
        set.In2(c => c + 10);
      });
      if (interruptAfter === null) {
        ReactNoop.flushSync(urgent);
        return;
      }
      await waitFor(new Array(interruptAfter).fill('render'));
      wasInterrupted = root
        .getChildrenAsJSX()
        .props.children[0].props.prop.startsWith('Before0');
      ReactNoop.flushSync(urgent);
      Scheduler.unstable_clearLog();
      // And a second one, while the first is still settling.
      ReactNoop.flushSync(urgent);
      Scheduler.unstable_clearLog();
    });
    Scheduler.unstable_clearLog();
    if (interruptAfter === null) {
      await act(() => ReactNoop.flushSync(urgent));
      Scheduler.unstable_clearLog();
    }
    return {
      wasInterrupted,
      result: {
        screen: root.getChildrenAsJSX(),
        mounted: Object.keys(mounted)
          .filter(key => mounted[key] !== 0)
          .map(key => `${key} x${mounted[key]}`)
          .sort(),
      },
    };
  }

  Object.keys(boundaries).forEach(name => {
    ['Before', 'In1', 'In2', 'In3', 'After1'].forEach(target => {
      it(`${name}, updating ${target}`, async () => {
        const {result: expected} = await run(boundaries[name], target, null);
        let interruptions = 0;
        for (let n = 1; n <= 7; n++) {
          let outcome;
          try {
            outcome = await run(boundaries[name], target, n);
          } catch (error) {
            if (/Expected sequence of events/.test(error.message)) {
              // There were fewer components to render.
              break;
            }
            throw error;
          }
          if (outcome.wasInterrupted) {
            interruptions++;
          }
          expect({n, ...outcome.result}).toEqual({n, ...expected});
        }
        // Elements that only change their props are no work to interrupt.
        expect(interruptions).toBeGreaterThan(1);
      });
    });
  });
});
