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
let Activity;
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

  // Rectangles keyed by element id, so a test can give the destination state
  // of one element (its clone) a different size than the mounted one.
  let rects;
  let cloneRects;
  // The `::view-transition-group(...)` names whose animations were cancelled
  // since the transition started. The root is cancelled by name too.
  let canceledGroups;
  // One entry per started transition, read right after the destination was
  // measured against the current DOM and before anything is restored.
  let transitions;

  // A stub for the timeline that drives the gesture. The start path only reads
  // its current time, and `animate` is only reached once a running animation
  // exists, which the `getAnimations` stub below never reports.
  function createTimeline() {
    return {
      currentTime: 0,
      animate() {},
    };
  }

  function snapshot() {
    const names = {};
    const classes = {};
    container.querySelectorAll('[id]').forEach(element => {
      names[element.id] = element.style.viewTransitionName;
      classes[element.id] = element.style.viewTransitionClass;
    });
    return {
      names,
      classes,
      canceledGroups: canceledGroups.slice(),
      rootCanceled: canceledGroups.indexOf('root') !== -1,
    };
  }

  function lastTransition() {
    expect(transitions.length).toBeGreaterThan(0);
    return transitions[transitions.length - 1];
  }

  function expectRestored() {
    container.querySelectorAll('[id]').forEach(element => {
      expect(element.style.viewTransitionName).toBe('');
      expect(element.style.viewTransitionClass).toBe('');
    });
    expect(container.style.viewTransitionName).toBe('');
    expect(document.documentElement.style.viewTransitionName).toBe('');
  }

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;
    Suspense = React.Suspense;
    Activity = React.Activity;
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

    rects = new Map();
    cloneRects = new Map();
    canceledGroups = [];
    transitions = [];
    document.documentElement.style.viewTransitionName = '';

    Element.prototype.getAnimations = function () {
      return [];
    };
    // The gesture's ready callback pauses a blocking animation on the document
    // element after adjusting the running ones, so the mock needs `pause`.
    Element.prototype.animate = function (keyframes, options) {
      const pseudoElement =
        options !== undefined && typeof options === 'object'
          ? options.pseudoElement
          : undefined;
      if (
        typeof pseudoElement === 'string' &&
        pseudoElement.startsWith('::view-transition-group(')
      ) {
        canceledGroups.push(pseudoElement.slice(24, -1));
      }
      return {cancel() {}, pause() {}, finished: Promise.resolve()};
    };
    // The gesture clones the root container and moves the clone out of the
    // viewport with a -20000px translate; the clone's measurements add that
    // back. Report the translated position so a clone measures like its
    // original unless a test gave the clone its own rectangle.
    Element.prototype.getBoundingClientRect = function () {
      if (container.contains(this)) {
        const rect = rects.get(this.id);
        return rect === undefined ? new DOMRect(0, 0, 100, 20) : rect;
      }
      const rect = cloneRects.get(this.id);
      return rect === undefined
        ? new DOMRect(-20000, -20000, 100, 20)
        : new DOMRect(rect.x - 20000, rect.y - 20000, rect.width, rect.height);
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
      canceledGroups = [];
      update();
      transitions.push(snapshot());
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

  // @gate enableGestureTransition
  it('names through a nested boundary that cannot name and cancels a same-size swap', async () => {
    const onGestureUpdate = jest.fn();
    let setOptimisticText;

    function App() {
      const [text, setText] = useOptimistic('A');
      setOptimisticText = setText;
      return (
        <ViewTransition
          name="outer"
          default="none"
          update="fade"
          onGestureUpdate={onGestureUpdate}>
          <Suspense fallback={<div id="skeleton">Loading</div>}>
            <ViewTransition default="none">
              <div id="content">{text}</div>
            </ViewTransition>
          </Suspense>
        </ViewTransition>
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

    // The outer boundary measured the clone of the content against the mounted
    // content, so it named the content for itself. The nested boundary can't
    // apply any name, so it neither claimed the clone nor stopped the walk.
    // Same size: nothing animates, so that name and the root's were cancelled.
    const after = lastTransition();
    expect(after.canceledGroups).toEqual(['outer', 'root']);
    expect(after.rootCanceled).toBe(true);
    expect(after.names.content).toBe('');
    expect(onGestureUpdate).not.toHaveBeenCalled();
    expectRestored();

    await act(() => {
      cancelGesture();
    });
    expect(content.textContent).toBe('A');
    expectRestored();
  });

  // @gate enableGestureTransition
  it('names through a nested boundary that cannot name and animates a different-size swap', async () => {
    const onGestureUpdate = jest.fn();
    let setOptimisticText;
    // The destination state of the content is taller than the mounted one.
    cloneRects.set('content', new DOMRect(0, 0, 100, 40));

    function App() {
      const [text, setText] = useOptimistic('A');
      setOptimisticText = setText;
      return (
        <ViewTransition
          name="outer"
          default="none"
          update="fade"
          onGestureUpdate={onGestureUpdate}>
          <Suspense fallback={<div id="skeleton">Loading</div>}>
            <ViewTransition default="none">
              <div id="content">{text}</div>
            </ViewTransition>
          </Suspense>
        </ViewTransition>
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

    // The content takes up a different amount of space in the destination
    // state, so the outer boundary animates under its update class and the
    // parent may have relaid out, which keeps the root animating too.
    const after = lastTransition();
    expect(after.names.content).toBe('outer');
    expect(after.classes.content).toBe('fade');
    expect(after.canceledGroups).toEqual([]);
    expect(after.rootCanceled).toBe(false);
    expect(onGestureUpdate).toHaveBeenCalledTimes(1);
    // The names applied through the nested boundary were restored once the
    // animation started.
    expectRestored();

    await act(() => {
      cancelGesture();
    });
    expect(content.textContent).toBe('A');
    expectRestored();
  });

  // @gate enableGestureTransition
  it('does not update the outer boundary when a gesture hides an Activity whose only content is a nested boundary', async () => {
    const onGestureUpdate = jest.fn();
    let setOptimisticMode;

    function App() {
      const [mode, setMode] = useOptimistic('visible');
      setOptimisticMode = setMode;
      return (
        <ViewTransition
          name="outer"
          default="none"
          update="fade"
          onGestureUpdate={onGestureUpdate}>
          <div id="title">Title</div>
          <Activity mode={mode}>
            <ViewTransition name="details">
              <div id="details">Details</div>
            </ViewTransition>
          </Activity>
        </ViewTransition>
      );
    }

    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(<App />);
    });

    const timeline = createTimeline();
    let cancelGesture;
    await act(() => {
      cancelGesture = startGestureTransition(timeline, () => {
        setOptimisticMode('hidden');
      });
    });

    // Hiding the details is the nested boundary's own exit. The outer
    // boundary's instances stayed where they were, so it doesn't animate.
    const after = lastTransition();
    expect(after.canceledGroups).toContain('outer');
    expect(onGestureUpdate).not.toHaveBeenCalled();
    expectRestored();

    await act(() => {
      cancelGesture();
    });
    expectRestored();
  });

  // @gate enableGestureTransition
  it('updates the outer boundary when a gesture hides an Activity with a host directly inside', async () => {
    const onGestureUpdate = jest.fn();
    let setOptimisticMode;

    function App() {
      const [mode, setMode] = useOptimistic('visible');
      setOptimisticMode = setMode;
      return (
        <ViewTransition
          name="outer"
          default="none"
          update="fade"
          onGestureUpdate={onGestureUpdate}>
          <div id="title">Title</div>
          <Activity mode={mode}>
            <div id="details">Details</div>
          </Activity>
        </ViewTransition>
      );
    }

    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(<App />);
    });

    const timeline = createTimeline();
    let cancelGesture;
    await act(() => {
      cancelGesture = startGestureTransition(timeline, () => {
        setOptimisticMode('hidden');
      });
    });

    const after = lastTransition();
    expect(after.names.title).toBe('outer');
    expect(after.canceledGroups).not.toContain('outer');
    expect(onGestureUpdate).toHaveBeenCalledTimes(1);
    expectRestored();

    await act(() => {
      cancelGesture();
    });
    expectRestored();
  });

  // @gate enableGestureTransition
  it('updates the outer boundary when a gesture hides an Activity whose content is in a boundary that cannot name', async () => {
    const onGestureUpdate = jest.fn();
    let setOptimisticMode;

    function App() {
      const [mode, setMode] = useOptimistic('visible');
      setOptimisticMode = setMode;
      return (
        <ViewTransition
          name="outer"
          default="none"
          update="fade"
          onGestureUpdate={onGestureUpdate}>
          <div id="title">Title</div>
          <Activity mode={mode}>
            <ViewTransition default="none">
              <div id="details">Details</div>
            </ViewTransition>
          </Activity>
        </ViewTransition>
      );
    }

    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(<App />);
    });

    const timeline = createTimeline();
    let cancelGesture;
    await act(() => {
      cancelGesture = startGestureTransition(timeline, () => {
        setOptimisticMode('hidden');
      });
    });

    // The nested boundary can't name, so the details are the outer
    // boundary's instances. Hiding them leaves a different set of instances,
    // which is an update of the outer boundary even though the nested
    // boundary owns the mutation.
    const after = lastTransition();
    expect(after.names.title).toBe('outer');
    expect(after.canceledGroups).not.toContain('outer');
    expect(onGestureUpdate).toHaveBeenCalledTimes(1);
    expectRestored();

    await act(() => {
      cancelGesture();
    });
    expectRestored();
  });
});
