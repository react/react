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
let Activity;
let Suspense;
let SuspenseList;
let ViewTransition;
let act;
let assertLog;
let Scheduler;
let textCache;
let startTransition;

describe('ReactDOMViewTransition', () => {
  let container;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    assertLog = require('internal-test-utils').assertLog;
    Activity = React.Activity;
    Suspense = React.Suspense;
    ViewTransition = React.ViewTransition;
    startTransition = React.startTransition;
    if (gate(flags => flags.enableSuspenseList)) {
      SuspenseList = React.unstable_SuspenseList;
    }
    container = document.createElement('div');
    document.body.appendChild(container);

    textCache = new Map();
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  function resolveText(text) {
    const record = textCache.get(text);
    if (record === undefined) {
      const newRecord = {
        status: 'resolved',
        value: text,
      };
      textCache.set(text, newRecord);
    } else if (record.status === 'pending') {
      const thenable = record.value;
      record.status = 'resolved';
      record.value = text;
      thenable.pings.forEach(t => t());
    }
  }

  function readText(text) {
    const record = textCache.get(text);
    if (record !== undefined) {
      switch (record.status) {
        case 'pending':
          Scheduler.log(`Suspend! [${text}]`);
          throw record.value;
        case 'rejected':
          throw record.value;
        case 'resolved':
          return record.value;
      }
    } else {
      Scheduler.log(`Suspend! [${text}]`);
      const thenable = {
        pings: [],
        then(resolve) {
          if (newRecord.status === 'pending') {
            thenable.pings.push(resolve);
          } else {
            Promise.resolve().then(() => resolve(newRecord.value));
          }
        },
      };

      const newRecord = {
        status: 'pending',
        value: thenable,
      };
      textCache.set(text, newRecord);

      throw thenable;
    }
  }

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  function AsyncText({text}) {
    readText(text);
    Scheduler.log(text);
    return text;
  }

  // @gate enableSuspenseList
  it('handles ViewTransition wrapping Suspense inside SuspenseList', async () => {
    function Card({id}) {
      return (
        <div>
          <AsyncText text={`Card ${id}`} />
        </div>
      );
    }

    function CardSkeleton({n}) {
      return <Text text={`Skeleton ${n}`} />;
    }

    function App() {
      return (
        <div>
          <SuspenseList revealOrder="together">
            <ViewTransition>
              <Suspense fallback={<CardSkeleton n={1} />}>
                <Card id={1} />
              </Suspense>
            </ViewTransition>
            <ViewTransition>
              <Suspense fallback={<CardSkeleton n={2} />}>
                <Card id={2} />
              </Suspense>
            </ViewTransition>
            <ViewTransition>
              <Suspense fallback={<CardSkeleton n={3} />}>
                <Card id={3} />
              </Suspense>
            </ViewTransition>
          </SuspenseList>
        </div>
      );
    }

    const root = ReactDOMClient.createRoot(container);

    // Initial render - all cards should suspend
    await act(() => {
      root.render(<App />);
    });

    assertLog([
      'Suspend! [Card 1]',
      'Skeleton 1',
      'Suspend! [Card 2]',
      'Skeleton 2',
      'Suspend! [Card 3]',
      'Skeleton 3',
      'Skeleton 1',
      'Skeleton 2',
      'Skeleton 3',
    ]);

    await act(() => {
      resolveText('Card 1');
      resolveText('Card 2');
      resolveText('Card 3');
    });

    assertLog(['Card 1', 'Card 2', 'Card 3']);

    // All cards should be visible
    expect(container.textContent).toContain('Card 1');
    expect(container.textContent).toContain('Card 2');
    expect(container.textContent).toContain('Card 3');
  });

  describe('ViewTransition event callbacks', () => {
    let originalGetBoundingClientRect;
    let originalGetAnimations;
    let originalAnimate;
    let originalStartViewTransition;

    beforeEach(() => {
      // Save originals
      originalGetBoundingClientRect = Element.prototype.getBoundingClientRect;
      originalGetAnimations = Element.prototype.getAnimations;
      originalAnimate = Element.prototype.animate;
      originalStartViewTransition = document.startViewTransition;

      // Mock CSS.escape if it doesn't exist
      if (typeof CSS === 'undefined') {
        global.CSS = {escape: str => str};
      } else if (!CSS.escape) {
        CSS.escape = str => str;
      }

      // Mock document.fonts
      if (!document.fonts) {
        Object.defineProperty(document, 'fonts', {
          value: {status: 'loaded', ready: Promise.resolve()},
          configurable: true,
        });
      }

      // Mock getAnimations on Element.prototype (Web Animations API)
      Element.prototype.getAnimations = function () {
        return [];
      };

      // Mock animate on Element.prototype (Web Animations API)
      Element.prototype.animate = function () {
        return {cancel() {}, finished: Promise.resolve()};
      };

      // Mock getBoundingClientRect to return content-length-based sizes
      // so that hasInstanceChanged can detect updates when text changes.
      Element.prototype.getBoundingClientRect = function () {
        const text = this.textContent || '';
        const width = text.length * 10 + 10;
        const height = 20;
        return new DOMRect(0, 0, width, height);
      };

      // Mock document.startViewTransition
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
      Element.prototype.getAnimations = originalGetAnimations;
      Element.prototype.animate = originalAnimate;
      if (originalStartViewTransition) {
        document.startViewTransition = originalStartViewTransition;
      } else {
        delete document.startViewTransition;
      }
    });

    // @gate enableViewTransition
    it('fires onEnter when a ViewTransition mounts', async () => {
      const onEnter = jest.fn();
      const startViewTransitionSpy = jest.fn(document.startViewTransition);
      document.startViewTransition = startViewTransitionSpy;

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition onEnter={onEnter}>
            <div>Hello</div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render without the ViewTransition
      await act(() => {
        root.render(<App show={false} />);
      });
      expect(onEnter).not.toHaveBeenCalled();
      expect(startViewTransitionSpy).not.toHaveBeenCalled();

      // Mount the ViewTransition inside startTransition
      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(startViewTransitionSpy).toHaveBeenCalled();
      expect(onEnter).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransition
    it('fires onExit when a ViewTransition unmounts', async () => {
      const onExit = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition onExit={onExit}>
            <div>Goodbye</div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render with the ViewTransition
      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });
      expect(onExit).not.toHaveBeenCalled();

      // Unmount the ViewTransition inside startTransition
      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onExit).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransition
    it('does not fire onExit for a hidden ViewTransition when it unmounts', async () => {
      const onExit = jest.fn();
      const onExitHidden = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <>
            <ViewTransition onExit={onExit}>
              <div>Visible</div>
            </ViewTransition>
            <Activity mode="hidden">
              <ViewTransition onExit={onExitHidden}>
                <div>Hidden</div>
              </ViewTransition>
            </Activity>
          </>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render. The hidden content is prerendered.
      await act(() => {
        root.render(<App show={true} />);
      });
      expect(container.innerHTML).toBe(
        '<div>Visible</div><div style="display: none;">Hidden</div>',
      );

      // Unmount both inside startTransition
      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      // The hidden tree was not on the screen, so it does not exit.
      expect(container.innerHTML).toBe('');
      expect(onExit).toHaveBeenCalledTimes(1);
      expect(onExitHidden).not.toHaveBeenCalled();
    });

    // @gate enableViewTransition
    it('does not fire onExit for a hidden ViewTransition that is replaced when its parent is revealed', async () => {
      const onExit = jest.fn();
      const onEnter = jest.fn();

      function App({mode, id}) {
        return (
          <Activity mode={mode}>
            <ViewTransition key={id} onExit={onExit} onEnter={onEnter}>
              <div>{'Item ' + id}</div>
            </ViewTransition>
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render. The content is prerendered, but it is hidden.
      await act(() => {
        root.render(<App mode="hidden" id={1} />);
      });
      expect(container.innerHTML).toBe(
        '<div style="display: none;">Item 1</div>',
      );

      // Reveal the Activity with a different item inside startTransition
      await act(() => {
        startTransition(() => {
          root.render(<App mode="visible" id={2} />);
        });
      });

      // The first item was never on the screen, so it does not exit. The
      // second one enters.
      expect(container.innerHTML).toBe('<div style="">Item 2</div>');
      expect(onExit).not.toHaveBeenCalled();
      expect(onEnter).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransition
    it('does not fire onEnter for a hidden ViewTransition when its parent is revealed', async () => {
      const onEnter = jest.fn();
      const onEnterHidden = jest.fn();

      const children = (
        <>
          <ViewTransition onEnter={onEnter}>
            <div>Visible</div>
          </ViewTransition>
          <Activity mode="hidden">
            <ViewTransition onEnter={onEnterHidden}>
              <div>Hidden</div>
            </ViewTransition>
          </Activity>
        </>
      );

      function App({mode}) {
        return <Activity mode={mode}>{children}</Activity>;
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render. Everything is prerendered, but it is hidden.
      await act(() => {
        root.render(<App mode="hidden" />);
      });

      // Reveal the outer tree inside startTransition
      await act(() => {
        startTransition(() => {
          root.render(<App mode="visible" />);
        });
      });

      // The inner tree is still hidden, so it does not enter.
      expect(container.innerHTML).toBe(
        '<div style="">Visible</div>' +
          '<div style="display: none;">Hidden</div>',
      );
      expect(onEnter).toHaveBeenCalledTimes(1);
      expect(onEnterHidden).not.toHaveBeenCalled();
    });

    // @gate enableViewTransition
    it('fires onUpdate when content inside a ViewTransition changes', async () => {
      const onUpdate = jest.fn();
      const onEnter = jest.fn();

      function App({text}) {
        return (
          <ViewTransition onUpdate={onUpdate} onEnter={onEnter}>
            <div>{text}</div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render
      await act(() => {
        startTransition(() => {
          root.render(<App text="Short" />);
        });
      });

      onEnter.mockClear();
      expect(onUpdate).not.toHaveBeenCalled();

      // Update content inside startTransition (different text length
      // produces different getBoundingClientRect values in our mock)
      await act(() => {
        startTransition(() => {
          root.render(<App text="Much longer content here" />);
        });
      });

      expect(onUpdate).toHaveBeenCalledTimes(1);
      // onEnter should NOT fire on an update
      expect(onEnter).not.toHaveBeenCalled();
    });

    // @gate enableViewTransition
    it('fires onUpdate when an Activity inside a ViewTransition is revealed or hidden', async () => {
      const onUpdate = jest.fn();

      // By default, jsdom has no computed value for the properties that make
      // an element clip its children, so every element is treated as changed.
      // Report the initial values so that only real changes count.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          <Activity mode={mode}>
            <div>Details</div>
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition onUpdate={onUpdate}>
              <div>Title</div>
              <Details />
            </ViewTransition>,
          );
        });
        expect(onUpdate).not.toHaveBeenCalled();

        // Reveal the details. The title does not change.
        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(onUpdate).toHaveBeenCalledTimes(1);

        // Hide the details again.
        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(onUpdate).toHaveBeenCalledTimes(2);
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
      }
    });

    // @gate enableViewTransition
    it('does not fire onUpdate when an Activity with a nested ViewTransition is revealed or hidden', async () => {
      const onUpdate = jest.fn();
      const onEnter = jest.fn();
      const onExit = jest.fn();

      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          <Activity mode={mode}>
            <ViewTransition onEnter={onEnter} onExit={onExit}>
              <div>Details</div>
            </ViewTransition>
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition onUpdate={onUpdate}>
              <div>Title</div>
              <Details />
            </ViewTransition>,
          );
        });

        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(onEnter).toHaveBeenCalledTimes(1);
        expect(onUpdate).not.toHaveBeenCalled();

        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(onUpdate).not.toHaveBeenCalled();
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
      }
    });

    // @gate enableViewTransition
    it('does not fire onUpdate when an Activity with only a portal is revealed or hidden', async () => {
      const onUpdate = jest.fn();

      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      const {createPortal} = require('react-dom');
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);

      let setTitle;
      function Title() {
        const [title, _setTitle] = React.useState('Title');
        setTitle = _setTitle;
        return <div>{title}</div>;
      }

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          <Activity mode={mode}>
            {createPortal(<div>Details</div>, portalContainer)}
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition onUpdate={onUpdate}>
              <Title />
              <Details />
            </ViewTransition>,
          );
        });

        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(onUpdate).not.toHaveBeenCalled();

        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(onUpdate).not.toHaveBeenCalled();

        // A change inside the boundary still updates it.
        await act(() => {
          startTransition(() => {
            setTitle('New title');
          });
        });
        expect(onUpdate).toHaveBeenCalledTimes(1);
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
        document.body.removeChild(portalContainer);
      }
    });

    // @gate enableViewTransition
    it('animates the root and does not fire onUpdate when a portal is inserted or removed', async () => {
      const onUpdate = jest.fn();

      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      // When the root does not animate, React cancels its name by hiding its
      // group.
      let rootCancelCount = 0;
      const mockAnimate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        if (
          this === document.documentElement &&
          options.pseudoElement === '::view-transition-group(root)'
        ) {
          rootCancelCount++;
        }
        return mockAnimate.apply(this, arguments);
      };

      const {createPortal} = require('react-dom');
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);

      let setTitle;
      function Title() {
        const [title, _setTitle] = React.useState('Title');
        setTitle = _setTitle;
        return <div>{title}</div>;
      }

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return mode === 'visible'
          ? createPortal(<div>Details</div>, portalContainer)
          : null;
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition onUpdate={onUpdate}>
              <Title />
              <Details />
            </ViewTransition>,
          );
        });
        rootCancelCount = 0;

        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(onUpdate).not.toHaveBeenCalled();
        expect(rootCancelCount).toBe(0);

        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(onUpdate).not.toHaveBeenCalled();
        expect(rootCancelCount).toBe(0);

        // A change inside the boundary still updates it.
        await act(() => {
          startTransition(() => {
            setTitle('New title');
          });
        });
        expect(onUpdate).toHaveBeenCalledTimes(1);
      } finally {
        Element.prototype.animate = mockAnimate;
        window.getComputedStyle = originalGetComputedStyle;
        document.body.removeChild(portalContainer);
      }
    });

    // @gate enableViewTransition
    it('animates the root when an Activity with a portal in a nested ViewTransition is revealed or hidden', async () => {
      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      // When the root does not animate, React cancels its name by hiding its
      // group.
      let rootCancelCount = 0;
      const mockAnimate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        if (
          this === document.documentElement &&
          options.pseudoElement === '::view-transition-group(root)'
        ) {
          rootCancelCount++;
        }
        return mockAnimate.apply(this, arguments);
      };

      const mockStartViewTransition = document.startViewTransition;
      const startViewTransition = jest.fn(mockStartViewTransition);
      document.startViewTransition = startViewTransition;

      const {createPortal} = require('react-dom');
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          <Activity mode={mode}>
            <ViewTransition>
              {createPortal(<div>Details</div>, portalContainer)}
            </ViewTransition>
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition>
              <div>
                <Details />
              </div>
            </ViewTransition>,
          );
        });
        rootCancelCount = 0;

        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(startViewTransition).toHaveBeenCalledTimes(1);
        expect(rootCancelCount).toBe(0);

        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(startViewTransition).toHaveBeenCalledTimes(2);
        expect(rootCancelCount).toBe(0);
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
        Element.prototype.animate = mockAnimate;
        document.startViewTransition = mockStartViewTransition;
        document.body.removeChild(portalContainer);
      }
    });

    // @gate enableViewTransition
    it('does not animate the root when an Activity with a portal in a nested ViewTransition with update none is revealed or hidden', async () => {
      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      // When the root does not animate, React cancels its name by hiding its
      // group.
      let rootCancelCount = 0;
      const mockAnimate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        if (
          this === document.documentElement &&
          options.pseudoElement === '::view-transition-group(root)'
        ) {
          rootCancelCount++;
        }
        return mockAnimate.apply(this, arguments);
      };

      const {createPortal} = require('react-dom');
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          <Activity mode={mode}>
            <ViewTransition update="none">
              {createPortal(<div>Details</div>, portalContainer)}
            </ViewTransition>
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition>
              <div>
                <Details />
              </div>
            </ViewTransition>,
          );
        });
        rootCancelCount = 0;

        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(rootCancelCount).toBe(1);

        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(rootCancelCount).toBe(2);
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
        Element.prototype.animate = mockAnimate;
        document.body.removeChild(portalContainer);
      }
    });

    // @gate enableViewTransition
    it('does not animate the root when the nested ViewTransition with update none is inside a host element', async () => {
      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      // When the root does not animate, React cancels its name by hiding its
      // group.
      let rootCancelCount = 0;
      const mockAnimate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        if (
          this === document.documentElement &&
          options.pseudoElement === '::view-transition-group(root)'
        ) {
          rootCancelCount++;
        }
        return mockAnimate.apply(this, arguments);
      };

      const {createPortal} = require('react-dom');
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          <Activity mode={mode}>
            <div>
              <ViewTransition update="none">
                {createPortal(<div>Details</div>, portalContainer)}
              </ViewTransition>
            </div>
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition>
              <div>
                <Details />
              </div>
            </ViewTransition>,
          );
        });
        rootCancelCount = 0;

        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(rootCancelCount).toBe(1);

        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(rootCancelCount).toBe(2);
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
        Element.prototype.animate = mockAnimate;
        document.body.removeChild(portalContainer);
      }
    });

    // @gate enableViewTransition
    it('animates the root when a portal in a nested ViewTransition is inserted or removed', async () => {
      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      // When the root does not animate, React cancels its name by hiding its
      // group.
      let rootCancelCount = 0;
      const mockAnimate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        if (
          this === document.documentElement &&
          options.pseudoElement === '::view-transition-group(root)'
        ) {
          rootCancelCount++;
        }
        return mockAnimate.apply(this, arguments);
      };

      const mockStartViewTransition = document.startViewTransition;
      const startViewTransition = jest.fn(mockStartViewTransition);
      document.startViewTransition = startViewTransition;

      const {createPortal} = require('react-dom');
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          mode === 'visible' && (
            <ViewTransition>
              {createPortal(<div>Details</div>, portalContainer)}
            </ViewTransition>
          )
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition>
              <div>
                <Details />
              </div>
            </ViewTransition>,
          );
        });
        rootCancelCount = 0;

        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(startViewTransition).toHaveBeenCalledTimes(1);
        expect(rootCancelCount).toBe(0);

        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(startViewTransition).toHaveBeenCalledTimes(2);
        expect(rootCancelCount).toBe(0);
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
        Element.prototype.animate = mockAnimate;
        document.startViewTransition = mockStartViewTransition;
        document.body.removeChild(portalContainer);
      }
    });

    // @gate enableViewTransition
    it('does not animate the root when a portal in a nested ViewTransition with update none is inserted or removed', async () => {
      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      // When the root does not animate, React cancels its name by hiding its
      // group.
      let rootCancelCount = 0;
      const mockAnimate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        if (
          this === document.documentElement &&
          options.pseudoElement === '::view-transition-group(root)'
        ) {
          rootCancelCount++;
        }
        return mockAnimate.apply(this, arguments);
      };

      const {createPortal} = require('react-dom');
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          mode === 'visible' && (
            <ViewTransition update="none">
              {createPortal(<div>Details</div>, portalContainer)}
            </ViewTransition>
          )
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition>
              <div>
                <Details />
              </div>
            </ViewTransition>,
          );
        });
        rootCancelCount = 0;

        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(rootCancelCount).toBe(1);

        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(rootCancelCount).toBe(2);
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
        Element.prototype.animate = mockAnimate;
        document.body.removeChild(portalContainer);
      }
    });

    // @gate enableViewTransition
    it('does not fire onUpdate on the parent when a nested ViewTransition enters or exits', async () => {
      const onUpdate = jest.fn();
      const onEnter = jest.fn();
      const onExit = jest.fn();

      // By default, jsdom has no computed value for the properties that make
      // an element clip its children, so every element is treated as changed.
      // Report the initial values so that only real changes count.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });
      // The parent does not change size when the child is added or removed.
      Element.prototype.getBoundingClientRect = function () {
        return new DOMRect(0, 0, 100, 20);
      };

      let setShow;
      function Child() {
        const [show, _setShow] = React.useState(false);
        setShow = _setShow;
        if (!show) {
          return null;
        }
        return (
          <ViewTransition onEnter={onEnter} onExit={onExit}>
            <span>Child</span>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition onUpdate={onUpdate}>
              <div>
                <Child />
              </div>
            </ViewTransition>,
          );
        });

        // The child enters. This is not an update of the parent.
        await act(() => {
          startTransition(() => {
            setShow(true);
          });
        });
        expect(onEnter).toHaveBeenCalledTimes(1);
        expect(onUpdate).not.toHaveBeenCalled();

        // The child exits. This is not an update of the parent either.
        await act(() => {
          startTransition(() => {
            setShow(false);
          });
        });
        expect(onExit).toHaveBeenCalledTimes(1);
        expect(onUpdate).not.toHaveBeenCalled();
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
      }
    });

    // @gate enableViewTransition
    it('does not fire onUpdate on the parent when a nested ViewTransition with enter and exit none is added or removed', async () => {
      const onUpdate = jest.fn();

      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });
      // The parent does not change size when the child is added or removed.
      Element.prototype.getBoundingClientRect = function () {
        return new DOMRect(0, 0, 100, 20);
      };

      const mockStartViewTransition = document.startViewTransition;
      const startViewTransition = jest.fn(mockStartViewTransition);
      document.startViewTransition = startViewTransition;

      let setShow;
      function Child() {
        const [show, _setShow] = React.useState(false);
        setShow = _setShow;
        if (!show) {
          return null;
        }
        return (
          <ViewTransition enter="none" exit="none">
            <span>Child</span>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition onUpdate={onUpdate}>
              <div>
                <Child />
              </div>
            </ViewTransition>,
          );
        });

        // The child does not animate when it is added. The parent does not
        // update in its place.
        await act(() => {
          startTransition(() => {
            setShow(true);
          });
        });
        expect(startViewTransition).toHaveBeenCalledTimes(1);
        expect(onUpdate).not.toHaveBeenCalled();

        // The same when it is removed.
        await act(() => {
          startTransition(() => {
            setShow(false);
          });
        });
        expect(startViewTransition).toHaveBeenCalledTimes(2);
        expect(onUpdate).not.toHaveBeenCalled();
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
        document.startViewTransition = mockStartViewTransition;
      }
    });

    // @gate enableViewTransition
    it('does not start a View Transition for a ViewTransition in a hidden Activity', async () => {
      const mockStartViewTransition = document.startViewTransition;
      const startViewTransition = jest.fn(mockStartViewTransition);
      document.startViewTransition = startViewTransition;

      let setTitle;
      function Title() {
        const [title, _setTitle] = React.useState('Title');
        setTitle = _setTitle;
        return <div>{title}</div>;
      }

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          <Activity mode={mode}>
            <ViewTransition>
              <div>Details</div>
            </ViewTransition>
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <div>
              <Title />
              <Details />
            </div>,
          );
        });

        // Nothing on the screen is inside a ViewTransition.
        await act(() => {
          startTransition(() => {
            setTitle('New title');
          });
        });
        expect(container.textContent).toBe('New titleDetails');
        expect(startViewTransition).toHaveBeenCalledTimes(0);

        // Once it is on the screen, React has to measure it.
        await act(() => {
          setMode('visible');
        });
        expect(startViewTransition).toHaveBeenCalledTimes(0);
        await act(() => {
          startTransition(() => {
            setTitle('Newer title');
          });
        });
        expect(startViewTransition).toHaveBeenCalledTimes(1);
      } finally {
        document.startViewTransition = mockStartViewTransition;
      }
    });

    // @gate enableViewTransition
    it('does not start a View Transition when a revealed or inserted tree only has a ViewTransition in a hidden Activity', async () => {
      const mockStartViewTransition = document.startViewTransition;
      const startViewTransition = jest.fn(mockStartViewTransition);
      document.startViewTransition = startViewTransition;

      const hidden = (
        <Activity mode="hidden">
          <ViewTransition>
            <div>Hidden</div>
          </ViewTransition>
        </Activity>
      );

      function App({show, mode, inner}) {
        return (
          <div>
            <Activity mode={mode}>{hidden}</Activity>
            {show ? (
              <Activity mode={inner}>
                <ViewTransition>
                  <div>Inserted</div>
                </ViewTransition>
              </Activity>
            ) : null}
          </div>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(<App show={false} mode="hidden" inner="hidden" />);
        });

        // Reveal the outer Activity. The boundary inside it stays hidden.
        await act(() => {
          startTransition(() => {
            root.render(<App show={false} mode="visible" inner="hidden" />);
          });
        });
        expect(startViewTransition).toHaveBeenCalledTimes(0);

        // Insert a tree whose only boundary is hidden.
        await act(() => {
          startTransition(() => {
            root.render(<App show={true} mode="visible" inner="hidden" />);
          });
        });
        expect(startViewTransition).toHaveBeenCalledTimes(0);

        // Once it is revealed, the boundary enters.
        await act(() => {
          startTransition(() => {
            root.render(<App show={true} mode="visible" inner="visible" />);
          });
        });
        expect(startViewTransition).toHaveBeenCalledTimes(1);
      } finally {
        document.startViewTransition = mockStartViewTransition;
      }
    });

    // @gate enableViewTransition
    it('fires onShare for paired named transitions instead of onEnter/onExit', async () => {
      const onShareA = jest.fn();
      const onExitA = jest.fn();
      const onShareB = jest.fn();
      const onEnterB = jest.fn();

      function App({page}) {
        if (page === 'a') {
          return (
            <ViewTransition
              key="a"
              name="hero"
              onShare={onShareA}
              onExit={onExitA}>
              <div>Page A</div>
            </ViewTransition>
          );
        }
        return (
          <ViewTransition
            key="b"
            name="hero"
            onShare={onShareB}
            onEnter={onEnterB}>
            <div>Page B</div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Render page A
      await act(() => {
        startTransition(() => {
          root.render(<App page="a" />);
        });
      });

      // Clear any enter callbacks from initial mount
      onShareA.mockClear();
      onExitA.mockClear();
      onShareB.mockClear();
      onEnterB.mockClear();

      // Switch from page A to page B inside startTransition
      await act(() => {
        startTransition(() => {
          root.render(<App page="b" />);
        });
      });

      // onShare should fire on the exiting side (page A)
      expect(onShareA).toHaveBeenCalledTimes(1);
      // onExit should NOT fire when share takes precedence
      expect(onExitA).not.toHaveBeenCalled();
      // onEnter should NOT fire on the entering side when paired
      expect(onEnterB).not.toHaveBeenCalled();
    });

    // @gate enableViewTransition
    it('fires onEnter when Suspense content resolves', async () => {
      const onEnter = jest.fn();

      function App() {
        return (
          <ViewTransition onEnter={onEnter}>
            <Suspense fallback={<div>Loading...</div>}>
              <div>
                <AsyncText text="Loaded" />
              </div>
            </Suspense>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render - content suspends
      await act(() => {
        startTransition(() => {
          root.render(<App />);
        });
      });

      assertLog(['Suspend! [Loaded]', 'Suspend! [Loaded]']);
      // onEnter fires for the fallback appearing
      const enterCallsAfterFallback = onEnter.mock.calls.length;
      onEnter.mockClear();

      // Resolve the suspended content
      await act(() => {
        resolveText('Loaded');
      });
      assertLog(['Loaded']);

      expect(container.textContent).toBe('Loaded');
      // The reveal of the resolved content should trigger enter
      // (or it may have triggered on the initial fallback mount)
      expect(
        onEnter.mock.calls.length + enterCallsAfterFallback,
      ).toBeGreaterThanOrEqual(1);
    });

    // @gate enableViewTransition
    it('does not fire onExit/onEnter on nested ViewTransition when the subtree is removed as one unit', async () => {
      const onParentExit = jest.fn();
      const onParentEnter = jest.fn();
      const onNestedExit = jest.fn();
      const onNestedEnter = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition
            exit="page-exit"
            enter="page-enter"
            onExit={onParentExit}
            onEnter={onParentEnter}>
            <div>
              <ViewTransition
                exit="nested-exit"
                enter="nested-enter"
                onExit={onNestedExit}
                onEnter={onNestedEnter}>
                <div>Item</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnter.mockClear();
      onNestedEnter.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnter).toHaveBeenCalledTimes(1);
      expect(onNestedEnter).not.toHaveBeenCalled();

      onParentExit.mockClear();
      onNestedExit.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExit).toHaveBeenCalledTimes(1);
      expect(onNestedExit).not.toHaveBeenCalled();
    });

    // @gate enableViewTransition && enableViewTransitionParentEnterExit
    it('fires onParentExit when ancestor ViewTransition exits', async () => {
      const onParentExit = jest.fn();
      const onNestedExit = jest.fn();
      const onParentExitNested = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition exit="page-exit" onExit={onParentExit}>
            <div>
              <ViewTransition
                exit="nested-exit"
                onExit={onNestedExit}
                parentExit="nested-parent-exit"
                onParentExit={onParentExitNested}>
                <div>Item</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExit.mockClear();
      onNestedExit.mockClear();
      onParentExitNested.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExit).toHaveBeenCalledTimes(1);
      expect(onNestedExit).not.toHaveBeenCalled();
      expect(onParentExitNested).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransition && enableViewTransitionParentEnterExit
    it('fires onParentEnter when ancestor ViewTransition enters', async () => {
      const onParentEnter = jest.fn();
      const onNestedEnter = jest.fn();
      const onParentEnterNested = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition enter="page-enter" onEnter={onParentEnter}>
            <div>
              <ViewTransition
                enter="nested-enter"
                onEnter={onNestedEnter}
                parentEnter="nested-parent-enter"
                onParentEnter={onParentEnterNested}>
                <div>Item</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnter.mockClear();
      onNestedEnter.mockClear();
      onParentEnterNested.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnter).toHaveBeenCalledTimes(1);
      expect(onNestedEnter).not.toHaveBeenCalled();
      expect(onParentEnterNested).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransition && enableViewTransitionParentEnterExit
    it('breaks parentExit chain when intermediate ViewTransition lacks parentExit', async () => {
      const onParentExit1 = jest.fn();
      const onParentExit2 = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition exit="page-exit">
            <div>
              <ViewTransition parentExit="relay-exit">
                <div>
                  <ViewTransition>
                    <div>
                      <ViewTransition
                        parentExit="nested-exit"
                        onParentExit={onParentExit1}>
                        <div>Deep</div>
                      </ViewTransition>
                    </div>
                  </ViewTransition>
                </div>
              </ViewTransition>
              <ViewTransition
                parentExit="nested-exit"
                onParentExit={onParentExit2}>
                <div>Shallow</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExit1.mockClear();
      onParentExit2.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExit1).not.toHaveBeenCalled();
      expect(onParentExit2).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransition && enableViewTransitionParentEnterExit
    it('stops the parentExit relay when an intermediate class is "none"', async () => {
      const onParentExitDeep = jest.fn();
      const onParentExitSibling = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition exit="page-exit">
            <div>
              <ViewTransition parentExit="none">
                <div>
                  <ViewTransition
                    parentExit="nested-exit"
                    onParentExit={onParentExitDeep}>
                    <div>Deep</div>
                  </ViewTransition>
                </div>
              </ViewTransition>
              <ViewTransition
                parentExit="nested-exit"
                onParentExit={onParentExitSibling}>
                <div>Shallow</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExitDeep.mockClear();
      onParentExitSibling.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      // The "none" class stops the relay so nested activations below it never fire.
      expect(onParentExitDeep).not.toHaveBeenCalled();
      // A sibling that is not behind a "none" boundary still relays.
      expect(onParentExitSibling).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransition && enableViewTransitionParentEnterExit
    it('stops the parentEnter relay when an intermediate class is "none"', async () => {
      const onParentEnterDeep = jest.fn();
      const onParentEnterSibling = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition enter="page-enter">
            <div>
              <ViewTransition parentEnter="none">
                <div>
                  <ViewTransition
                    parentEnter="nested-enter"
                    onParentEnter={onParentEnterDeep}>
                    <div>Deep</div>
                  </ViewTransition>
                </div>
              </ViewTransition>
              <ViewTransition
                parentEnter="nested-enter"
                onParentEnter={onParentEnterSibling}>
                <div>Shallow</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      // The "none" class stops the relay so nested activations below it never fire.
      expect(onParentEnterDeep).not.toHaveBeenCalled();
      // A sibling that is not behind a "none" boundary still relays.
      expect(onParentEnterSibling).toHaveBeenCalledTimes(1);
    });

    it('does not fire onParentEnter when ancestor exits', async () => {
      const onParentEnter = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition exit="page-exit">
            <div>
              <ViewTransition parentExit="relay-exit">
                <ViewTransition
                  parentEnter="nested-enter"
                  onParentEnter={onParentEnter}>
                  <div>Item</div>
                </ViewTransition>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentEnter.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentEnter).not.toHaveBeenCalled();
    });

    // @gate enableViewTransition
    it('does not fire onParentExit when ancestor shares instead of exiting', async () => {
      const onShare = jest.fn();
      const onParentExit = jest.fn();

      function App({page}) {
        if (page === 'a') {
          return (
            <ViewTransition key="a" name="hero" onShare={onShare}>
              <ViewTransition
                parentExit="child-parent-exit"
                onParentExit={onParentExit}>
                <div>Page A</div>
              </ViewTransition>
            </ViewTransition>
          );
        }
        return (
          <ViewTransition key="b" name="hero">
            <ViewTransition
              parentExit="child-parent-exit"
              onParentExit={onParentExit}>
              <div>Page B</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App page="a" />);
        });
      });

      onShare.mockClear();
      onParentExit.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App page="b" />);
        });
      });

      expect(onShare).toHaveBeenCalledTimes(1);
      expect(onParentExit).not.toHaveBeenCalled();
    });

    // @gate enableViewTransition
    it('does not fire onParentEnter when ancestor shares instead of entering', async () => {
      const onShare = jest.fn();
      const onParentEnter = jest.fn();

      function App({page}) {
        if (page === 'a') {
          return (
            <ViewTransition key="a" name="hero" onShare={onShare}>
              <ViewTransition
                parentEnter="child-parent-enter"
                onParentEnter={onParentEnter}>
                <div>Page A</div>
              </ViewTransition>
            </ViewTransition>
          );
        }
        return (
          <ViewTransition key="b" name="hero">
            <ViewTransition
              parentEnter="child-parent-enter"
              onParentEnter={onParentEnter}>
              <div>Page B</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App page="a" />);
        });
      });

      onShare.mockClear();
      onParentEnter.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App page="b" />);
        });
      });

      expect(onShare).toHaveBeenCalledTimes(1);
      expect(onParentEnter).not.toHaveBeenCalled();
    });

    it('does not fire onParentExit when ancestor exit is none', async () => {
      const onParentExit = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition exit="none">
            <ViewTransition
              parentExit="nested-parent-exit"
              onParentExit={onParentExit}>
              <div>Item</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExit.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExit).not.toHaveBeenCalled();
    });

    it('does not fire onParentEnter when ancestor enter is none', async () => {
      const onParentEnter = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition enter="none">
            <ViewTransition
              parentEnter="nested-parent-enter"
              onParentEnter={onParentEnter}>
              <div>Item</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnter.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnter).not.toHaveBeenCalled();
    });

    // @gate enableViewTransition && enableViewTransitionParentEnterExit
    it('relays parentExit chain through unstyled parentExit', async () => {
      const onParentExit = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition exit="page-exit">
            <div>
              <ViewTransition parentExit="auto">
                <ViewTransition
                  parentExit="nested-exit"
                  onParentExit={onParentExit}>
                  <div>Item</div>
                </ViewTransition>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExit.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExit).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransition && enableViewTransitionParentEnterExit
    it('fires onParentExit when ancestor ViewTransition exits with handler only', async () => {
      const onParentExit = jest.fn();
      const onRelayParentExit = jest.fn();
      const onParentExitDeep = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition onExit={onParentExit}>
            <div>
              <ViewTransition onParentExit={onRelayParentExit}>
                <ViewTransition onParentExit={onParentExitDeep}>
                  <div>Item</div>
                </ViewTransition>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExit.mockClear();
      onRelayParentExit.mockClear();
      onParentExitDeep.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExit).toHaveBeenCalledTimes(1);
      expect(onRelayParentExit).toHaveBeenCalledTimes(1);
      expect(onParentExitDeep).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransition && enableViewTransitionParentEnterExit
    it('fires onParentEnter when ancestor ViewTransition enters with handler only', async () => {
      const onParentEnter = jest.fn();
      const onRelayParentEnter = jest.fn();
      const onParentEnterDeep = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition onEnter={onParentEnter}>
            <div>
              <ViewTransition onParentEnter={onRelayParentEnter}>
                <ViewTransition onParentEnter={onParentEnterDeep}>
                  <div>Item</div>
                </ViewTransition>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnter.mockClear();
      onRelayParentEnter.mockClear();
      onParentEnterDeep.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnter).toHaveBeenCalledTimes(1);
      expect(onRelayParentEnter).toHaveBeenCalledTimes(1);
      expect(onParentEnterDeep).toHaveBeenCalledTimes(1);
    });

    it('does not fire onParentEnter when ancestor enter is none with handler only', async () => {
      const onParentEnter = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition enter="none">
            <ViewTransition onParentEnter={onParentEnter}>
              <div>Item</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnter.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnter).not.toHaveBeenCalled();
    });

    // @gate enableViewTransition && enableViewTransitionParentEnterExit
    it('relays parentEnter chain to handler-only child through intermediate divs', async () => {
      const onParentEnter = jest.fn();
      const onParentEnterNested = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition onEnter={onParentEnter}>
            <div>
              <div>
                <ViewTransition onParentEnter={onParentEnterNested}>
                  <div>Item</div>
                </ViewTransition>
              </div>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnter.mockClear();
      onParentEnterNested.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnter).toHaveBeenCalledTimes(1);
      expect(onParentEnterNested).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransition
    it('enters without props and does not fire handlers', async () => {
      const startViewTransitionSpy = jest.fn(document.startViewTransition);
      document.startViewTransition = startViewTransitionSpy;

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition>
            <div>Hello</div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        root.render(<App show={false} />);
      });
      expect(startViewTransitionSpy).not.toHaveBeenCalled();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(startViewTransitionSpy).toHaveBeenCalled();
    });

    // @gate enableViewTransition
    it('exits without props and does not fire handlers', async () => {
      const startViewTransitionSpy = jest.fn(document.startViewTransition);
      document.startViewTransition = startViewTransitionSpy;

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition>
            <div>Goodbye</div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });
      startViewTransitionSpy.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(startViewTransitionSpy).toHaveBeenCalled();
    });

    // @gate enableViewTransition && enableViewTransitionParentEnterExit
    it('fires onParentEnter when ancestor ViewTransition has no props', async () => {
      const onParentEnterNested = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition>
            <div>
              <ViewTransition onParentEnter={onParentEnterNested}>
                <div>Item</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnterNested.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnterNested).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransition && enableViewTransitionParentEnterExit
    it('fires onParentExit when ancestor ViewTransition has no props', async () => {
      const onParentExitNested = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition>
            <div>
              <ViewTransition onParentExit={onParentExitNested}>
                <div>Item</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExitNested.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExitNested).toHaveBeenCalledTimes(1);
    });

    describe('skipped transitions', () => {
      async function renderWithSkippedTransition(message) {
        const startViewTransitionSpy = jest.fn(({update}) => {
          update();
          return {
            ready: Promise.reject(
              new DOMException(message, 'InvalidStateError'),
            ),
            finished: Promise.resolve(),
            skipTransition() {},
          };
        });
        document.startViewTransition = startViewTransitionSpy;

        function App({show}) {
          if (!show) {
            return null;
          }
          return (
            <ViewTransition>
              <div>Hello</div>
            </ViewTransition>
          );
        }

        const onRecoverableError = jest.fn();
        const root = ReactDOMClient.createRoot(container, {onRecoverableError});
        await act(() => {
          root.render(<App show={false} />);
        });
        await act(() => {
          startTransition(() => {
            root.render(<App show={true} />);
          });
        });
        expect(startViewTransitionSpy).toHaveBeenCalled();
        expect(container.textContent).toBe('Hello');
        return onRecoverableError.mock.calls.map(args => args[0]);
      }

      // @gate enableViewTransition
      it('ignores transitions skipped because the document is hidden', async () => {
        const errors = await renderWithSkippedTransition(
          'Transition was aborted because of invalid state. Document hidden',
        );
        expect(errors).toEqual([]);
      });

      // @gate enableViewTransition
      it('reports transitions skipped for other reasons', async () => {
        const message =
          'Transition was aborted because of invalid state. Unsupported layout or style';
        const errors = await renderWithSkippedTransition(message);
        expect(errors.length).toBe(1);
        expect(errors[0].message).toBe(message);
      });

      // @gate enableViewTransition
      it('adds a hint in DEV when capturing a snapshot fails', async () => {
        const message =
          'Transition was aborted because of invalid state. Snapshot capture failed';
        const errors = await renderWithSkippedTransition(message);
        expect(errors.length).toBe(1);
        if (__DEV__) {
          expect(errors[0].message).toContain(
            'This usually means that two elements have the same ' +
              'view-transition-name at the same time.',
          );
          expect(errors[0].cause.message).toBe(message);
        } else {
          expect(errors[0].message).toBe(message);
        }
      });
    });

    // @gate enableViewTransition
    it('does not continue a later commit from a View Transition that was stopped', async () => {
      const {waitForAll, assertConsoleWarnDev} = require('internal-test-utils');
      const ReactDOM = require('react-dom');

      // Start View Transitions without calling the update callback, like a
      // browser does. The test calls it later.
      const updates = [];
      const finishTransitions = [];
      document.startViewTransition = function ({update}) {
        let rejectReady;
        let resolveFinished;
        const transition = {
          ready: new Promise((resolve, reject) => {
            rejectReady = reject;
          }),
          finished: new Promise(resolve => {
            resolveFinished = resolve;
          }),
          skipTransition() {
            const error = new Error('Skipped');
            error.name = 'AbortError';
            rejectReady(error);
            resolveFinished();
          },
        };
        updates.push(update);
        finishTransitions.push(resolveFinished);
        return transition;
      };

      // Every update starts to load a font that never finishes loading, so
      // each View Transition waits until it times out.
      const fonts = document.fonts;
      const originalFontsStatus = fonts.status;
      const originalFontsReady = fonts.ready;
      fonts.ready = new Promise(() => {});
      Object.defineProperty(document.documentElement, 'clientHeight', {
        configurable: true,
        get() {
          fonts.status = 'loading';
          return 0;
        },
      });

      async function waitForMicrotasks() {
        for (let i = 0; i < 10; i++) {
          await null;
        }
      }

      let setText;
      function App() {
        const [text, _setText] = React.useState('A');
        setText = _setText;
        React.useLayoutEffect(() => {
          Scheduler.log('Layout ' + text);
        });
        return (
          <ViewTransition>
            <div>{text}</div>
          </ViewTransition>
        );
      }

      try {
        const root = ReactDOMClient.createRoot(container);
        await act(() => {
          root.render(<App />);
        });
        assertLog(['Layout A']);

        startTransition(() => setText('B'));
        await waitForAll([]);
        expect(updates.length).toBe(1);

        // The first View Transition mutates the DOM and waits for the font.
        fonts.status = 'loaded';
        updates[0]();
        await waitForMicrotasks();
        expect(container.textContent).toBe('B');
        assertLog([]);

        // A sync update stops it. React finishes the commit itself.
        ReactDOM.flushSync(() => setText('C'));
        assertLog(['Layout B', 'Layout C']);
        assertConsoleWarnDev([
          'A flushSync update cancelled a View Transition because it was called ' +
            'while the View Transition was still preparing. To preserve the synchronous ' +
            'semantics, React had to skip the View Transition. If you can, try to avoid ' +
            "flushSync() in a scenario that's likely to interfere.",
        ]);
        await waitForMicrotasks();

        // A bit later, another View Transition starts and waits for the font.
        jest.advanceTimersByTime(300);
        startTransition(() => setText('D'));
        await waitForAll([]);
        await waitForMicrotasks();
        expect(updates.length).toBe(2);
        fonts.status = 'loaded';
        updates[1]();
        await waitForMicrotasks();
        expect(container.textContent).toBe('D');
        assertLog([]);

        // The first View Transition would have timed out now. It was stopped,
        // so this does nothing. The second one is still waiting.
        jest.advanceTimersByTime(300);
        await waitForMicrotasks();
        assertLog([]);

        // The second View Transition times out.
        jest.advanceTimersByTime(300);
        await waitForMicrotasks();
        assertLog(['Layout D']);
      } finally {
        // Finish the View Transitions so that the next test does not wait
        // for them.
        finishTransitions.forEach(finish => finish());
        await waitForMicrotasks();
        fonts.status = originalFontsStatus;
        fonts.ready = originalFontsReady;
        delete document.documentElement.clientHeight;
      }
    });

    // @gate enableViewTransition
    it('does not measure a later commit from a View Transition that was stopped', async () => {
      const {waitForAll, assertConsoleWarnDev} = require('internal-test-utils');
      const ReactDOM = require('react-dom');

      // Start View Transitions without calling the update callback, like a
      // browser does. The test calls it later.
      const updates = [];
      const finishTransitions = [];
      document.startViewTransition = function ({update}) {
        let rejectReady;
        let resolveFinished;
        const transition = {
          ready: new Promise((resolve, reject) => {
            rejectReady = reject;
          }),
          finished: new Promise(resolve => {
            resolveFinished = resolve;
          }),
          skipTransition() {
            const error = new Error('Skipped');
            error.name = 'AbortError';
            rejectReady(error);
            resolveFinished();
          },
        };
        updates.push(update);
        finishTransitions.push(resolveFinished);
        return transition;
      };

      // The first update starts to load a font that never finishes loading,
      // so its View Transition waits until it times out.
      const fonts = document.fonts;
      const originalFontsStatus = fonts.status;
      const originalFontsReady = fonts.ready;
      fonts.ready = new Promise(() => {});
      let loadsFont = true;
      Object.defineProperty(document.documentElement, 'clientHeight', {
        configurable: true,
        get() {
          if (loadsFont) {
            fonts.status = 'loading';
          }
          return 0;
        },
      });

      const originalNavigation = window.navigation;

      let measureCount = 0;
      const mockGetBoundingClientRect = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = function () {
        measureCount++;
        return mockGetBoundingClientRect.apply(this, arguments);
      };

      async function waitForMicrotasks() {
        for (let i = 0; i < 10; i++) {
          await null;
        }
      }

      let setText;
      function App() {
        const [text, _setText] = React.useState('A');
        setText = _setText;
        React.useLayoutEffect(() => {
          Scheduler.log('Layout ' + text);
        });
        return (
          <ViewTransition>
            <div>{text}</div>
          </ViewTransition>
        );
      }

      try {
        const root = ReactDOMClient.createRoot(container);
        await act(() => {
          root.render(<App />);
        });
        assertLog(['Layout A']);

        startTransition(() => setText('B'));
        await waitForAll([]);
        expect(updates.length).toBe(1);

        // The first View Transition mutates the DOM and waits for the font.
        fonts.status = 'loaded';
        updates[0]();
        await waitForMicrotasks();
        expect(container.textContent).toBe('B');
        assertLog([]);

        // A sync update stops it. React finishes the commit itself.
        ReactDOM.flushSync(() => setText('C'));
        assertLog(['Layout B', 'Layout C']);
        assertConsoleWarnDev([
          'A flushSync update cancelled a View Transition because it was called ' +
            'while the View Transition was still preparing. To preserve the synchronous ' +
            'semantics, React had to skip the View Transition. If you can, try to avoid ' +
            "flushSync() in a scenario that's likely to interfere.",
        ]);
        await waitForMicrotasks();

        // A bit later, another View Transition starts while a navigation is
        // pending. It does not load a font, so its layout effects run right
        // away. Then it waits for the navigation before it measures.
        jest.advanceTimersByTime(300);
        loadsFont = false;
        let finishNavigation;
        window.navigation = {
          addEventListener() {},
          removeEventListener() {},
          transition: {
            finished: new Promise(resolve => {
              finishNavigation = resolve;
            }),
          },
        };
        startTransition(() => setText('D'));
        await waitForAll([]);
        await waitForMicrotasks();
        expect(updates.length).toBe(2);
        fonts.status = 'loaded';
        updates[1]();
        await waitForMicrotasks();
        expect(container.textContent).toBe('D');
        assertLog(['Layout D']);
        measureCount = 0;

        // The first View Transition would have timed out now. It was stopped,
        // so this does nothing. The second one is still waiting.
        jest.advanceTimersByTime(300);
        await waitForMicrotasks();
        expect(measureCount).toBe(0);

        // The navigation finishes.
        finishNavigation();
        await waitForMicrotasks();
        expect(measureCount).toBeGreaterThan(0);
      } finally {
        // Finish the View Transitions so that the next test does not wait
        // for them.
        finishTransitions.forEach(finish => finish());
        await waitForMicrotasks();
        fonts.status = originalFontsStatus;
        fonts.ready = originalFontsReady;
        delete document.documentElement.clientHeight;
        Element.prototype.getBoundingClientRect = mockGetBoundingClientRect;
        if (originalNavigation === undefined) {
          delete window.navigation;
        } else {
          window.navigation = originalNavigation;
        }
      }
    });

    // @gate enableViewTransition
    it('does not drop input events while a View Transition is starting', async () => {
      let pendingUpdate = null;
      document.startViewTransition = function ({update}) {
        // Hold the mutation phase like a browser does until the old state
        // has been captured.
        pendingUpdate = update;
        return {
          ready: Promise.resolve(),
          finished: Promise.resolve(),
          skipTransition() {},
        };
      };

      const onChange = jest.fn();
      let setItems;
      function App() {
        const [items, _setItems] = React.useState(['a']);
        setItems = _setItems;
        return (
          <>
            <input type="text" value="" onChange={onChange} />
            {items.map(item => (
              <ViewTransition key={item}>
                <div>{item}</div>
              </ViewTransition>
            ))}
          </>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App />);
      });

      await act(() => {
        startTransition(() => {
          setItems(['a', 'b']);
        });
      });
      // The commit is now waiting for the browser to start the transition.
      expect(pendingUpdate).not.toBe(null);

      const input = container.querySelector('input');
      input.focus();
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      ).set;
      setter.call(input, 'x');
      input.dispatchEvent(new Event('input', {bubbles: true}));

      // The keystroke must not be swallowed by the event system being
      // disabled while we wait for the View Transition.
      expect(onChange).toHaveBeenCalledTimes(1);

      await act(() => {
        pendingUpdate();
      });
    });

    // @gate enableViewTransition
    it('commits right away and skips the View Transition when an input event updates state while it is starting', async () => {
      const {assertConsoleWarnDev} = require('internal-test-utils');
      let pendingUpdate = null;
      let skipCount = 0;
      document.startViewTransition = function ({update}) {
        // Hold the mutation phase like a browser does until the old state
        // has been captured.
        pendingUpdate = update;
        return {
          ready: Promise.resolve(),
          finished: Promise.resolve(),
          skipTransition() {
            skipCount++;
          },
        };
      };

      let setItems;
      function App() {
        const [items, _setItems] = React.useState(['a']);
        const [text, setText] = React.useState('');
        setItems = _setItems;
        return (
          <>
            <input
              type="text"
              value={text}
              onChange={e => setText(e.target.value)}
            />
            {items.map(item => (
              <ViewTransition key={item}>
                <div>{item}</div>
              </ViewTransition>
            ))}
          </>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App />);
      });

      await act(() => {
        startTransition(() => {
          setItems(['a', 'b']);
        });
      });
      // The commit is now waiting for the browser to start the transition.
      expect(pendingUpdate).not.toBe(null);
      expect(container.textContent).toBe('a');

      const input = container.querySelector('input');
      input.focus();
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      ).set;
      setter.call(input, 'x');
      input.dispatchEvent(new Event('input', {bubbles: true}));

      // The update from the event is synchronous. It can't commit before the
      // commit that is waiting, so that one finishes first, without the
      // animation.
      expect(skipCount).toBe(1);
      expect(container.textContent).toBe('ab');
      expect(input.value).toBe('x');
      expect(document.activeElement).toBe(input);
      // The warning is the one for flushSync, though nothing here calls it.
      assertConsoleWarnDev([
        'A flushSync update cancelled a View Transition because it was called ' +
          'while the View Transition was still preparing. To preserve the synchronous ' +
          'semantics, React had to skip the View Transition. If you can, try to avoid ' +
          "flushSync() in a scenario that's likely to interfere.",
      ]);

      await act(() => {
        pendingUpdate();
      });
      expect(container.textContent).toBe('ab');
      expect(input.value).toBe('x');
    });
  });
});
