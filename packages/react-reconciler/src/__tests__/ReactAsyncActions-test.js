let React;
let ReactNoop;
let Scheduler;
let act;
let assertLog;
let waitFor;
let useTransition;
let useState;
let useOptimistic;
let textCache;
let assertConsoleErrorDev;

describe('ReactAsyncActions', () => {
  beforeEach(() => {
    jest.resetModules();

    global.reportError = error => {
      Scheduler.log('reportError: ' + error.message);
    };

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    assertLog = require('internal-test-utils').assertLog;
    waitFor = require('internal-test-utils').waitFor;
    assertConsoleErrorDev =
      require('internal-test-utils').assertConsoleErrorDev;
    useTransition = React.useTransition;
    useState = React.useState;
    useOptimistic = React.useOptimistic;

    textCache = new Map();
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

  function getText(text) {
    const record = textCache.get(text);
    if (record === undefined) {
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
      return thenable;
    } else {
      switch (record.status) {
        case 'pending':
          return record.value;
        case 'rejected':
          return Promise.reject(record.value);
        case 'resolved':
          return Promise.resolve(record.value);
      }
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

  it('isPending remains true until async action finishes', async () => {
    let startTransition;
    function App() {
      const [isPending, _start] = useTransition();
      startTransition = _start;
      return <Text text={'Pending: ' + isPending} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['Pending: false']);
    expect(root).toMatchRenderedOutput('Pending: false');

    // At the start of an async action, isPending is set to true.
    await act(() => {
      startTransition(async () => {
        Scheduler.log('Async action started');
        await getText('Wait');
        Scheduler.log('Async action ended');
      });
    });
    assertLog(['Async action started', 'Pending: true']);
    expect(root).toMatchRenderedOutput('Pending: true');

    // Once the action finishes, isPending is set back to false.
    await act(() => resolveText('Wait'));
    assertLog(['Async action ended', 'Pending: false']);
    expect(root).toMatchRenderedOutput('Pending: false');
  });

  it('multiple updates in an async action scope are entangled together', async () => {
    let startTransition;
    function App({text}) {
      const [isPending, _start] = useTransition();
      startTransition = _start;
      return (
        <>
          <span>
            <Text text={'Pending: ' + isPending} />
          </span>
          <span>
            <Text text={text} />
          </span>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App text="A" />);
    });
    assertLog(['Pending: false', 'A']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: false</span>
        <span>A</span>
      </>,
    );

    await act(() => {
      startTransition(async () => {
        Scheduler.log('Async action started');
        await getText('Yield before updating');
        Scheduler.log('Async action ended');
        startTransition(() => root.render(<App text="B" />));
      });
    });
    assertLog(['Async action started', 'Pending: true', 'A']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: true</span>
        <span>A</span>
      </>,
    );

    await act(() => resolveText('Yield before updating'));
    assertLog(['Async action ended', 'Pending: false', 'B']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: false</span>
        <span>B</span>
      </>,
    );
  });

  it('multiple async action updates in the same scope are entangled together', async () => {
    let setStepA;
    function A() {
      const [step, setStep] = useState(0);
      setStepA = setStep;
      return <AsyncText text={'A' + step} />;
    }

    let setStepB;
    function B() {
      const [step, setStep] = useState(0);
      setStepB = setStep;
      return <AsyncText text={'B' + step} />;
    }

    let setStepC;
    function C() {
      const [step, setStep] = useState(0);
      setStepC = setStep;
      return <AsyncText text={'C' + step} />;
    }

    let startTransition;
    function App() {
      const [isPending, _start] = useTransition();
      startTransition = _start;
      return (
        <>
          <span>
            <Text text={'Pending: ' + isPending} />
          </span>
          <span>
            <A />, <B />, <C />
          </span>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    resolveText('A0');
    resolveText('B0');
    resolveText('C0');
    await act(() => {
      root.render(<App text="A" />);
    });
    assertLog(['Pending: false', 'A0', 'B0', 'C0']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: false</span>
        <span>A0, B0, C0</span>
      </>,
    );

    await act(() => {
      startTransition(async () => {
        Scheduler.log('Async action started');
        setStepA(1);
        await getText('Wait before updating B');
        startTransition(() => setStepB(1));
        await getText('Wait before updating C');
        startTransition(() => setStepC(1));
        Scheduler.log('Async action ended');
      });
    });
    assertLog(['Async action started', 'Pending: true', 'A0', 'B0', 'C0']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: true</span>
        <span>A0, B0, C0</span>
      </>,
    );

    // This will schedule an update on B, but nothing will render yet because
    // the async action scope hasn't finished.
    await act(() => resolveText('Wait before updating B'));
    assertLog([]);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: true</span>
        <span>A0, B0, C0</span>
      </>,
    );

    // This will schedule an update on C, and also the async action scope
    // will end. This will allow React to attempt to render the updates.
    await act(() => resolveText('Wait before updating C'));
    assertLog([
      'Async action ended',
      'Pending: false',
      'Suspend! [A1]',
      // pre-warming
      'Suspend! [B1]',
      'Suspend! [C1]',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: true</span>
        <span>A0, B0, C0</span>
      </>,
    );

    // Progressively load the all the data. Because they are all entangled
    // together, only when the all of A, B, and C updates are unblocked is the
    // render allowed to proceed.
    await act(() => resolveText('A1'));
    assertLog([
      'Pending: false',
      'A1',
      'Suspend! [B1]',
      // pre-warming
      'Suspend! [C1]',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: true</span>
        <span>A0, B0, C0</span>
      </>,
    );
    await act(() => resolveText('B1'));
    assertLog(['Pending: false', 'A1', 'B1', 'Suspend! [C1]']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: true</span>
        <span>A0, B0, C0</span>
      </>,
    );

    // Finally, all the data has loaded and the transition is complete.
    await act(() => resolveText('C1'));
    assertLog(['Pending: false', 'A1', 'B1', 'C1']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: false</span>
        <span>A1, B1, C1</span>
      </>,
    );
  });

  it('urgent updates are not blocked during an async action', async () => {
    let setStepA;
    function A() {
      const [step, setStep] = useState(0);
      setStepA = setStep;
      return <Text text={'A' + step} />;
    }

    let setStepB;
    function B() {
      const [step, setStep] = useState(0);
      setStepB = setStep;
      return <Text text={'B' + step} />;
    }

    let startTransition;
    function App() {
      const [isPending, _start] = useTransition();
      startTransition = _start;
      return (
        <>
          <span>
            <Text text={'Pending: ' + isPending} />
          </span>
          <span>
            <A />, <B />
          </span>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App text="A" />);
    });
    assertLog(['Pending: false', 'A0', 'B0']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: false</span>
        <span>A0, B0</span>
      </>,
    );

    await act(() => {
      startTransition(async () => {
        Scheduler.log('Async action started');
        startTransition(() => setStepA(1));
        await getText('Wait');
        Scheduler.log('Async action ended');
      });
    });
    assertLog(['Async action started', 'Pending: true', 'A0', 'B0']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: true</span>
        <span>A0, B0</span>
      </>,
    );

    // Update B at urgent priority. This should be allowed to finish.
    await act(() => setStepB(1));
    assertLog(['B1']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: true</span>
        <span>A0, B1</span>
      </>,
    );

    // Finish the async action.
    await act(() => resolveText('Wait'));
    assertLog(['Async action ended', 'Pending: false', 'A1', 'B1']);
    expect(root).toMatchRenderedOutput(
      <>
        <span>Pending: false</span>
        <span>A1, B1</span>
      </>,
    );
  });

  it("if a sync action throws, it's rethrown from the `useTransition`", async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        if (this.state.error) {
          return <Text text={this.state.error.message} />;
        }
        return this.props.children;
      }
    }

    let startTransition;
    function App() {
      const [isPending, _start] = useTransition();
      startTransition = _start;
      return <Text text={'Pending: ' + isPending} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <ErrorBoundary>
          <App />
        </ErrorBoundary>,
      );
    });
    assertLog(['Pending: false']);
    expect(root).toMatchRenderedOutput('Pending: false');

    await act(() => {
      startTransition(() => {
        throw new Error('Oops!');
      });
    });
    assertLog(['Pending: true', 'Oops!', 'Oops!']);
    expect(root).toMatchRenderedOutput('Oops!');
  });

  it("if an async action throws, it's rethrown from the `useTransition`", async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        if (this.state.error) {
          return <Text text={this.state.error.message} />;
        }
        return this.props.children;
      }
    }

    let startTransition;
    function App() {
      const [isPending, _start] = useTransition();
      startTransition = _start;
      return <Text text={'Pending: ' + isPending} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <ErrorBoundary>
          <App />
        </ErrorBoundary>,
      );
    });
    assertLog(['Pending: false']);
    expect(root).toMatchRenderedOutput('Pending: false');

    await act(() => {
      startTransition(async () => {
        Scheduler.log('Async action started');
        await getText('Wait');
        throw new Error('Oops!');
      });
    });
    assertLog(['Async action started', 'Pending: true']);
    expect(root).toMatchRenderedOutput('Pending: true');

    await act(() => resolveText('Wait'));
    assertLog(['Oops!', 'Oops!']);
    expect(root).toMatchRenderedOutput('Oops!');
  });

  it('if there are multiple entangled actions, and one of them errors, it only affects that action', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        if (this.state.error) {
          return <Text text={this.state.error.message} />;
        }
        return this.props.children;
      }
    }

    let startTransitionA;
    function ActionA() {
      const [isPendingA, start] = useTransition();
      startTransitionA = start;
      return <Text text={'Pending A: ' + isPendingA} />;
    }

    let startTransitionB;
    function ActionB() {
      const [isPending, start] = useTransition();
      startTransitionB = start;
      return <Text text={'Pending B: ' + isPending} />;
    }

    let startTransitionC;
    function ActionC() {
      const [isPending, start] = useTransition();
      startTransitionC = start;
      return <Text text={'Pending C: ' + isPending} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <>
          <div>
            <ErrorBoundary>
              <ActionA />
            </ErrorBoundary>
          </div>
          <div>
            <ErrorBoundary>
              <ActionB />
            </ErrorBoundary>
          </div>
          <div>
            <ErrorBoundary>
              <ActionC />
            </ErrorBoundary>
          </div>
        </>,
      );
    });
    assertLog(['Pending A: false', 'Pending B: false', 'Pending C: false']);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Pending A: false</div>
        <div>Pending B: false</div>
        <div>Pending C: false</div>
      </>,
    );

    // Start a bunch of entangled transitions. A and C throw errors, but B
    // doesn't. A and should surface their respective errors, but B should
    // finish successfully.
    await act(() => {
      startTransitionC(async () => {
        startTransitionB(async () => {
          startTransitionA(async () => {
            await getText('Wait for A');
            throw new Error('Oops A!');
          });
          await getText('Wait for B');
        });
        await getText('Wait for C');
        throw new Error('Oops C!');
      });
    });
    assertLog(['Pending A: true', 'Pending B: true', 'Pending C: true']);

    // Finish action A. We can't commit the result yet because it's entangled
    // with B and C.
    await act(() => resolveText('Wait for A'));
    assertLog([]);

    // Finish action B. Same as above.
    await act(() => resolveText('Wait for B'));
    assertLog([]);

    // Now finish action C. This is the last action in the entangled set, so
    // rendering can proceed.
    await act(() => resolveText('Wait for C'));
    assertLog([
      // A and C result in (separate) errors, but B does not.
      'Oops A!',
      'Pending B: false',
      'Oops C!',

      // Because there was an error, React will try rendering one more time.
      'Oops A!',
      'Pending B: false',
      'Oops C!',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Oops A!</div>
        <div>Pending B: false</div>
        <div>Oops C!</div>
      </>,
    );
  });

  it('useOptimistic can be used to implement a pending state', async () => {
    const startTransition = React.startTransition;

    let setIsPending;
    function App({text}) {
      const [isPending, _setIsPending] = useOptimistic(false);
      setIsPending = _setIsPending;
      return (
        <>
          <Text text={'Pending: ' + isPending} />
          <AsyncText text={text} />
        </>
      );
    }

    // Initial render
    const root = ReactNoop.createRoot();
    resolveText('A');
    await act(() => root.render(<App text="A" />));
    assertLog(['Pending: false', 'A']);
    expect(root).toMatchRenderedOutput('Pending: falseA');

    // Start a transition
    await act(() =>
      startTransition(() => {
        setIsPending(true);
        root.render(<App text="B" />);
      }),
    );
    assertLog([
      // Render the pending state immediately
      'Pending: true',
      'A',

      // Then attempt to render the transition. The pending state will be
      // automatically reverted.
      'Pending: false',
      'Suspend! [B]',
    ]);

    // Resolve the transition
    await act(() => resolveText('B'));
    assertLog([
      // Render the pending state immediately
      'Pending: false',
      'B',
    ]);
  });

  it('useOptimistic rebases pending updates on top of passthrough value', async () => {
    let serverCart = ['A'];

    async function submitNewItem(item) {
      await getText('Adding item ' + item);
      serverCart = [...serverCart, item];
      React.startTransition(() => {
        root.render(<App cart={serverCart} />);
      });
    }

    let addItemToCart;
    function App({cart}) {
      const [isPending, startTransition] = useTransition();

      const savedCartSize = cart.length;
      const [optimisticCartSize, setOptimisticCartSize] =
        useOptimistic(savedCartSize);

      addItemToCart = item => {
        startTransition(async () => {
          setOptimisticCartSize(n => n + 1);
          await submitNewItem(item);
        });
      };

      return (
        <>
          <div>
            <Text text={'Pending: ' + isPending} />
          </div>
          <div>
            <Text text={'Items in cart: ' + optimisticCartSize} />
          </div>
          <ul>
            {cart.map(item => (
              <li key={item}>
                <Text text={'Item ' + item} />
              </li>
            ))}
          </ul>
        </>
      );
    }

    // Initial render
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App cart={serverCart} />));
    assertLog(['Pending: false', 'Items in cart: 1', 'Item A']);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Pending: false</div>
        <div>Items in cart: 1</div>
        <ul>
          <li>Item A</li>
        </ul>
      </>,
    );

    // The cart size is incremented even though B hasn't been added yet.
    await act(() => addItemToCart('B'));
    assertLog(['Pending: true', 'Items in cart: 2', 'Item A']);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Pending: true</div>
        <div>Items in cart: 2</div>
        <ul>
          <li>Item A</li>
        </ul>
      </>,
    );

    // While B is still pending, another item gets added to the cart
    // out-of-band.
    serverCart = [...serverCart, 'C'];
    // NOTE: This is a synchronous update only because we don't yet support
    // parallel transitions; all transitions are entangled together. Once we add
    // support for parallel transitions, we can update this test.
    ReactNoop.flushSync(() => root.render(<App cart={serverCart} />));
    assertLog([
      'Pending: true',
      // Note that the optimistic cart size is still correct, because the
      // pending update was rebased on top new value.
      'Items in cart: 3',
      'Item A',
      'Item C',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Pending: true</div>
        <div>Items in cart: 3</div>
        <ul>
          <li>Item A</li>
          <li>Item C</li>
        </ul>
      </>,
    );

    // Finish loading B. The optimistic state is reverted.
    await act(() => resolveText('Adding item B'));
    assertLog([
      'Pending: false',
      'Items in cart: 3',
      'Item A',
      'Item C',
      'Item B',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Pending: false</div>
        <div>Items in cart: 3</div>
        <ul>
          <li>Item A</li>
          <li>Item C</li>
          <li>Item B</li>
        </ul>
      </>,
    );
  });

  it(
    'regression: when there are no pending transitions, useOptimistic should ' +
      'always return the passthrough value',
    async () => {
      let setCanonicalState;
      function App() {
        const [canonicalState, _setCanonicalState] = useState(0);
        const [optimisticState] = useOptimistic(canonicalState);
        setCanonicalState = _setCanonicalState;

        return (
          <>
            <div>
              <Text text={'Canonical: ' + canonicalState} />
            </div>
            <div>
              <Text text={'Optimistic: ' + optimisticState} />
            </div>
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['Canonical: 0', 'Optimistic: 0']);
      expect(root).toMatchRenderedOutput(
        <>
          <div>Canonical: 0</div>
          <div>Optimistic: 0</div>
        </>,
      );

      // Update the canonical state. The optimistic state should update, too,
      // even though there was no transition, and no call to setOptimisticState.
      await act(() => setCanonicalState(1));
      assertLog(['Canonical: 1', 'Optimistic: 1']);
      expect(root).toMatchRenderedOutput(
        <>
          <div>Canonical: 1</div>
          <div>Optimistic: 1</div>
        </>,
      );
    },
  );

  it('regression: useOptimistic during setState-in-render', async () => {
    // This is a regression test for a very specific case where useOptimistic is
    // the first hook in the component, it has a pending update, and a later
    // hook schedules a local (setState-in-render) update. Don't sweat about
    // deleting this test if the implementation details change.

    let setOptimisticState;
    let startTransition;
    function App() {
      const [optimisticState, _setOptimisticState] = useOptimistic(0);
      setOptimisticState = _setOptimisticState;
      const [, _startTransition] = useTransition();
      startTransition = _startTransition;

      const [derivedState, setDerivedState] = useState(0);
      if (derivedState !== optimisticState) {
        setDerivedState(optimisticState);
      }

      return <Text text={optimisticState} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog([0]);
    expect(root).toMatchRenderedOutput('0');

    await act(() => {
      startTransition(async () => {
        setOptimisticState(1);
        await getText('Wait');
      });
    });
    assertLog([1]);
    expect(root).toMatchRenderedOutput('1');
  });

  it('useOptimistic accepts a custom reducer', async () => {
    let serverCart = ['A'];

    async function submitNewItem(item) {
      await getText('Adding item ' + item);
      serverCart = [...serverCart, item];
      React.startTransition(() => {
        root.render(<App cart={serverCart} />);
      });
    }

    let addItemToCart;
    function App({cart}) {
      const [isPending, startTransition] = useTransition();

      const savedCartSize = cart.length;
      const [optimisticCartSize, addToOptimisticCart] = useOptimistic(
        savedCartSize,
        (prevSize, newItem) => {
          Scheduler.log('Increment optimistic cart size for ' + newItem);
          return prevSize + 1;
        },
      );

      addItemToCart = item => {
        startTransition(async () => {
          addToOptimisticCart(item);
          await submitNewItem(item);
        });
      };

      return (
        <>
          <div>
            <Text text={'Pending: ' + isPending} />
          </div>
          <div>
            <Text text={'Items in cart: ' + optimisticCartSize} />
          </div>
          <ul>
            {cart.map(item => (
              <li key={item}>
                <Text text={'Item ' + item} />
              </li>
            ))}
          </ul>
        </>
      );
    }

    // Initial render
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App cart={serverCart} />));
    assertLog(['Pending: false', 'Items in cart: 1', 'Item A']);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Pending: false</div>
        <div>Items in cart: 1</div>
        <ul>
          <li>Item A</li>
        </ul>
      </>,
    );

    // The cart size is incremented even though B hasn't been added yet.
    await act(() => addItemToCart('B'));
    assertLog([
      'Increment optimistic cart size for B',
      'Pending: true',
      'Items in cart: 2',
      'Item A',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Pending: true</div>
        <div>Items in cart: 2</div>
        <ul>
          <li>Item A</li>
        </ul>
      </>,
    );

    // While B is still pending, another item gets added to the cart
    // out-of-band.
    serverCart = [...serverCart, 'C'];
    // NOTE: This is a synchronous update only because we don't yet support
    // parallel transitions; all transitions are entangled together. Once we add
    // support for parallel transitions, we can update this test.
    ReactNoop.flushSync(() => root.render(<App cart={serverCart} />));
    assertLog([
      'Increment optimistic cart size for B',
      'Pending: true',
      // Note that the optimistic cart size is still correct, because the
      // pending update was rebased on top new value.
      'Items in cart: 3',
      'Item A',
      'Item C',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Pending: true</div>
        <div>Items in cart: 3</div>
        <ul>
          <li>Item A</li>
          <li>Item C</li>
        </ul>
      </>,
    );

    // Finish loading B. The optimistic state is reverted.
    await act(() => resolveText('Adding item B'));
    assertLog([
      'Pending: false',
      'Items in cart: 3',
      'Item A',
      'Item C',
      'Item B',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Pending: false</div>
        <div>Items in cart: 3</div>
        <ul>
          <li>Item A</li>
          <li>Item C</li>
          <li>Item B</li>
        </ul>
      </>,
    );
  });

  it('useOptimistic rebases if the passthrough is updated during a render phase update', async () => {
    // This is kind of an esoteric case where it's hard to come up with a
    // realistic real-world scenario but it should still work.
    let increment;
    let setCount;
    function App() {
      const [isPending, startTransition] = useTransition(2);
      const [count, _setCount] = useState(0);
      setCount = _setCount;

      const [optimisticCount, setOptimisticCount] = useOptimistic(
        count,
        prev => {
          Scheduler.log('Increment optimistic count');
          return prev + 1;
        },
      );

      if (count === 1) {
        Scheduler.log('Render phase update count from 1 to 2');
        setCount(2);
      }

      increment = () =>
        startTransition(async () => {
          setOptimisticCount(n => n + 1);
          await getText('Wait to increment');
          React.startTransition(() => setCount(n => n + 1));
        });

      return (
        <>
          <div>
            <Text text={'Count: ' + count} />
          </div>
          {isPending ? (
            <div>
              <Text text={'Optimistic count: ' + optimisticCount} />
            </div>
          ) : null}
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Count: 0']);
    expect(root).toMatchRenderedOutput(<div>Count: 0</div>);

    await act(() => increment());
    assertLog([
      'Increment optimistic count',
      'Count: 0',
      'Optimistic count: 1',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Count: 0</div>
        <div>Optimistic count: 1</div>
      </>,
    );

    await act(() => setCount(1));
    assertLog([
      'Increment optimistic count',
      'Render phase update count from 1 to 2',
      // The optimistic update is rebased on top of the new passthrough value.
      'Increment optimistic count',
      'Count: 2',
      'Optimistic count: 3',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Count: 2</div>
        <div>Optimistic count: 3</div>
      </>,
    );

    // Finish the action
    await act(() => resolveText('Wait to increment'));
    assertLog(['Count: 3']);
    expect(root).toMatchRenderedOutput(<div>Count: 3</div>);
  });

  it('useOptimistic rebases if the passthrough is updated during a render phase update (initial mount)', async () => {
    // This is kind of an esoteric case where it's hard to come up with a
    // realistic real-world scenario but it should still work.
    function App() {
      const [count, setCount] = useState(0);
      const [optimisticCount] = useOptimistic(count);

      if (count === 0) {
        Scheduler.log('Render phase update count from 1 to 2');
        setCount(1);
      }

      return (
        <>
          <div>
            <Text text={'Count: ' + count} />
          </div>
          <div>
            <Text text={'Optimistic count: ' + optimisticCount} />
          </div>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog([
      'Render phase update count from 1 to 2',
      'Count: 1',
      'Optimistic count: 1',
    ]);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Count: 1</div>
        <div>Optimistic count: 1</div>
      </>,
    );
  });

  it('useOptimistic can update repeatedly in the same async action', async () => {
    let startTransition;
    let setLoadingProgress;
    let setText;
    function App() {
      const [, _startTransition] = useTransition();
      const [text, _setText] = useState('A');
      const [loadingProgress, _setLoadingProgress] = useOptimistic(0);
      startTransition = _startTransition;
      setText = _setText;
      setLoadingProgress = _setLoadingProgress;

      return (
        <>
          {loadingProgress !== 0 ? (
            <div key="progress">
              <Text text={`Loading... (${loadingProgress})`} />
            </div>
          ) : null}
          <div key="real">
            <Text text={text} />
          </div>
        </>
      );
    }

    // Initial render
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput(<div>A</div>);

    await act(async () => {
      startTransition(async () => {
        setLoadingProgress('25%');
        await getText('Wait 1');
        setLoadingProgress('75%');
        await getText('Wait 2');
        startTransition(() => setText('B'));
      });
    });
    assertLog(['Loading... (25%)', 'A']);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Loading... (25%)</div>
        <div>A</div>
      </>,
    );

    await act(() => resolveText('Wait 1'));
    assertLog(['Loading... (75%)', 'A']);
    expect(root).toMatchRenderedOutput(
      <>
        <div>Loading... (75%)</div>
        <div>A</div>
      </>,
    );

    await act(() => resolveText('Wait 2'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput(<div>B</div>);
  });

  it('useOptimistic warns if outside of a transition', async () => {
    let startTransition;
    let setLoadingProgress;
    let setText;
    function App() {
      const [, _startTransition] = useTransition();
      const [text, _setText] = useState('A');
      const [loadingProgress, _setLoadingProgress] = useOptimistic(0);
      startTransition = _startTransition;
      setText = _setText;
      setLoadingProgress = _setLoadingProgress;

      return (
        <>
          {loadingProgress !== 0 ? (
            <div key="progress">
              <Text text={`Loading... (${loadingProgress})`} />
            </div>
          ) : null}
          <div key="real">
            <Text text={text} />
          </div>
        </>
      );
    }

    // Initial render
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput(<div>A</div>);

    await act(() => {
      setLoadingProgress('25%');
      startTransition(() => setText('B'));
    });
    assertConsoleErrorDev([
      'An optimistic state update occurred outside a transition or ' +
        'action. To fix, move the update to an action, or wrap ' +
        'with startTransition.',
    ]);
    assertLog(['Loading... (25%)', 'A', 'B']);
    expect(root).toMatchRenderedOutput(<div>B</div>);
  });

  it(
    'optimistic state is not reverted until async action finishes, even if ' +
      'useTransition hook is unmounted',
    async () => {
      let startTransition;
      function Updater() {
        const [isPending, _start] = useTransition();
        startTransition = _start;
        return (
          <span>
            <Text text={'Pending: ' + isPending} />
          </span>
        );
      }

      let setText;
      let setOptimisticText;
      function Sibling() {
        const [canonicalText, _setText] = useState('A');
        setText = _setText;

        const [text, _setOptimisticText] = useOptimistic(
          canonicalText,
          (_, optimisticText) => `${optimisticText} (loading...)`,
        );
        setOptimisticText = _setOptimisticText;

        return (
          <span>
            <Text text={text} />
          </span>
        );
      }

      function App({showUpdater}) {
        return (
          <>
            {showUpdater ? <Updater /> : null}
            <Sibling />
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(<App showUpdater={true} />);
      });
      assertLog(['Pending: false', 'A']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>Pending: false</span>
          <span>A</span>
        </>,
      );

      // Start an async action that has multiple updates with async
      // operations in between.
      await act(() => {
        startTransition(async () => {
          Scheduler.log('Async action started');

          setOptimisticText('C');

          startTransition(() => setText('B'));

          await getText('Wait before updating to C');

          Scheduler.log('Async action ended');
          startTransition(() => setText('C'));
        });
      });
      assertLog([
        'Async action started',
        'Pending: true',
        // Render an optimistic value
        'C (loading...)',
      ]);
      expect(root).toMatchRenderedOutput(
        <>
          <span>Pending: true</span>
          <span>C (loading...)</span>
        </>,
      );

      // Delete the component that contains the useTransition hook. This
      // component no longer blocks the transition from completing. But the
      // we're still showing an optimistic state, because the async action has
      // not yet finished.
      await act(() => {
        root.render(<App showUpdater={false} />);
      });
      assertLog(['C (loading...)']);
      expect(root).toMatchRenderedOutput(<span>C (loading...)</span>);

      // Finish the async action. Now the optimistic state is reverted and we
      // switch to the canonical value.
      await act(() => resolveText('Wait before updating to C'));
      assertLog(['Async action ended', 'C']);
      expect(root).toMatchRenderedOutput(<span>C</span>);
    },
  );

  it(
    'updates in an async action are entangled even if useTransition hook ' +
      'is unmounted before it finishes',
    async () => {
      let startTransition;
      function Updater() {
        const [isPending, _start] = useTransition();
        startTransition = _start;
        return (
          <span>
            <Text text={'Pending: ' + isPending} />
          </span>
        );
      }

      let setText;
      function Sibling() {
        const [text, _setText] = useState('A');
        setText = _setText;
        return (
          <span>
            <Text text={text} />
          </span>
        );
      }

      function App({showUpdater}) {
        return (
          <>
            {showUpdater ? <Updater /> : null}
            <Sibling />
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(<App showUpdater={true} />);
      });
      assertLog(['Pending: false', 'A']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>Pending: false</span>
          <span>A</span>
        </>,
      );

      // Start an async action that has multiple updates with async
      // operations in between.
      await act(() => {
        startTransition(async () => {
          Scheduler.log('Async action started');
          startTransition(() => setText('B'));

          await getText('Wait before updating to C');

          Scheduler.log('Async action ended');
          startTransition(() => setText('C'));
        });
      });
      assertLog(['Async action started', 'Pending: true']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>Pending: true</span>
          <span>A</span>
        </>,
      );

      // Delete the component that contains the useTransition hook. This
      // component no longer blocks the transition from completing. But the
      // pending update to Sibling should not be allowed to finish, because it's
      // part of the async action.
      await act(() => {
        root.render(<App showUpdater={false} />);
      });
      assertLog(['A']);
      expect(root).toMatchRenderedOutput(<span>A</span>);

      // Finish the async action. Notice the intermediate B state was never
      // shown, because it was batched with the update that came later in the
      // same action.
      await act(() => resolveText('Wait before updating to C'));
      assertLog(['Async action ended', 'C']);
      expect(root).toMatchRenderedOutput(<span>C</span>);
    },
  );

  it(
    'updates in an async action are entangled even if useTransition hook ' +
      'is unmounted before it finishes (class component)',
    async () => {
      let startTransition;
      function Updater() {
        const [isPending, _start] = useTransition();
        startTransition = _start;
        return (
          <span>
            <Text text={'Pending: ' + isPending} />
          </span>
        );
      }

      let setText;
      class Sibling extends React.Component {
        state = {text: 'A'};
        render() {
          setText = text => this.setState({text});
          return (
            <span>
              <Text text={this.state.text} />
            </span>
          );
        }
      }

      function App({showUpdater}) {
        return (
          <>
            {showUpdater ? <Updater /> : null}
            <Sibling />
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(<App showUpdater={true} />);
      });
      assertLog(['Pending: false', 'A']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>Pending: false</span>
          <span>A</span>
        </>,
      );

      // Start an async action that has multiple updates with async
      // operations in between.
      await act(() => {
        startTransition(async () => {
          Scheduler.log('Async action started');
          startTransition(() => setText('B'));

          await getText('Wait before updating to C');

          Scheduler.log('Async action ended');
          startTransition(() => setText('C'));
        });
      });
      assertLog(['Async action started', 'Pending: true']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>Pending: true</span>
          <span>A</span>
        </>,
      );

      // Delete the component that contains the useTransition hook. This
      // component no longer blocks the transition from completing. But the
      // pending update to Sibling should not be allowed to finish, because it's
      // part of the async action.
      await act(() => {
        root.render(<App showUpdater={false} />);
      });
      assertLog(['A']);
      expect(root).toMatchRenderedOutput(<span>A</span>);

      // Finish the async action. Notice the intermediate B state was never
      // shown, because it was batched with the update that came later in the
      // same action.
      await act(() => resolveText('Wait before updating to C'));
      assertLog(['Async action ended', 'C']);
      expect(root).toMatchRenderedOutput(<span>C</span>);

      // Check that subsequent updates are unaffected.
      await act(() => setText('D'));
      assertLog(['D']);
      expect(root).toMatchRenderedOutput(<span>D</span>);
    },
  );

  it(
    'updates in an async action are entangled even if useTransition hook ' +
      'is unmounted before it finishes (root update)',
    async () => {
      let startTransition;
      function Updater() {
        const [isPending, _start] = useTransition();
        startTransition = _start;
        return (
          <span>
            <Text text={'Pending: ' + isPending} />
          </span>
        );
      }

      let setShowUpdater;
      function App({text}) {
        const [showUpdater, _setShowUpdater] = useState(true);
        setShowUpdater = _setShowUpdater;
        return (
          <>
            {showUpdater ? <Updater /> : null}
            <span>
              <Text text={text} />
            </span>
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(<App text="A" />);
      });
      assertLog(['Pending: false', 'A']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>Pending: false</span>
          <span>A</span>
        </>,
      );

      // Start an async action that has multiple updates with async
      // operations in between.
      await act(() => {
        startTransition(async () => {
          Scheduler.log('Async action started');
          startTransition(() => root.render(<App text="B" />));

          await getText('Wait before updating to C');

          Scheduler.log('Async action ended');
          startTransition(() => root.render(<App text="C" />));
        });
      });
      assertLog(['Async action started', 'Pending: true']);
      expect(root).toMatchRenderedOutput(
        <>
          <span>Pending: true</span>
          <span>A</span>
        </>,
      );

      // Delete the component that contains the useTransition hook. This
      // component no longer blocks the transition from completing. But the
      // pending update to Sibling should not be allowed to finish, because it's
      // part of the async action.
      await act(() => setShowUpdater(false));
      assertLog(['A']);
      expect(root).toMatchRenderedOutput(<span>A</span>);

      // Finish the async action. Notice the intermediate B state was never
      // shown, because it was batched with the update that came later in the
      // same action.
      await act(() => resolveText('Wait before updating to C'));
      assertLog(['Async action ended', 'C']);
      expect(root).toMatchRenderedOutput(<span>C</span>);

      // Check that subsequent updates are unaffected.
      await act(() => root.render(<App text="D" />));
      assertLog(['D']);
      expect(root).toMatchRenderedOutput(<span>D</span>);
    },
  );

  it('React.startTransition supports async actions', async () => {
    const startTransition = React.startTransition;

    function App({text}) {
      return <Text text={text} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App text="A" />);
    });
    assertLog(['A']);

    await act(() => {
      startTransition(async () => {
        // Update to B
        root.render(<App text="B" />);

        // There's an async gap before C is updated
        await getText('Wait before updating to C');
        root.render(<App text="C" />);

        Scheduler.log('Async action ended');
      });
    });
    // The update to B is blocked because the async action hasn't completed yet.
    assertLog([]);
    expect(root).toMatchRenderedOutput('A');

    // Finish the async action
    await act(() => resolveText('Wait before updating to C'));

    // Now both B and C can finish in a single batch.
    assertLog(['Async action ended', 'C']);
    expect(root).toMatchRenderedOutput('C');
  });

  it('useOptimistic works with async actions passed to React.startTransition', async () => {
    const startTransition = React.startTransition;

    let setOptimisticText;
    function App({text: canonicalText}) {
      const [text, _setOptimisticText] = useOptimistic(
        canonicalText,
        (_, optimisticText) => `${optimisticText} (loading...)`,
      );
      setOptimisticText = _setOptimisticText;
      return (
        <span>
          <Text text={text} />
        </span>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App text="Initial" />);
    });
    assertLog(['Initial']);
    expect(root).toMatchRenderedOutput(<span>Initial</span>);

    // Start an async action using the non-hook form of startTransition. The
    // action includes an optimistic update.
    await act(() => {
      startTransition(async () => {
        Scheduler.log('Async action started');
        setOptimisticText('Updated');
        await getText('Yield before updating');
        Scheduler.log('Async action ended');
        startTransition(() => root.render(<App text="Updated" />));
      });
    });
    // Because the action hasn't finished yet, the optimistic UI is shown.
    assertLog(['Async action started', 'Updated (loading...)']);
    expect(root).toMatchRenderedOutput(<span>Updated (loading...)</span>);

    // Finish the async action. The optimistic state is reverted and replaced by
    // the canonical state.
    await act(() => resolveText('Yield before updating'));
    assertLog(['Async action ended', 'Updated']);
    expect(root).toMatchRenderedOutput(<span>Updated</span>);
  });

  it(
    'regression: updates in an action passed to React.startTransition are batched ' +
      'even if there were no updates before the first await',
    async () => {
      // Regression for a bug that occurred in an older, too-clever-by-half
      // implementation of the isomorphic startTransition API. Now, the
      // isomorphic startTransition is literally the composition of every
      // reconciler instance's startTransition, so the behavior is less likely
      // to regress in the future.
      const startTransition = React.startTransition;

      let setOptimisticText;
      function App({text: canonicalText}) {
        const [text, _setOptimisticText] = useOptimistic(
          canonicalText,
          (_, optimisticText) => `${optimisticText} (loading...)`,
        );
        setOptimisticText = _setOptimisticText;
        return (
          <span>
            <Text text={text} />
          </span>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => {
        root.render(<App text="Initial" />);
      });
      assertLog(['Initial']);
      expect(root).toMatchRenderedOutput(<span>Initial</span>);

      // Start an async action using the non-hook form of startTransition. The
      // action includes an optimistic update.
      await act(() => {
        startTransition(async () => {
          Scheduler.log('Async action started');

          // Yield to an async task *before* any updates have occurred.
          await getText('Yield before optimistic update');

          // This optimistic update happens after an async gap. In the
          // regression case, this update was not correctly associated with
          // the outer async action, causing the optimistic update to be
          // immediately reverted.
          setOptimisticText('Updated');

          await getText('Yield before updating');
          Scheduler.log('Async action ended');
          startTransition(() => root.render(<App text="Updated" />));
        });
      });
      assertLog(['Async action started']);

      // Wait for an async gap, then schedule an optimistic update.
      await act(() => resolveText('Yield before optimistic update'));

      // Because the action hasn't finished yet, the optimistic UI is shown.
      assertLog(['Updated (loading...)']);
      expect(root).toMatchRenderedOutput(<span>Updated (loading...)</span>);

      // Finish the async action. The optimistic state is reverted and replaced
      // by the canonical state.
      await act(() => resolveText('Yield before updating'));
      assertLog(['Async action ended', 'Updated']);
      expect(root).toMatchRenderedOutput(<span>Updated</span>);
    },
  );

  it('React.startTransition captures async errors and passes them to reportError', async () => {
    await act(() => {
      React.startTransition(async () => {
        throw new Error('Oops');
      });
    });
    assertLog(['reportError: Oops']);
  });

  it('React.startTransition captures sync errors and passes them to reportError', async () => {
    await act(() => {
      try {
        React.startTransition(() => {
          throw new Error('Oops');
        });
      } catch (e) {
        throw new Error('Should not be reachable.');
      }
    });
    assertLog(['reportError: Oops']);
  });

  // @gate enableOptimisticKey
  it('reconciles against new items when optimisticKey is used', async () => {
    const startTransition = React.startTransition;

    function Item({text}) {
      const [initialText] = React.useState(text);
      return <span>{initialText + '-' + text}</span>;
    }

    let addOptimisticItem;
    function App({items}) {
      const [optimisticItems, _addOptimisticItem] = useOptimistic(
        items,
        (canonicalItems, optimisticText) =>
          canonicalItems.concat({
            id: React.optimisticKey,
            text: optimisticText,
          }),
      );
      addOptimisticItem = _addOptimisticItem;
      return (
        <div>
          {optimisticItems.map(item => (
            <Item key={item.id} text={item.text} />
          ))}
        </div>
      );
    }

    const A = {
      id: 'a',
      text: 'A',
    };

    const B = {
      id: 'b',
      text: 'B',
    };

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App items={[A]} />);
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <span>A-A</span>
      </div>,
    );

    // Start an async action using the non-hook form of startTransition. The
    // action includes an optimistic update.
    await act(() => {
      startTransition(async () => {
        addOptimisticItem('b');
        await getText('Yield before updating');
        startTransition(() => root.render(<App items={[A, B]} />));
      });
    });
    // Because the action hasn't finished yet, the optimistic UI is shown.
    expect(root).toMatchRenderedOutput(
      <div>
        <span>A-A</span>
        <span>b-b</span>
      </div>,
    );

    // Finish the async action. The optimistic state is reverted and replaced by
    // the canonical state. The state is transferred to the new row.
    await act(() => {
      resolveText('Yield before updating');
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <span>A-A</span>
        <span>b-B</span>
      </div>,
    );

    // Move the confirmed item and put a new item in its old position.
    // The confirmed item's state should follow its permanent key.
    // The new item should mount with fresh state.
    const C = {
      id: 'c',
      text: 'C',
    };

    await act(() => {
      root.render(<App items={[B, C]} />);
    });

    expect(root).toMatchRenderedOutput(
      <div>
        <span>b-B</span>
        <span>C-C</span>
      </div>,
    );
  });

  // @gate enableOptimisticKey
  it('stops matching an iterable child by position after optimisticKey is replaced', async () => {
    function Item({text}) {
      const [initialText] = useState(text);
      return initialText;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(new Set([<Item key={React.optimisticKey} text="pending" />]));
    });
    await act(() => {
      root.render(new Set([<Item key="b" text="B" />]));
    });
    expect(root).toMatchRenderedOutput('pending');

    await act(() => {
      root.render(new Set([<Item key="c" text="C" />]));
    });
    expect(root).toMatchRenderedOutput('C');
  });

  it('useOptimistic keeps an update that did not change the state when the render that applied it was thrown away', async () => {
    const startTransition = React.startTransition;
    const useDeferredValue = React.useDeferredValue;

    let setOptimisticName;
    function Name({name}) {
      const [optimisticName, _setOptimisticName] = useOptimistic(name);
      setOptimisticName = _setOptimisticName;
      return <Text text={'Name: ' + optimisticName} />;
    }

    let setName;
    function App() {
      const [name, _setName] = useState('A');
      setName = _setName;
      const deferredName = useDeferredValue(name);
      return (
        <>
          <Name name={deferredName} />
          <Text text="Sibling" />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['Name: A', 'Sibling']);
    expect(root).toMatchRenderedOutput('Name: ASibling');

    // Start an async action with an optimistic update. It stays pending.
    await act(() => {
      startTransition(async () => {
        setOptimisticName('Z');
        await getText('Wait');
      });
    });
    assertLog(['Name: Z']);
    expect(root).toMatchRenderedOutput('Name: ZSibling');

    await act(async () => {
      // The canonical name changes to the optimistic one. In the deferred
      // render, the optimistic update does not change the state.
      setName('Z');
      await waitFor(['Name: Z', 'Sibling', 'Name: Z']);

      // That render is thrown away. The canonical name changes again.
      ReactNoop.flushSync(() => {
        setName('B');
      });
    });
    // The action has not finished, so the optimistic name is still shown.
    assertLog(['Name: Z', 'Sibling', 'Name: Z', 'Sibling']);
    expect(root).toMatchRenderedOutput('Name: ZSibling');

    // Finish the action.
    await act(() => {
      resolveText('Wait');
    });
    assertLog(['Name: B']);
    expect(root).toMatchRenderedOutput('Name: BSibling');
  });

  it('useOptimistic keeps an update that is the same as the passthrough until the action is finished', async () => {
    const startTransition = React.startTransition;

    let setOptimisticName;
    function App({name}) {
      const [optimisticName, _setOptimisticName] = useOptimistic(name);
      setOptimisticName = _setOptimisticName;
      return <Text text={'Name: ' + optimisticName} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App name="A" />);
    });
    assertLog(['Name: A']);
    expect(root).toMatchRenderedOutput('Name: A');

    // Start an async action. The optimistic name is the same as the
    // canonical one.
    await act(() => {
      startTransition(async () => {
        setOptimisticName('A');
        await getText('Wait');
      });
    });
    assertLog([]);
    expect(root).toMatchRenderedOutput('Name: A');

    // The canonical name changes. The action has not finished, so the
    // optimistic name is still shown.
    await act(() => {
      root.render(<App name="B" />);
    });
    assertLog(['Name: A']);
    expect(root).toMatchRenderedOutput('Name: A');

    // Finish the action.
    await act(() => {
      resolveText('Wait');
    });
    assertLog(['Name: B']);
    expect(root).toMatchRenderedOutput('Name: B');
  });

  it('useOptimistic reverts an update when the render that applied it was thrown away', async () => {
    const Suspense = React.Suspense;
    const startTransition = React.startTransition;

    let setOptimisticText;
    function App() {
      const [optimisticText, _setOptimisticText] = useOptimistic('A');
      setOptimisticText = _setOptimisticText;
      return <AsyncText text={optimisticText} />;
    }

    const root = ReactNoop.createRoot();
    resolveText('A');
    await act(() => {
      root.render(
        <Suspense fallback={<Text text="Loading..." />}>
          <App />
        </Suspense>,
      );
    });
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');

    // Start an async action. The optimistic text suspends. The boundary is
    // above the component, so the work on the component is thrown away.
    await act(() => {
      startTransition(async () => {
        setOptimisticText('B');
        await getText('Wait');
      });
    });
    assertLog([
      'Suspend! [B]',
      'Loading...',
      // The content is tried again behind the fallback. The action has not
      // finished, so it still has the optimistic update.
      'Suspend! [B]',
    ]);
    expect(root).toMatchRenderedOutput('Loading...');

    // Finish the action. The optimistic update is reverted.
    await act(() => {
      resolveText('Wait');
    });
    assertLog([]);
    expect(root).toMatchRenderedOutput('A');

    // The optimistic text is never shown.
    await act(() => {
      resolveText('B');
    });
    assertLog([]);
    expect(root).toMatchRenderedOutput('A');
  });

  it('urgent reveal of an Activity does not suspend on an action that has not finished', async () => {
    let setCount;
    function Tab() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      return <Text text={'Count: ' + count} />;
    }

    let setMode;
    function App() {
      const [mode, _setMode] = useState('visible');
      setMode = _setMode;
      return (
        <React.Suspense fallback={<Text text="Loading" />}>
          <React.Activity mode={mode}>
            <Tab />
          </React.Activity>
        </React.Suspense>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Count: 0']);

    // An action updates the tab. The update waits for the action to finish.
    await act(() => {
      React.startTransition(async () => {
        setCount(1);
        await getText('Wait');
      });
    });
    assertLog(['Loading']);
    expect(root).toMatchRenderedOutput('Count: 0');

    // Hide the tab. The lane of the action renders around it.
    await act(() => setMode('hidden'));
    assertLog([]);

    // Reveal the tab before the action has finished. It shows what it showed
    // before, not a fallback.
    await act(() => {
      ReactNoop.flushSync(() => setMode('visible'));
      assertLog(['Count: 0']);
      expect(root).toMatchRenderedOutput('Count: 0');
    });
    assertLog(['Loading']);
    expect(root).toMatchRenderedOutput('Count: 0');

    await act(() => resolveText('Wait'));
    assertLog(['Count: 1']);
    expect(root).toMatchRenderedOutput('Count: 1');
  });

  it('urgent reveal of an Activity does not suspend on the pending state of its own action', async () => {
    let startAction;
    function Tab() {
      const [isPending, _startAction] = useTransition();
      startAction = _startAction;
      return <Text text={'Pending: ' + isPending} />;
    }

    let setMode;
    function App() {
      const [mode, _setMode] = useState('visible');
      setMode = _setMode;
      return (
        <React.Suspense fallback={<Text text="Loading" />}>
          <React.Activity mode={mode}>
            <Tab />
          </React.Activity>
        </React.Suspense>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Pending: false']);

    await act(() => {
      startAction(async () => {
        await getText('Wait');
      });
    });
    assertLog(['Pending: true', 'Loading']);
    expect(root).toMatchRenderedOutput('Pending: true');

    await act(() => setMode('hidden'));
    assertLog([]);

    await act(() => {
      ReactNoop.flushSync(() => setMode('visible'));
      assertLog(['Pending: true']);
      expect(root).toMatchRenderedOutput('Pending: true');
    });
    assertLog(['Loading']);
    expect(root).toMatchRenderedOutput('Pending: true');

    await act(() => resolveText('Wait'));
    assertLog(['Pending: false']);
    expect(root).toMatchRenderedOutput('Pending: false');
  });

  it('urgent reveal of an Activity does not suspend on an action that updated it while it was hidden', async () => {
    let setCount;
    function Tab() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      return <Text text={'Count: ' + count} />;
    }

    let setMode;
    function App() {
      const [mode, _setMode] = useState('visible');
      setMode = _setMode;
      return (
        <React.Suspense fallback={<Text text="Loading" />}>
          <React.Activity mode={mode}>
            <Tab />
          </React.Activity>
        </React.Suspense>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Count: 0']);

    await act(() => setMode('hidden'));
    assertLog(['Count: 0']);

    // An action updates the hidden tab. The lane of the action renders
    // around it and finishes, so the update is no longer marked as hidden.
    await act(() => {
      React.startTransition(async () => {
        setCount(1);
        await getText('Wait');
      });
    });
    assertLog([]);

    await act(() => {
      ReactNoop.flushSync(() => setMode('visible'));
      assertLog(['Count: 0']);
      expect(root).toMatchRenderedOutput('Count: 0');
    });
    assertLog(['Loading']);
    expect(root).toMatchRenderedOutput('Count: 0');

    await act(() => resolveText('Wait'));
    assertLog(['Count: 1']);
    expect(root).toMatchRenderedOutput('Count: 1');
  });

  it('content behind a fallback is shown without waiting for an action that has not finished', async () => {
    let setCount;
    function Tab() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      return <Text text={'Count: ' + count} />;
    }

    let setStep;
    function App() {
      const [step, _setStep] = useState(0);
      setStep = _setStep;
      return (
        <React.Suspense fallback={<Text text="Loading" />}>
          {step === 0 ? <Text text="A" /> : <AsyncText text="B" />}
          <Tab />
        </React.Suspense>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A', 'Count: 0']);

    // The boundary shows its fallback. The counter is kept behind it.
    await act(() => setStep(1));
    assertLog(['Suspend! [B]', 'Loading', 'Suspend! [B]', 'Count: 0']);
    expect(root).toMatchRenderedOutput('Loading');

    // An action updates the counter.
    await act(() => {
      React.startTransition(async () => {
        setCount(1);
        await getText('Wait');
      });
    });
    assertLog(['Suspend! [B]', 'Suspend! [B]']);

    // The data arrives before the action has finished. The content is shown
    // without the update from the action.
    await act(() => resolveText('B'));
    assertLog(['B', 'B', 'Count: 0', 'Loading']);
    expect(root).toMatchRenderedOutput('BCount: 0');

    await act(() => resolveText('Wait'));
    assertLog(['Count: 1']);
    expect(root).toMatchRenderedOutput('BCount: 1');
  });

  it('urgent reveal of an Activity does not leave out an update of a transition that has committed', async () => {
    async function revealDuringAction(transitionCount, isClass) {
      let setOuter;
      function Outer() {
        const [step, _setOuter] = useState(0);
        setOuter = _setOuter;
        return <span>{'Outer: ' + step}</span>;
      }

      let setTab;
      function FunctionTab() {
        const [step, _setTab] = useState(0);
        setTab = _setTab;
        return <span>{'Tab: ' + step}</span>;
      }
      class ClassTab extends React.Component {
        state = {step: 0};
        render() {
          setTab = step => this.setState({step});
          return <span>{'Tab: ' + this.state.step}</span>;
        }
      }
      const Tab = isClass ? ClassTab : FunctionTab;

      let setOther;
      function Other() {
        const [, _setOther] = useState(0);
        setOther = _setOther;
        return null;
      }

      let resolveData;
      const data = new Promise(resolve => (resolveData = resolve));
      function Blocker({isBlocked}) {
        if (isBlocked) {
          React.use(data);
        }
        return null;
      }

      let setMode;
      let setIsBlocked;
      function App() {
        const [mode, _setMode] = useState('hidden');
        const [isBlocked, _setIsBlocked] = useState(false);
        setMode = _setMode;
        setIsBlocked = _setIsBlocked;
        return (
          <React.Suspense fallback="Loading">
            <Outer />
            <Other />
            <React.Activity mode={mode}>
              <Tab />
              <Blocker isBlocked={isBlocked} />
            </React.Activity>
          </React.Suspense>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));

      // A transition updates the hidden tab and the content around it. It
      // commits. The hidden tab can't be prerendered, so it still has
      // the update.
      await act(() => {
        React.startTransition(() => {
          setOuter(1);
          setTab(1);
          setIsBlocked(true);
        });
      });
      expect(root).toMatchRenderedOutput(
        <>
          <span>Outer: 1</span>
          <span hidden={true}>Tab: 0</span>
        </>,
      );

      for (let j = 0; j < transitionCount; j++) {
        await act(() => React.startTransition(() => setOther(j + 1)));
      }

      // An action starts. It has nothing to do with the tab.
      let finishAction;
      await act(() => {
        React.startTransition(async () => {
          setOther(100);
          await new Promise(resolve => (finishAction = resolve));
        });
      });

      // Reveal the tab before the action has finished.
      await act(async () => {
        resolveData();
        await data;
        ReactNoop.flushSync(() => setMode('visible'));
        // The update to the tab was committed with the update to the content
        // around it, so the tab is shown with it. It does not wait for the
        // action, even if the action has the same lane as the update.
        expect(root).toMatchRenderedOutput(
          <>
            <span>Outer: 1</span>
            <span>Tab: 1</span>
          </>,
        );
      });

      await act(() => finishAction());
      expect(root).toMatchRenderedOutput(
        <>
          <span>Outer: 1</span>
          <span>Tab: 1</span>
        </>,
      );
    }

    // Transition lanes are reused. Repeat this with a different number of
    // transitions in between, so that one of the actions gets the lane of the
    // transition that updated the hidden tab.
    for (let i = 0; i < 12; i++) {
      await revealDuringAction(i, false);
    }
    // A class component has its own update queue, with the same check.
    for (let i = 0; i < 12; i++) {
      await revealDuringAction(i, true);
    }
  });

  it('urgent reveal of an Activity does not show a fallback inside it for an action that has not finished', async () => {
    let setCount;
    function Tab() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      return <Text text={'Count: ' + count} />;
    }

    let setMode;
    function App() {
      const [mode, _setMode] = useState('visible');
      setMode = _setMode;
      return (
        <React.Activity mode={mode}>
          <React.Suspense fallback={<Text text="Loading" />}>
            <Tab />
          </React.Suspense>
        </React.Activity>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Count: 0']);

    // An action updates the tab. The update waits for the action to finish.
    await act(() => {
      React.startTransition(async () => {
        setCount(1);
        await getText('Wait');
      });
    });
    assertLog(['Loading']);
    expect(root).toMatchRenderedOutput('Count: 0');

    // Hide the tab.
    await act(() => setMode('hidden'));
    assertLog([]);

    // Reveal the tab before the action has finished. It shows what it showed
    // before, not the fallback of the boundary inside it.
    await act(() => {
      ReactNoop.flushSync(() => setMode('visible'));
      assertLog(['Count: 0']);
      expect(root).toMatchRenderedOutput('Count: 0');
    });
    assertLog(['Loading']);
    expect(root).toMatchRenderedOutput('Count: 0');

    await act(() => resolveText('Wait'));
    assertLog(['Count: 1']);
    expect(root).toMatchRenderedOutput('Count: 1');
  });

  it('urgent reveal of an Activity does not show a fallback inside it for a class component updated by an action that has not finished', async () => {
    let tab;
    class Tab extends React.Component {
      state = {count: 0};
      render() {
        tab = this;
        return <Text text={'Count: ' + this.state.count} />;
      }
    }

    let setMode;
    function App() {
      const [mode, _setMode] = useState('visible');
      setMode = _setMode;
      return (
        <React.Activity mode={mode}>
          <React.Suspense fallback={<Text text="Loading" />}>
            <Tab />
          </React.Suspense>
        </React.Activity>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Count: 0']);

    // An action updates the tab. The update waits for the action to finish.
    await act(() => {
      React.startTransition(async () => {
        tab.setState({count: 1});
        await getText('Wait');
      });
    });
    assertLog(['Loading']);
    expect(root).toMatchRenderedOutput('Count: 0');

    // Hide the tab.
    await act(() => setMode('hidden'));
    assertLog([]);

    // Reveal the tab before the action has finished. It shows what it showed
    // before, not the fallback of the boundary inside it.
    await act(() => {
      ReactNoop.flushSync(() => setMode('visible'));
      assertLog(['Count: 0']);
      expect(root).toMatchRenderedOutput('Count: 0');
    });
    assertLog(['Loading']);
    expect(root).toMatchRenderedOutput('Count: 0');

    await act(() => resolveText('Wait'));
    assertLog(['Count: 1']);
    expect(root).toMatchRenderedOutput('Count: 1');
  });

  it('an update in an action is not shown before the action has finished if it did not change the state at first', async () => {
    let setCount;
    function App() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      return <Text text={'Count: ' + count} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Count: 0']);

    await act(() => {
      // An update that renders later.
      ReactNoop.idleUpdates(() => setCount(n => n + 1));
      // An update in an action. It changes the count only after the update
      // above has been applied.
      React.startTransition(async () => {
        setCount(n => (n === 1 ? 10 : n));
        await getText('Wait');
      });
    });
    // The action has not finished, so its update is not shown. The first
    // update is idle, so it waits behind the transition.
    assertLog([]);
    expect(root).toMatchRenderedOutput('Count: 0');

    await act(() => resolveText('Wait'));
    assertLog(['Count: 10']);
    expect(root).toMatchRenderedOutput('Count: 10');
  });

  it('urgent reveal of an Activity keeps an optimistic update of an action that has not finished', async () => {
    async function revealDuringAction(transitionCount) {
      let setOuter;
      function Outer() {
        const [step, _setOuter] = useState(0);
        setOuter = _setOuter;
        return <span>{'Outer: ' + step}</span>;
      }

      let setOptimisticText;
      function Tab() {
        const [text, _setOptimisticText] = useOptimistic('Saved');
        setOptimisticText = _setOptimisticText;
        return <span>{'Tab: ' + text}</span>;
      }

      let setOther;
      function Other() {
        const [, _setOther] = useState(0);
        setOther = _setOther;
        return null;
      }

      let resolveData;
      const data = new Promise(resolve => (resolveData = resolve));
      function Blocker({isBlocked}) {
        if (isBlocked) {
          React.use(data);
        }
        return null;
      }

      let setMode;
      let setIsBlocked;
      function App() {
        const [mode, _setMode] = useState('hidden');
        const [isBlocked, _setIsBlocked] = useState(false);
        setMode = _setMode;
        setIsBlocked = _setIsBlocked;
        return (
          <React.Suspense fallback="Loading">
            <Outer />
            <Other />
            <React.Activity mode={mode}>
              <Tab />
              <Blocker isBlocked={isBlocked} />
            </React.Activity>
          </React.Suspense>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));

      // A transition commits around the hidden tab. The hidden tab can't be
      // prerendered, so it still has to render the lane of the transition
      // when it is revealed.
      await act(() => {
        React.startTransition(() => {
          setOuter(1);
          setIsBlocked(true);
        });
      });

      for (let j = 0; j < transitionCount; j++) {
        await act(() => React.startTransition(() => setOther(j + 1)));
      }

      // An action makes an optimistic update to the hidden tab.
      let finishAction;
      await act(() => {
        React.startTransition(async () => {
          setOptimisticText('Saving');
          await new Promise(resolve => (finishAction = resolve));
        });
      });

      // Reveal the tab before the action has finished. The optimistic update
      // is shown, even if the action has the same lane as the transition
      // that the tab has to catch up with.
      await act(async () => {
        resolveData();
        await data;
        ReactNoop.flushSync(() => setMode('visible'));
        expect(root).toMatchRenderedOutput(
          <>
            <span>Outer: 1</span>
            <span>Tab: Saving</span>
          </>,
        );
      });
      expect(root).toMatchRenderedOutput(
        <>
          <span>Outer: 1</span>
          <span>Tab: Saving</span>
        </>,
      );

      await act(() => finishAction());
      expect(root).toMatchRenderedOutput(
        <>
          <span>Outer: 1</span>
          <span>Tab: Saved</span>
        </>,
      );
    }

    // Transition lanes are reused. Repeat this with a different number of
    // transitions in between, so that one of the actions gets the lane of the
    // transition that committed around the hidden tab.
    for (let i = 0; i < 12; i++) {
      await revealDuringAction(i);
    }
  });

  it('urgent reveal of an Activity reverts an optimistic update of an action that has finished', async () => {
    async function revealDuringAction(transitionCount) {
      let setOptimisticText;
      function Tab() {
        const [text, _setOptimisticText] = useOptimistic('Saved');
        setOptimisticText = _setOptimisticText;
        return <span>{'Tab: ' + text}</span>;
      }

      let setOther;
      function Other() {
        const [, _setOther] = useState(0);
        setOther = _setOther;
        return null;
      }

      let resolveData;
      const data = new Promise(resolve => (resolveData = resolve));
      function Blocker({isBlocked}) {
        if (isBlocked) {
          React.use(data);
        }
        return null;
      }

      let setMode;
      let setIsBlocked;
      function App() {
        const [mode, _setMode] = useState('hidden');
        const [isBlocked, _setIsBlocked] = useState(false);
        setMode = _setMode;
        setIsBlocked = _setIsBlocked;
        return (
          <React.Suspense fallback="Loading">
            <Other />
            <React.Activity mode={mode}>
              <Tab />
              <Blocker isBlocked={isBlocked} />
            </React.Activity>
          </React.Suspense>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      await act(() => setIsBlocked(true));

      // An action makes an optimistic update to the hidden tab, and
      // finishes. The hidden tab can't be prerendered, so the update is
      // still in its queue.
      let finishFirstAction;
      await act(() => {
        React.startTransition(async () => {
          setOptimisticText('Saving');
          setOther(-1);
          await new Promise(resolve => (finishFirstAction = resolve));
        });
      });
      await act(() => finishFirstAction());

      for (let j = 0; j < transitionCount; j++) {
        await act(() => React.startTransition(() => setOther(j + 1)));
      }

      // Another action starts. It has nothing to do with the tab.
      let finishAction;
      await act(() => {
        React.startTransition(async () => {
          setOther(100);
          await new Promise(resolve => (finishAction = resolve));
        });
      });

      // Reveal the tab before the second action has finished. The optimistic
      // update of the first action is gone, even if the second action has
      // the same lane as the first.
      await act(async () => {
        resolveData();
        await data;
        ReactNoop.flushSync(() => setMode('visible'));
        expect(root).toMatchRenderedOutput(<span>Tab: Saved</span>);
      });

      await act(() => finishAction());
      expect(root).toMatchRenderedOutput(<span>Tab: Saved</span>);
    }

    for (let i = 0; i < 12; i++) {
      await revealDuringAction(i);
    }
  });
});
