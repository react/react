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
let ReactDOMClient;
let Suspense;
let ViewTransition;
let useOptimistic;
let startGestureTransition;
let act;

describe('ReactDOMGestureViewTransition', () => {
  let container;
  let originalGetBoundingClientRect;
  let originalGetComputedStyle;
  let originalGetAnimations;
  let originalAnimate;
  let originalStartViewTransition;

  // A stub for the timeline that drives the gesture. The start path only reads
  // its current time, and `animate` is only reached once a running animation
  // exists, which the `getAnimations` stub below never reports.
  function createTimeline() {
    return {
      currentTime: 0,
      animate() {},
    };
  }

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;
    Suspense = React.Suspense;
    ViewTransition = React.ViewTransition;
    useOptimistic = React.useOptimistic;
    startGestureTransition = React.unstable_startGestureTransition;

    container = document.createElement('div');
    document.body.appendChild(container);

    originalGetBoundingClientRect = Element.prototype.getBoundingClientRect;
    originalGetComputedStyle = window.getComputedStyle;
    originalGetAnimations = Element.prototype.getAnimations;
    originalAnimate = Element.prototype.animate;
    originalStartViewTransition = document.startViewTransition;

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

    document.documentElement.style.viewTransitionName = '';

    Element.prototype.getAnimations = function () {
      return [];
    };
    // The gesture's ready callback pauses a blocking animation on the document
    // element after adjusting the running ones, so the mock needs `pause`.
    Element.prototype.animate = function () {
      return {cancel() {}, pause() {}, finished: Promise.resolve()};
    };
    // The gesture clones the root container and moves the clone out of the
    // viewport with a -20000px translate; the clone's measurements add that
    // back. Report the translated position so a clone measures like its
    // original.
    Element.prototype.getBoundingClientRect = function () {
      const offset = container.contains(this) ? 0 : -20000;
      return new DOMRect(offset, offset, 100, 20);
    };
    // jsdom returns '' for these, which would make every element a clipping
    // parent, and the root clone reads the transform shorthands.
    window.getComputedStyle = function () {
      return {
        display: 'block',
        position: 'static',
        overflow: 'visible',
        borderRadius: '0px',
        clipPath: 'none',
        filter: 'none',
        mask: 'none',
        paddingTop: '0px',
        paddingBottom: '0px',
        transform: 'none',
        translate: 'none',
        scale: 'none',
        rotate: 'none',
      };
    };
    document.startViewTransition = function ({update}) {
      update();
      return {
        ready: Promise.resolve(),
        finished: Promise.resolve(),
        skipTransition() {},
      };
    };
  });

  afterEach(() => {
    Element.prototype.getBoundingClientRect = originalGetBoundingClientRect;
    window.getComputedStyle = originalGetComputedStyle;
    Element.prototype.getAnimations = originalGetAnimations;
    Element.prototype.animate = originalAnimate;
    if (originalStartViewTransition) {
      document.startViewTransition = originalStartViewTransition;
    } else {
      delete document.startViewTransition;
    }
    document.body.removeChild(container);
  });

  // @gate enableGestureTransition
  it('restores the name of a nested boundary under a Suspense boundary that stayed visible', async () => {
    let setOptimisticText;

    function App() {
      const [text, setText] = useOptimistic('A');
      setOptimisticText = setText;
      return (
        <Suspense fallback={<div>Loading</div>}>
          <ViewTransition default="none" update="fade">
            <div id="content">{text}</div>
          </ViewTransition>
        </Suspense>
      );
    }

    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(<App />);
    });
    const content = document.getElementById('content');
    expect(content.textContent).toBe('A');

    const timeline = createTimeline();
    let cancelGesture;
    await act(() => {
      cancelGesture = startGestureTransition(timeline, () => {
        setOptimisticText('B');
      });
    });

    // The gesture has started: the destination state was cloned, measured
    // against the current DOM and the names used for that were restored.
    expect(content.textContent).toBe('A');
    expect(content.style.viewTransitionName).toBe('');
    expect(container.style.viewTransitionName).toBe('');

    await act(() => {
      cancelGesture();
    });
    expect(content.textContent).toBe('A');
    expect(content.style.viewTransitionName).toBe('');
  });
});
