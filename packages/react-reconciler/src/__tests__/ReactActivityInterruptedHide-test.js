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
let assertLog;
let Activity;
let useState;
let startTransition;

describe('Activity hidden after an interrupted render', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    waitFor = InternalTestUtils.waitFor;
    assertLog = InternalTestUtils.assertLog;
    Activity = React.Activity;
    useState = React.useState;
    startTransition = React.startTransition;
  });

  it('keeps the child list intact', async () => {
    let setMode;
    let setStep;
    let setItems;
    function Gate({step}) {
      Scheduler.log('Gate ' + step);
      return null;
    }
    function App() {
      const [mode, _setMode] = useState('visible');
      const [step, _setStep] = useState(0);
      const [items, _setItems] = useState(['a', 'b', 'c']);
      setMode = _setMode;
      setStep = _setStep;
      setItems = _setItems;
      return (
        <Activity mode={mode}>
          <div>
            <Gate step={step} />
            <ul>
              {items.map(item => (
                <li key={item} prop={item} />
              ))}
            </ul>
          </div>
        </Activity>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Gate 0']);
    // Commit one deletion inside the list
    await act(() => setItems(['b', 'c']));
    assertLog(['Gate 0']);

    // Start a transition and yield before the list is begun
    startTransition(() => setStep(1));
    await waitFor(['Gate 1']);

    // Interrupt it by hiding the tree, then show it again
    await act(() => {
      ReactNoop.flushSync(() => setMode('hidden'));
    });
    Scheduler.unstable_clearLog();
    await act(() => setMode('visible'));
    Scheduler.unstable_clearLog();

    await act(() => setItems(['c', 'b', 'd']));
    Scheduler.unstable_clearLog();
    await act(() => setItems(['d']));
    Scheduler.unstable_clearLog();

    expect(root).toMatchRenderedOutput(
      <div>
        <ul>
          <li prop="d" />
        </ul>
      </div>,
    );
  });
});
