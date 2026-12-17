/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

let React;
let ReactDOM;
let ReactDOMClient;
let Scheduler;
let act;
let assertLog;
let waitForAll;
let animationFrames;

describe('ReactDOMTransitionTracing', () => {
  beforeEach(() => {
    jest.resetModules();
    // Install before requiring React DOM, so the host config reads it.
    animationFrames = [];
    jest.spyOn(global, 'requestAnimationFrame').mockImplementation(callback => {
      animationFrames.push(callback);
      return animationFrames.length;
    });
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    ({act, assertLog, waitForAll} = require('internal-test-utils'));
  });

  // React DOM reports after paint by waiting two animation frames.
  function paint(time) {
    for (let i = 0; i < 2; i++) {
      const callbacks = animationFrames;
      animationFrames = [];
      callbacks.forEach(callback => callback(time));
    }
  }

  function createCallbacks(label) {
    return {
      onTransitionStart: name => Scheduler.log(`${label}: start ${name}`),
      onTransitionProgress: (name, startTime, time, pending) =>
        Scheduler.log(
          `${label}: progress ${name} at ${time} [${pending
            .map(p => p.name)
            .join(', ')}]`,
        ),
      onTransitionIncomplete: (name, startTime, time, deletions) =>
        Scheduler.log(
          `${label}: incomplete ${name} at ${time} [${deletions
            .map(d => `${d.type} ${d.name} at ${d.endTime}`)
            .join(', ')}]`,
        ),
    };
  }

  const never = new Promise(() => {});
  function Page({name}) {
    return (
      <React.Suspense name={name} fallback="Loading...">
        <Suspend />
      </React.Suspense>
    );
  }
  function Suspend() {
    React.use(never);
  }

  // @gate enableTransitionTracing
  it('reports a sync commit after it paints', async () => {
    const root = ReactDOMClient.createRoot(document.createElement('div'), {
      unstable_transitionCallbacks: createCallbacks('root'),
    });
    await act(() => {
      React.startTransition(() => root.render(<Page name="page" />), {
        name: 'transition',
      });
    });
    paint(1000);
    await waitForAll([
      'root: start transition',
      'root: progress transition at 1000 [page]',
    ]);

    await act(() => {
      ReactDOM.flushSync(() => root.render(null));
    });
    assertLog([]);

    paint(2000);
    await waitForAll([
      'root: incomplete transition at 2000 [suspense page at 2000]',
    ]);
  });

  // @gate enableTransitionTracing
  it('reports roots that commit before a paint to their own callbacks', async () => {
    const rootOne = ReactDOMClient.createRoot(document.createElement('div'), {
      unstable_transitionCallbacks: createCallbacks('one'),
    });
    const rootTwo = ReactDOMClient.createRoot(document.createElement('div'), {
      unstable_transitionCallbacks: createCallbacks('two'),
    });
    // Transitions in the same event share a lane.
    await act(() => {
      React.startTransition(() => rootOne.render(<Page name="page one" />), {
        name: 'transition one',
      });
      React.startTransition(() => rootTwo.render(<Page name="page two" />), {
        name: 'transition two',
      });
    });
    assertLog([]);

    paint(1000);
    await waitForAll([
      'one: start transition one',
      'one: progress transition one at 1000 [page one]',
      'two: start transition two',
      'two: progress transition two at 1000 [page two]',
    ]);
  });

  describe('in a view transition', () => {
    let originalStartViewTransition;
    let originalAnimate;
    let originalGetAnimations;
    let finishUpdate;

    beforeEach(() => {
      originalStartViewTransition = document.startViewTransition;
      originalAnimate = Element.prototype.animate;
      originalGetAnimations = Element.prototype.getAnimations;
      Element.prototype.animate = function () {
        return {cancel() {}, finished: Promise.resolve()};
      };
      Element.prototype.getAnimations = function () {
        return [];
      };
      if (typeof CSS === 'undefined') {
        global.CSS = {escape: str => str};
      } else if (!CSS.escape) {
        CSS.escape = str => str;
      }
      if (!document.fonts) {
        Object.defineProperty(document, 'fonts', {
          value: {status: 'loaded', ready: Promise.resolve()},
          configurable: true,
        });
      }
      // Defer the view transition update callback until the test runs it.
      finishUpdate = null;
      document.startViewTransition = function ({update}) {
        let resolve;
        const done = new Promise(r => {
          resolve = r;
        });
        finishUpdate = () => {
          finishUpdate = null;
          update();
          resolve();
        };
        return {
          ready: done,
          finished: done,
          skipTransition() {},
        };
      };
    });

    afterEach(() => {
      Element.prototype.animate = originalAnimate;
      Element.prototype.getAnimations = originalGetAnimations;
      if (originalStartViewTransition) {
        document.startViewTransition = originalStartViewTransition;
      } else {
        delete document.startViewTransition;
      }
    });

    // @gate enableTransitionTracing && enableViewTransition
    it('reports a commit that is still in a view transition after it paints', async () => {
      const root = ReactDOMClient.createRoot(document.createElement('div'), {
        unstable_transitionCallbacks: {
          onTransitionStart: name => Scheduler.log(`start ${name}`),
          onTransitionComplete: (name, startTime, time) =>
            Scheduler.log(`complete ${name} at ${time}`),
        },
      });
      await act(() => {
        React.startTransition(() => root.render(<div>one</div>), {
          name: 'transition one',
        });
      });
      // This commit waits for the view transition to apply it.
      await act(() => {
        React.startTransition(
          () =>
            root.render(
              <React.ViewTransition>
                <div>two</div>
              </React.ViewTransition>,
            ),
          {name: 'transition two'},
        );
      });
      expect(finishUpdate).not.toBe(null);

      // The first commit paints, but the second hasn't been applied yet.
      paint(1000);
      await waitForAll([]);

      await act(() => finishUpdate());
      paint(2000);
      await waitForAll([
        'start transition one',
        'start transition two',
        'complete transition one at 2000',
        'complete transition two at 2000',
      ]);
    });
  });
});
