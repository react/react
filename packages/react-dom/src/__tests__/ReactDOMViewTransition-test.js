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
    ReactDOM = require('react-dom');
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
  });

  describe('update boundaries name through nested boundaries that cannot name', () => {
    let originalGetBoundingClientRect;
    let originalGetComputedStyle;
    let originalGetAnimations;
    let originalAnimate;
    let originalStartViewTransition;

    // Rectangles and computed styles are keyed by element id so a test can
    // resize or move one element without touching its props.
    let rects;
    let computedStyles;
    // Applied right before the DOM is mutated, so the old measurements read the
    // previous rectangles and the new measurements read the changed ones.
    let layoutChangeOnCommit;
    // One entry per started transition. `before` is read when the transition
    // starts, after the old names were applied. `after` is read right after the
    // DOM was mutated and measured, before anything is restored.
    let transitions;

    function snapshot() {
      const names = {};
      const classes = {};
      document.body.querySelectorAll('[id]').forEach(element => {
        names[element.id] = element.style.viewTransitionName;
        classes[element.id] = element.style.viewTransitionClass;
      });
      return {
        names,
        classes,
        rootCanceled:
          document.documentElement.style.viewTransitionName === 'none',
      };
    }

    function lastTransition() {
      expect(transitions.length).toBeGreaterThan(0);
      return transitions[transitions.length - 1];
    }

    function expectRestored() {
      document.body.querySelectorAll('[id]').forEach(element => {
        expect(element.style.viewTransitionName).toBe('');
      });
      expect(document.documentElement.style.viewTransitionName).toBe('');
    }

    beforeEach(() => {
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
      computedStyles = new Map();
      layoutChangeOnCommit = null;
      transitions = [];
      document.documentElement.style.viewTransitionName = '';

      Element.prototype.getAnimations = function () {
        return [];
      };
      Element.prototype.animate = function () {
        return {cancel() {}, finished: Promise.resolve()};
      };
      Element.prototype.getBoundingClientRect = function () {
        const rect = rects.get(this.id);
        return rect === undefined ? new DOMRect(0, 0, 100, 20) : rect;
      };
      // jsdom returns '' for these, which would make every element a clipping
      // parent and every measurement a change.
      window.getComputedStyle = function (element) {
        return Object.assign(
          {
            display: 'block',
            position: 'static',
            overflow: 'visible',
            borderRadius: '0px',
            clipPath: 'none',
            filter: 'none',
            mask: 'none',
            paddingTop: '0px',
            paddingBottom: '0px',
          },
          computedStyles.get(element.id),
        );
      };
      document.startViewTransition = function ({update}) {
        const before = snapshot();
        if (layoutChangeOnCommit !== null) {
          layoutChangeOnCommit();
          layoutChangeOnCommit = null;
        }
        update();
        transitions.push({before, after: snapshot()});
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
    });

    // @gate enableViewTransition
    it('cross-fades a same-size skeleton into content wrapped in a boundary that cannot name', async () => {
      const onUpdate = jest.fn();

      function App() {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <Suspense fallback={<div id="skeleton">Loading</div>}>
              <ViewTransition default="none">
                <div id="content">
                  <AsyncText text="Loaded" />
                </div>
              </ViewTransition>
            </Suspense>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App />);
      });
      assertLog(['Suspend! [Loaded]', 'Suspend! [Loaded]']);

      await act(() => {
        resolveText('Loaded');
      });
      assertLog(['Loaded']);

      const {before, after} = lastTransition();
      expect(before.names.skeleton).toBe('outer');
      expect(before.classes.skeleton).toBe('fade');
      expect(after.names.content).toBe('outer');
      expect(after.classes.content).toBe('fade');
      // Same size: the parent layout didn't change, only this boundary animates.
      expect(after.rootCanceled).toBe(true);
      expect(onUpdate).toHaveBeenCalledTimes(1);
      expectRestored();
    });

    // @gate enableViewTransition
    it('cross-fades a different-size skeleton into content and keeps the root animating', async () => {
      const onUpdate = jest.fn();
      rects.set('skeleton', new DOMRect(0, 0, 100, 40));

      function App() {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <Suspense fallback={<div id="skeleton">Loading</div>}>
              <ViewTransition default="none">
                <div id="content">
                  <AsyncText text="Loaded" />
                </div>
              </ViewTransition>
            </Suspense>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App />);
      });
      assertLog(['Suspend! [Loaded]', 'Suspend! [Loaded]']);

      await act(() => {
        resolveText('Loaded');
      });
      assertLog(['Loaded']);

      const {before, after} = lastTransition();
      expect(before.names.skeleton).toBe('outer');
      expect(after.names.content).toBe('outer');
      expect(after.classes.content).toBe('fade');
      // The content takes up a different amount of space than the skeleton did
      // so the parent may have relaid out.
      expect(after.rootCanceled).toBe(false);
      expect(onUpdate).toHaveBeenCalledTimes(1);
      expectRestored();
    });

    // @gate enableViewTransition
    it('pairs a bare node with a node wrapped in a boundary that cannot name, both directions', async () => {
      const onUpdate = jest.fn();

      function App({wrapped}) {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            {wrapped ? (
              <ViewTransition default="none">
                <div id="wrapped">A</div>
              </ViewTransition>
            ) : (
              <div id="bare">B</div>
            )}
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App wrapped={false} />);
      });

      await act(() => {
        startTransition(() => {
          root.render(<App wrapped={true} />);
        });
      });

      let {before, after} = lastTransition();
      expect(before.names.bare).toBe('outer');
      expect(after.names.wrapped).toBe('outer');
      expect(after.classes.wrapped).toBe('fade');
      expect(after.rootCanceled).toBe(true);
      expect(onUpdate).toHaveBeenCalledTimes(1);
      expectRestored();

      await act(() => {
        startTransition(() => {
          root.render(<App wrapped={false} />);
        });
      });

      ({before, after} = lastTransition());
      expect(before.names.wrapped).toBe('outer');
      expect(after.names.bare).toBe('outer');
      expect(after.classes.bare).toBe('fade');
      expect(after.rootCanceled).toBe(true);
      expect(onUpdate).toHaveBeenCalledTimes(2);
      expectRestored();
    });

    // @gate enableViewTransition
    it('cancels everything when content inside a boundary that cannot name changes without reflow', async () => {
      const onUpdate = jest.fn();

      function App({text}) {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <ViewTransition default="none">
              <div id="content">{text}</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App text="A" />);
      });

      await act(() => {
        startTransition(() => {
          root.render(<App text="B" />);
        });
      });

      // The outer boundary names the content on the old side, so a transition
      // starts, but nothing it measured changed.
      const {before, after} = lastTransition();
      expect(before.names.content).toBe('outer');
      expect(after.names.content).toBe('');
      expect(after.rootCanceled).toBe(true);
      expect(onUpdate).not.toHaveBeenCalled();
      expectRestored();
    });

    // @gate enableViewTransition
    it('animates the outer boundary for a change inside a clipping content root', async () => {
      const onUpdate = jest.fn();
      computedStyles.set('content', {borderRadius: '8px'});

      function App({text}) {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <ViewTransition default="none">
              <div id="content">{text}</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App text="A" />);
      });

      await act(() => {
        startTransition(() => {
          root.render(<App text="B" />);
        });
      });

      const {before, after} = lastTransition();
      expect(before.names.content).toBe('outer');
      expect(after.names.content).toBe('outer');
      expect(after.classes.content).toBe('fade');
      expect(after.rootCanceled).toBe(true);
      expect(onUpdate).toHaveBeenCalledTimes(1);
      expectRestored();
    });

    // @gate enableViewTransition
    it('names every host on both sides when content after a sibling host resizes', async () => {
      const onUpdate = jest.fn();

      function App({text}) {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <div id="sibling">S</div>
            <ViewTransition default="none">
              <div id="content">{text}</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App text="A" />);
      });

      layoutChangeOnCommit = () => {
        rects.set('content', new DOMRect(0, 20, 100, 40));
      };
      await act(() => {
        startTransition(() => {
          root.render(<App text="B" />);
        });
      });

      const {before, after} = lastTransition();
      expect(before.names.sibling).toBe('outer');
      expect(before.names.content).toBe('outer_1');
      // The sibling was measured before anything was known to have changed.
      // Its name has to stand once the resize is found.
      expect(after.names.sibling).toBe('outer');
      expect(after.names.content).toBe('outer_1');
      expect(after.classes.sibling).toBe('fade');
      expect(after.classes.content).toBe('fade');
      expect(after.rootCanceled).toBe(false);
      expect(onUpdate).toHaveBeenCalledTimes(1);
      expectRestored();
    });

    // @gate enableViewTransition
    it('animates only the outer boundary when content inside moves without resizing', async () => {
      const onUpdate = jest.fn();

      function App({text}) {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <ViewTransition default="none">
              <div id="content">{text}</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App text="A" />);
      });

      layoutChangeOnCommit = () => {
        rects.set('content', new DOMRect(50, 0, 100, 20));
      };
      await act(() => {
        startTransition(() => {
          root.render(<App text="B" />);
        });
      });

      const {after} = lastTransition();
      expect(after.names.content).toBe('outer');
      // Same size: the parent layout didn't change.
      expect(after.rootCanceled).toBe(true);
      expect(onUpdate).toHaveBeenCalledTimes(1);
      expectRestored();
    });

    // @gate enableViewTransition
    it('treats an insertion or removal inside a boundary that cannot name as an update of the outer one', async () => {
      const onUpdate = jest.fn();

      function App({showSecond}) {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <ViewTransition default="none">
              <div id="first">A</div>
              {showSecond ? <div id="second">B</div> : null}
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App showSecond={false} />);
      });

      await act(() => {
        startTransition(() => {
          root.render(<App showSecond={true} />);
        });
      });

      let {before, after} = lastTransition();
      expect(before.names.first).toBe('outer');
      expect(after.names.first).toBe('outer');
      expect(after.names.second).toBe('outer_1');
      expect(after.classes.second).toBe('fade');
      // A different number of nodes may have changed the parent layout.
      expect(after.rootCanceled).toBe(false);
      expect(onUpdate).toHaveBeenCalledTimes(1);
      expectRestored();

      await act(() => {
        startTransition(() => {
          root.render(<App showSecond={false} />);
        });
      });

      ({before, after} = lastTransition());
      expect(before.names.first).toBe('outer');
      expect(before.names.second).toBe('outer_1');
      expect(after.names.first).toBe('outer');
      expect(after.rootCanceled).toBe(false);
      expect(onUpdate).toHaveBeenCalledTimes(2);
      expectRestored();
    });

    // @gate enableViewTransition
    it('does not fire onUpdate when the last host inside a boundary that cannot name is removed', async () => {
      const onUpdate = jest.fn();

      function App({show}) {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <ViewTransition default="none">
              {show ? <div id="only">A</div> : null}
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App show={true} />);
      });

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      const {before, after} = lastTransition();
      expect(before.names.only).toBe('outer');
      expect(after.rootCanceled).toBe(false);
      // Nothing is left in the viewport to update.
      expect(onUpdate).not.toHaveBeenCalled();
      expectRestored();
    });

    // @gate enableViewTransition
    it('treats inserting or removing a boundary that cannot name as an update of the outer one', async () => {
      const onUpdate = jest.fn();

      function App({showWrapped}) {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <div id="sibling">S</div>
            {showWrapped ? (
              <ViewTransition default="none">
                <div id="wrapped">W</div>
              </ViewTransition>
            ) : null}
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App showWrapped={false} />);
      });

      await act(() => {
        startTransition(() => {
          root.render(<App showWrapped={true} />);
        });
      });

      let {before, after} = lastTransition();
      expect(before.names.sibling).toBe('outer');
      expect(after.names.sibling).toBe('outer');
      expect(after.names.wrapped).toBe('outer_1');
      expect(after.rootCanceled).toBe(false);
      expect(onUpdate).toHaveBeenCalledTimes(1);
      expectRestored();

      // Even if the removed boundary owns the mutation that removes it, the
      // outer one still sees a different number of nodes.
      await act(() => {
        startTransition(() => {
          root.render(<App showWrapped={false} />);
        });
      });

      ({before, after} = lastTransition());
      expect(before.names.sibling).toBe('outer');
      expect(before.names.wrapped).toBe('outer_1');
      expect(after.names.sibling).toBe('outer');
      expect(after.rootCanceled).toBe(false);
      expect(onUpdate).toHaveBeenCalledTimes(2);
      expectRestored();
    });

    // @gate enableViewTransition
    it('keeps content inside a boundary that cannot name in the outer layer when a sibling changes', async () => {
      const onUpdate = jest.fn();

      function App({text}) {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <div id="sibling">{text}</div>
            <ViewTransition default="none">
              <div id="content">C</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App text="A" />);
      });

      layoutChangeOnCommit = () => {
        rects.set('sibling', new DOMRect(0, 0, 200, 20));
      };
      await act(() => {
        startTransition(() => {
          root.render(<App text="B" />);
        });
      });

      const {before, after} = lastTransition();
      expect(before.names.content).toBe('outer_1');
      expect(after.names.sibling).toBe('outer');
      expect(after.names.content).toBe('outer_1');
      expect(after.rootCanceled).toBe(false);
      expect(onUpdate).toHaveBeenCalledTimes(1);
      expectRestored();
    });

    // @gate enableViewTransition
    it('lets a nested update="none" boundary with default classes enter on its own', async () => {
      const onUpdate = jest.fn();
      const onEnter = jest.fn();

      function App() {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <Suspense fallback={<div id="skeleton">Loading</div>}>
              <ViewTransition update="none" onEnter={onEnter}>
                <div id="content">
                  <AsyncText text="Loaded" />
                </div>
              </ViewTransition>
            </Suspense>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App />);
      });
      assertLog(['Suspend! [Loaded]', 'Suspend! [Loaded]']);

      await act(() => {
        resolveText('Loaded');
      });
      assertLog(['Loaded']);

      const {before, after} = lastTransition();
      expect(before.names.skeleton).toBe('outer');
      // The nested boundary can still enter, so it names the content itself.
      expect(after.names.content).toMatch(/^_t_/);
      expect(onEnter).toHaveBeenCalledTimes(1);
      // The outer boundary lost its only node and has nothing left to update.
      expect(after.rootCanceled).toBe(false);
      expect(onUpdate).not.toHaveBeenCalled();
      expectRestored();
    });

    // @gate enableViewTransition
    it('lets a nested default="none" enter="slide" boundary enter on its own', async () => {
      const onUpdate = jest.fn();
      const onEnter = jest.fn();

      function App() {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <Suspense fallback={<div id="skeleton">Loading</div>}>
              <ViewTransition default="none" enter="slide" onEnter={onEnter}>
                <div id="content">
                  <AsyncText text="Loaded" />
                </div>
              </ViewTransition>
            </Suspense>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App />);
      });
      assertLog(['Suspend! [Loaded]', 'Suspend! [Loaded]']);

      await act(() => {
        resolveText('Loaded');
      });
      assertLog(['Loaded']);

      const {before, after} = lastTransition();
      expect(before.names.skeleton).toBe('outer');
      expect(after.names.content).toMatch(/^_t_/);
      expect(after.classes.content).toBe('slide');
      expect(onEnter).toHaveBeenCalledTimes(1);
      expect(after.rootCanceled).toBe(false);
      expect(onUpdate).not.toHaveBeenCalled();
      expectRestored();
    });

    // @gate enableViewTransition
    it('enters and exits an inner boundary through a middle boundary that cannot name', async () => {
      const onEnter = jest.fn();
      const onExit = jest.fn();

      function App({show}) {
        return (
          <ViewTransition name="outer" default="none" update="fade">
            {show ? (
              <ViewTransition default="none">
                <ViewTransition
                  enter="slide"
                  exit="slide"
                  onEnter={onEnter}
                  onExit={onExit}>
                  <div id="content">C</div>
                </ViewTransition>
              </ViewTransition>
            ) : null}
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App show={false} />);
      });

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      let {before, after} = lastTransition();
      expect(after.names.content).toMatch(/^_t_/);
      expect(after.classes.content).toBe('slide');
      expect(onEnter).toHaveBeenCalledTimes(1);
      expectRestored();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      ({before, after} = lastTransition());
      expect(before.names.content).toMatch(/^_t_/);
      expect(before.classes.content).toBe('slide');
      expect(onExit).toHaveBeenCalledTimes(1);
      expectRestored();
    });

    // @gate enableViewTransition
    it('stops the enter and exit at a host between the middle boundary and the inner one', async () => {
      const onEnter = jest.fn();
      const onExit = jest.fn();
      const onUpdate = jest.fn();

      function App({show}) {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <div id="sibling">S</div>
            {show ? (
              <ViewTransition default="none">
                <div id="wrapper">
                  <ViewTransition
                    enter="slide"
                    exit="slide"
                    onEnter={onEnter}
                    onExit={onExit}>
                    <div id="content">C</div>
                  </ViewTransition>
                </div>
              </ViewTransition>
            ) : null}
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App show={false} />);
      });

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      let {before, after} = lastTransition();
      // The wrapper is the outer boundary's node, not the inner boundary's enter.
      expect(after.names.wrapper).toBe('outer_1');
      expect(after.names.content).toBe('');
      expect(onEnter).not.toHaveBeenCalled();
      expect(onUpdate).toHaveBeenCalledTimes(1);
      expectRestored();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      ({before, after} = lastTransition());
      expect(before.names.wrapper).toBe('outer_1');
      expect(before.names.content).toBe('');
      expect(onExit).not.toHaveBeenCalled();
      expect(onUpdate).toHaveBeenCalledTimes(2);
      expectRestored();
    });

    // @gate enableViewTransition
    it('names on one side only when a nested boundary switches update between none and a class', async () => {
      const onOuterUpdate = jest.fn();
      const onInnerUpdate = jest.fn();

      function App({text, innerUpdate}) {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onOuterUpdate}>
            <div id="sibling">{text}</div>
            <ViewTransition
              default="none"
              update={innerUpdate}
              onUpdate={onInnerUpdate}>
              <div id="content">{text}</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App text="A" innerUpdate="none" />);
      });

      // none -> fade: the old side walks through, the new side stops.
      await act(() => {
        startTransition(() => {
          root.render(<App text="B" innerUpdate="fade" />);
        });
      });

      let {before, after} = lastTransition();
      expect(before.names.sibling).toBe('outer');
      expect(before.names.content).toBe('outer_1');
      expect(after.names.sibling).toBe('outer');
      expect(after.names.content).toMatch(/^_t_/);
      expect(after.rootCanceled).toBe(false);
      expect(onOuterUpdate).toHaveBeenCalledTimes(1);
      expect(onInnerUpdate).toHaveBeenCalledTimes(1);
      expectRestored();

      // fade -> none: the old side stops, the new side walks through.
      await act(() => {
        startTransition(() => {
          root.render(<App text="C" innerUpdate="none" />);
        });
      });

      ({before, after} = lastTransition());
      expect(before.names.sibling).toBe('outer');
      expect(before.names.content).toBe('');
      expect(after.names.sibling).toBe('outer');
      expect(after.names.content).toBe('outer_1');
      expect(after.rootCanceled).toBe(false);
      expect(onOuterUpdate).toHaveBeenCalledTimes(2);
      expect(onInnerUpdate).toHaveBeenCalledTimes(1);
      expectRestored();
    });

    // @gate enableViewTransition
    it('treats an Activity showing or hiding a host as an update of the boundary above it', async () => {
      const onUpdate = jest.fn();

      function App({show}) {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <div id="sibling">S</div>
            <Activity mode={show ? 'visible' : 'hidden'}>
              <div id="toggled">T</div>
            </Activity>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App show={false} />);
      });
      expect(container.querySelector('#toggled').style.display).toBe('none');

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      let {before, after} = lastTransition();
      expect(before.names.sibling).toBe('outer');
      expect(before.names.toggled).toBe('');
      expect(after.names.sibling).toBe('outer');
      expect(after.names.toggled).toBe('outer_1');
      expect(after.classes.toggled).toBe('fade');
      expect(after.rootCanceled).toBe(false);
      expect(onUpdate).toHaveBeenCalledTimes(1);
      expectRestored();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      ({before, after} = lastTransition());
      expect(before.names.sibling).toBe('outer');
      expect(before.names.toggled).toBe('outer_1');
      expect(after.names.sibling).toBe('outer');
      // The hidden host only has an old side. It exits under the old name.
      expect(after.names.toggled).toBe('outer_1');
      expect(after.rootCanceled).toBe(false);
      expect(onUpdate).toHaveBeenCalledTimes(2);
      expectRestored();
    });

    // @gate enableViewTransition
    it('treats an insertion inside a portal as a change to the root, not the boundary around it', async () => {
      const onUpdate = jest.fn();
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);

      function App({showExtra}) {
        return (
          <ViewTransition
            name="outer"
            default="none"
            update="fade"
            onUpdate={onUpdate}>
            <div id="sibling">S</div>
            {ReactDOM.createPortal(
              <>
                <div id="inPortal">P</div>
                {showExtra ? <div id="extra">E</div> : null}
              </>,
              portalContainer,
            )}
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(<App showExtra={false} />);
        });

        await act(() => {
          startTransition(() => {
            root.render(<App showExtra={true} />);
          });
        });

        // A portal isn't necessarily inside the boundary around it, so the
        // boundary doesn't name its content or update when it changes. The
        // insertion animates the root instead.
        const {before, after} = lastTransition();
        expect(before.names.inPortal).toBe('');
        expect(after.names.inPortal).toBe('');
        expect(after.names.extra).toBe('');
        expect(after.rootCanceled).toBe(false);
        expect(onUpdate).not.toHaveBeenCalled();
        expectRestored();
      } finally {
        document.body.removeChild(portalContainer);
      }
    });
  });
});
