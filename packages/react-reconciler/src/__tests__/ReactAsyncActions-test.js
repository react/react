let React;
let ReactNoop;
let Scheduler;
let act;
let assertLog;
let useTransition;
let useState;
let useOptimistic;
let useOptimisticTransition;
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
    assertConsoleErrorDev =
      require('internal-test-utils').assertConsoleErrorDev;
    useTransition = React.useTransition;
    useState = React.useState;
    useOptimistic = React.useOptimistic;
    useOptimisticTransition = React.unstable_useOptimisticTransition;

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
  });

  // @gate enableOptimisticTransitions
  it(
    'an optimistic transition update is reverted when the canonical ' +
      'update renders',
    async () => {
      const startTransition = React.startTransition;

      let setOptimisticText;
      function App({text}) {
        const [optimisticText, _setOptimisticText] =
          useOptimisticTransition(text);
        setOptimisticText = _setOptimisticText;
        return <AsyncText text={optimisticText} />;
      }

      const root = ReactNoop.createRoot();
      resolveText('A');
      await act(() => root.render(<App text="A" />));
      assertLog(['A']);
      expect(root).toMatchRenderedOutput('A');

      // Start an async action with an optimistic transition. The optimistic
      // screen suspends because its data hasn't loaded yet. Because the
      // update renders on a transition lane, we stay on the current screen.
      await act(() => {
        startTransition(async () => {
          setOptimisticText('B');
          await getText('Wait for action to finish');
          startTransition(() => root.render(<App text="C" />));
        });
      });
      assertLog(['Suspend! [B]']);
      expect(root).toMatchRenderedOutput('A');

      // The data for the optimistic screen loads. The optimistic state
      // commits while the action is still pending.
      await act(() => resolveText('B'));
      assertLog(['B']);
      expect(root).toMatchRenderedOutput('B');

      // Finish the action. The canonical update and the revert of the
      // optimistic state commit together, in a single render.
      resolveText('C');
      await act(() => resolveText('Wait for action to finish'));
      assertLog(['C']);
      expect(root).toMatchRenderedOutput('C');
    },
  );

  // @gate enableOptimisticTransitions
  it(
    'if the canonical render suspends, the committed optimistic state ' +
      'stays on screen',
    async () => {
      const startTransition = React.startTransition;

      let setOptimisticText;
      function App({text}) {
        const [optimisticText, _setOptimisticText] =
          useOptimisticTransition(text);
        setOptimisticText = _setOptimisticText;
        return <AsyncText text={optimisticText} />;
      }

      const root = ReactNoop.createRoot();
      resolveText('A');
      await act(() => root.render(<App text="A" />));
      assertLog(['A']);
      expect(root).toMatchRenderedOutput('A');

      // Start an async action with an optimistic transition whose data is
      // already available (e.g. a partially prerendered screen).
      resolveText('B');
      await act(() => {
        startTransition(async () => {
          setOptimisticText('B');
          await getText('Wait for action to finish');
          startTransition(() => root.render(<App text="C" />));
        });
      });
      // The optimistic screen commits while the action is still pending.
      assertLog(['B']);
      expect(root).toMatchRenderedOutput('B');

      // Finish the action. The canonical render reverts the optimistic state,
      // but the canonical data hasn't loaded, so it suspends, like any other
      // transition. The optimistic screen stays visible.
      await act(() => resolveText('Wait for action to finish'));
      assertLog(['Suspend! [C]']);
      expect(root).toMatchRenderedOutput('B');

      // When the canonical data loads, the canonical screen replaces the
      // optimistic one.
      await act(() => resolveText('C'));
      assertLog(['C']);
      expect(root).toMatchRenderedOutput('C');
    },
  );

  // @gate enableOptimisticTransitions
  it(
    'an optimistic transition does not hide visible content behind a ' +
      'Suspense fallback',
    async () => {
      const startTransition = React.startTransition;

      let setOptimisticText;
      function Content({text}) {
        const [optimisticText, _setOptimisticText] =
          useOptimisticTransition(text);
        setOptimisticText = _setOptimisticText;
        return <AsyncText text={optimisticText} />;
      }

      function App({text}) {
        return (
          <React.Suspense fallback={<Text text="Loading..." />}>
            <Content text={text} />
          </React.Suspense>
        );
      }

      const root = ReactNoop.createRoot();
      resolveText('A');
      await act(() => root.render(<App text="A" />));
      assertLog(['A']);
      expect(root).toMatchRenderedOutput('A');

      // The optimistic screen suspends. Because it's a transition, the
      // current screen stays visible instead of the fallback.
      await act(() => {
        startTransition(async () => {
          setOptimisticText('B');
          await getText('Wait for action to finish');
        });
      });
      assertLog([
        // The canonical render is attempted first. It's blocked by the
        // pending action.
        'Loading...',
        // Then the optimistic render. It's blocked by its data.
        'Suspend! [B]',
        'Loading...',
      ]);
      // Neither attempt commits a fallback.
      expect(root).toMatchRenderedOutput('A');

      await act(() => resolveText('B'));
      assertLog([
        'B',
        // After the commit, the canonical render is attempted again. It's
        // still blocked by the pending action.
        'Loading...',
      ]);
      expect(root).toMatchRenderedOutput('B');

      await act(() => resolveText('Wait for action to finish'));
      assertLog(['A']);
      expect(root).toMatchRenderedOutput('A');
    },
  );

  // @gate enableOptimisticTransitions
  it(
    'an optimistic transition that has not committed is dropped when the ' +
      'action finishes, even if the action has no other updates',
    async () => {
      const startTransition = React.startTransition;

      let setOptimisticText;
      function App({text}) {
        const [optimisticText, _setOptimisticText] =
          useOptimisticTransition(text);
        setOptimisticText = _setOptimisticText;
        return <AsyncText text={optimisticText} />;
      }

      const root = ReactNoop.createRoot();
      resolveText('A');
      await act(() => root.render(<App text="A" />));
      assertLog(['A']);

      await act(() => {
        startTransition(async () => {
          setOptimisticText('B');
          await getText('Wait for action to finish');
        });
      });
      assertLog(['Suspend! [B]']);
      expect(root).toMatchRenderedOutput('A');

      await act(() => resolveText('Wait for action to finish'));
      assertLog([]);
      expect(root).toMatchRenderedOutput('A');

      // The optimistic update was dropped when the action finished. It does
      // not appear once its data loads.
      await act(() => resolveText('B'));
      assertLog([]);
      expect(root).toMatchRenderedOutput('A');
    },
  );

  // @gate enableOptimisticTransitions
  it(
    'an optimistic transition is never applied on top of the canonical ' +
      'state of its own action',
    async () => {
      // The reducer is not idempotent: if the optimistic update were applied
      // on top of the canonical list, the item would appear twice.
      const startTransition = React.startTransition;

      let addOptimisticItem;
      function App({items}) {
        const [optimisticItems, _addOptimisticItem] = useOptimisticTransition(
          items,
          (canonicalItems, optimisticText) =>
            canonicalItems.concat(optimisticText),
        );
        addOptimisticItem = _addOptimisticItem;
        return <Text text={optimisticItems.join(', ')} />;
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App items={['A']} />));
      assertLog(['A']);

      await act(() => {
        startTransition(async () => {
          addOptimisticItem('B');
          await getText('Wait for action to finish');
          startTransition(() => root.render(<App items={['A', 'B']} />));
        });
      });
      // The optimistic append commits while the action is pending.
      assertLog(['A, B']);
      expect(root).toMatchRenderedOutput('A, B');

      await act(() => resolveText('Wait for action to finish'));
      assertLog(['A, B']);
      expect(root).toMatchRenderedOutput('A, B');
    },
  );

  // @gate enableOptimisticTransitions
  it(
    'optimistic transitions to the same hook are entangled: an earlier one ' +
      'never renders without the subsequent ones',
    async () => {
      const startTransition = React.startTransition;

      let setText;
      let setOptimisticText;
      function App() {
        const [text, _setText] = useState('A');
        const [optimisticText, _setOptimisticText] =
          useOptimisticTransition(text);
        setText = _setText;
        setOptimisticText = _setOptimisticText;
        return <AsyncText text={optimisticText} />;
      }

      const root = ReactNoop.createRoot();
      resolveText('A');
      await act(() => root.render(<App />));
      assertLog(['A']);
      expect(root).toMatchRenderedOutput('A');

      // Start a transition with an optimistic transition. Neither the
      // canonical screen nor the optimistic screen has loaded.
      await act(() => {
        startTransition(() => {
          setOptimisticText('One');
          setText('B');
        });
      });
      assertLog([
        // The canonical render is attempted first.
        'Suspend! [B]',
        // The canonical render is blocked, so we try the optimistic one.
        'Suspend! [One]',
      ]);
      expect(root).toMatchRenderedOutput('A');

      // Start another transition, with another optimistic transition to the
      // same hook. Its data hasn't loaded either.
      await act(() => {
        startTransition(() => {
          setOptimisticText('Two');
          setText('C');
        });
      });
      assertLog(['Suspend! [C]', 'Suspend! [Two]']);
      expect(root).toMatchRenderedOutput('A');

      // The data for the first optimistic update loads, pinging the lane it
      // was suspended on. Because the optimistic transitions on a hook are
      // entangled, the render also includes the newer update, which is still
      // missing its data. Stale 'One' must never appear.
      await act(() => resolveText('One'));
      assertLog(['Suspend! [Two]']);
      expect(root).toMatchRenderedOutput('A');

      // The data for the second optimistic update loads. Now the latest
      // optimistic state commits.
      await act(() => resolveText('Two'));
      assertLog(['Two', 'Suspend! [C]']);
      expect(root).toMatchRenderedOutput('Two');

      await act(() => resolveText('C'));
      assertLog(['C']);
      expect(root).toMatchRenderedOutput('C');
    },
  );

  // @gate enableOptimisticTransitions
  it(
    'useTransition isPending reverts when the optimistic transition ' +
      'commits, while the action is still pending',
    async () => {
      let start;
      let setOptimisticText;
      function App({text}) {
        const [isPending, _start] = useTransition();
        const [optimisticText, _setOptimisticText] =
          useOptimisticTransition(text);
        start = _start;
        setOptimisticText = _setOptimisticText;
        return (
          <>
            <Text text={'Pending: ' + isPending} />
            <AsyncText text={optimisticText} />
          </>
        );
      }

      const root = ReactNoop.createRoot();
      resolveText('A');
      resolveText('B');
      await act(() => root.render(<App text="A" />));
      assertLog(['Pending: false', 'A']);

      await act(() => {
        start(async () => {
          setOptimisticText('B');
          await getText('Wait for action to finish');
          React.startTransition(() => root.render(<App text="B" />));
        });
      });
      assertLog([
        // isPending is an urgent optimistic update.
        'Pending: true',
        'A',
        // The optimistic transition is the next screen. It replaces the
        // pending state of the previous screen.
        'Pending: false',
        'B',
      ]);
      expect(root).toMatchRenderedOutput('Pending: falseB');

      await act(() => resolveText('Wait for action to finish'));
      assertLog(['Pending: false', 'B']);
      expect(root).toMatchRenderedOutput('Pending: falseB');
    },
  );

  // @gate enableOptimisticTransitions
  it('reverts the optimistic transition if the action errors', async () => {
    const startTransition = React.startTransition;

    let setOptimisticText;
    function App({text}) {
      const [optimisticText, _setOptimisticText] =
        useOptimisticTransition(text);
      setOptimisticText = _setOptimisticText;
      return <AsyncText text={optimisticText} />;
    }

    const root = ReactNoop.createRoot();
    resolveText('A');
    resolveText('B');
    await act(() => root.render(<App text="A" />));
    assertLog(['A']);

    await act(() => {
      startTransition(async () => {
        setOptimisticText('B');
        await getText('Wait for action to finish');
        throw new Error('Oops!');
      });
    });
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');

    // The action errors. The optimistic state is reverted and the error is
    // reported.
    await act(() => resolveText('Wait for action to finish'));
    assertLog(['reportError: Oops!', 'A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableOptimisticTransitions
  it('unmounting a pending optimistic transition does not crash', async () => {
    const startTransition = React.startTransition;

    let setOptimisticText;
    function Content({text}) {
      const [optimisticText, _setOptimisticText] =
        useOptimisticTransition(text);
      setOptimisticText = _setOptimisticText;
      return <AsyncText text={optimisticText} />;
    }

    const root = ReactNoop.createRoot();
    resolveText('A');
    resolveText('B');
    await act(() => root.render(<Content text="A" />));
    assertLog(['A']);

    await act(() => {
      startTransition(async () => {
        setOptimisticText('B');
        await getText('Wait for action to finish');
      });
    });
    assertLog(['B']);

    // Unmount the component while its optimistic transition is pending.
    await act(() => root.render(<Text text="Empty" />));
    assertLog(['Empty']);

    // Finishing the action is a no-op.
    await act(() => resolveText('Wait for action to finish'));
    assertLog([]);
    expect(root).toMatchRenderedOutput('Empty');
  });

  // @gate enableOptimisticTransitions
  it(
    'an urgent canonical update from an unrelated source rebases under ' +
      'the optimistic transition',
    async () => {
      const startTransition = React.startTransition;

      let setCanonicalText;
      let setOptimisticText;
      function App() {
        const [text, _setText] = useState('A');
        const [optimisticText, _setOptimisticText] =
          useOptimisticTransition(text);
        setCanonicalText = _setText;
        setOptimisticText = _setOptimisticText;
        return <AsyncText text={optimisticText} />;
      }

      const root = ReactNoop.createRoot();
      resolveText('A');
      resolveText('B');
      resolveText('C');
      await act(() => root.render(<App />));
      assertLog(['A']);

      await act(() => {
        startTransition(async () => {
          setOptimisticText('B');
          await getText('Wait for action to finish');
        });
      });
      assertLog(['B']);
      expect(root).toMatchRenderedOutput('B');

      // An urgent canonical update from outside the action. The optimistic
      // state stays applied on top of the new canonical state; there is no
      // flash of 'C'.
      await act(() => setCanonicalText('C'));
      assertLog(['B']);
      expect(root).toMatchRenderedOutput('B');

      // When the action finishes, the optimistic state is reverted, revealing
      // the latest canonical state.
      await act(() => resolveText('Wait for action to finish'));
      assertLog(['C']);
      expect(root).toMatchRenderedOutput('C');
    },
  );

  // @gate enableOptimisticTransitions
  it(
    'an optimistic transition in a synchronous transition never appears ' +
      'if the canonical render is not blocked',
    async () => {
      // The canonical render is attempted before the optimistic one. With no
      // async action and no suspended data, nothing blocks it, so the
      // optimistic state is reverted before it ever renders.
      const startTransition = React.startTransition;

      let setText;
      let setOptimisticText;
      function App() {
        const [text, _setText] = useState('A');
        const [optimisticText, _setOptimisticText] =
          useOptimisticTransition(text);
        setText = _setText;
        setOptimisticText = _setOptimisticText;
        return <Text text={optimisticText} />;
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['A']);

      await act(() => {
        startTransition(() => {
          setOptimisticText('B (optimistic)');
          setText('B');
        });
      });
      assertLog(['B']);
      expect(root).toMatchRenderedOutput('B');
    },
  );

  // @gate enableOptimisticTransitions
  it(
    'an optimistic transition update that an urgent render skipped is still ' +
      'dropped when its transition renders',
    async () => {
      let setCount;
      let setOptimisticText;
      function Content({text}) {
        const [count, _setCount] = useState(0);
        const [optimisticText, _setOptimisticText] =
          useOptimisticTransition(text);
        setCount = _setCount;
        setOptimisticText = _setOptimisticText;
        return <Text text={optimisticText + count} />;
      }

      let setOtherText;
      function Other() {
        const [otherText, _setOtherText] = useState('x');
        setOtherText = _setOtherText;
        return <Text text={otherText} />;
      }

      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <>
            <Content text="A" />
            <Other />
          </>,
        ),
      );
      assertLog(['A0', 'x']);

      await act(() => {
        React.startTransition(() => {
          setOptimisticText('B');
          setOtherText('y');
        });
        // An urgent update to the same component renders first, and skips the
        // optimistic transition update.
        setCount(1);
      });
      // The transition isn't blocked, so it renders next. It still visits the
      // component and drops the optimistic transition update, so the
      // optimistic version never shows, not even after the transition
      // commits.
      assertLog(['A1', 'y']);
      expect(root).toMatchRenderedOutput('A1y');
    },
  );

  // Renders an urgent pending state, and content with an optimistic
  // transition in a different component. Used by the tests below about which
  // urgent optimistic updates an optimistic transition update reverts.
  async function renderPendingStateAndContent() {
    let setIsPending;
    function PendingIndicator() {
      const [isPending, _setIsPending] = useOptimistic(false);
      setIsPending = _setIsPending;
      return <Text text={'Pending: ' + isPending} />;
    }

    let setOptimisticText;
    const Content = React.memo(function Content({text}) {
      const [optimisticText, _setOptimisticText] =
        useOptimisticTransition(text);
      setOptimisticText = _setOptimisticText;
      return <AsyncText text={optimisticText} />;
    });

    const indicator = <PendingIndicator />;
    function App({text}) {
      return (
        <>
          {indicator}
          <Content text={text} />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    resolveText('A');
    resolveText('B');
    await act(() => root.render(<App text="A" />));
    assertLog(['Pending: false', 'A']);
    expect(root).toMatchRenderedOutput('Pending: falseA');
    return {
      root,
      App,
      setIsPending: value => setIsPending(value),
      setOptimisticText: value => setOptimisticText(value),
    };
  }

  // @gate enableOptimisticTransitions
  it(
    'an optimistic transition update does not revert urgent optimistic ' +
      'updates from a different startTransition, even if they share a lane',
    async () => {
      const startTransition = React.startTransition;
      const {root, setIsPending, setOptimisticText} =
        await renderPendingStateAndContent();

      // An async action sets an urgent optimistic update.
      await act(() => {
        startTransition(async () => {
          setIsPending(true);
          await getText('Wait for action to finish');
        });
      });
      assertLog(['Pending: true']);
      expect(root).toMatchRenderedOutput('Pending: trueA');

      // A different transition, started while the action is pending, gets the
      // action's lane. Its optimistic transition update renders, but it isn't
      // associated with the action's pending state, so the pending state
      // stays.
      await act(() => {
        startTransition(() => {
          setOptimisticText('B');
        });
      });
      assertLog(['B']);
      expect(root).toMatchRenderedOutput('Pending: trueB');

      // Both are reverted when the action finishes.
      await act(() => resolveText('Wait for action to finish'));
      assertLog(['Pending: false', 'A']);
      expect(root).toMatchRenderedOutput('Pending: falseA');
    },
  );

  // @gate enableOptimisticTransitions
  it(
    'an optimistic transition update in a nested startTransition reverts ' +
      'urgent optimistic updates from the outer one',
    async () => {
      const startTransition = React.startTransition;
      const {root, App, setIsPending, setOptimisticText} =
        await renderPendingStateAndContent();

      await act(() => {
        startTransition(async () => {
          setIsPending(true);
          // For example, a router's navigate function, called from inside an
          // action. It's part of the same scope as the outer startTransition.
          startTransition(() => {
            setOptimisticText('B');
          });
          await getText('Wait for action to finish');
          startTransition(() => root.render(<App text="B" />));
        });
      });
      assertLog(['Pending: true', 'Pending: false', 'B']);
      expect(root).toMatchRenderedOutput('Pending: falseB');

      await act(() => resolveText('Wait for action to finish'));
      assertLog(['B']);
      expect(root).toMatchRenderedOutput('Pending: falseB');
    },
  );

  // @gate enableOptimisticTransitions
  it(
    'an optimistic transition update reverts urgent optimistic updates ' +
      'from a nested startTransition',
    async () => {
      const startTransition = React.startTransition;
      const {root, App, setIsPending, setOptimisticText} =
        await renderPendingStateAndContent();

      await act(() => {
        startTransition(async () => {
          // The nested startTransition is part of the same scope as the
          // outer one, in either direction.
          startTransition(() => {
            setIsPending(true);
          });
          setOptimisticText('B');
          await getText('Wait for action to finish');
          startTransition(() => root.render(<App text="B" />));
        });
      });
      assertLog(['Pending: true', 'Pending: false', 'B']);
      expect(root).toMatchRenderedOutput('Pending: falseB');

      await act(() => resolveText('Wait for action to finish'));
      assertLog(['B']);
      expect(root).toMatchRenderedOutput('Pending: falseB');
    },
  );

  // @gate enableOptimisticTransitions
  it(
    'an optimistic transition update after an await does not revert urgent ' +
      'optimistic updates from before the await',
    async () => {
      const startTransition = React.startTransition;
      const {root, App, setIsPending, setOptimisticText} =
        await renderPendingStateAndContent();

      await act(() => {
        startTransition(async () => {
          setIsPending(true);
          await getText('Wait for data');
          // After an await, this is a separate scope.
          startTransition(() => {
            setOptimisticText('B');
          });
          await getText('Wait for action to finish');
          startTransition(() => root.render(<App text="B" />));
        });
      });
      assertLog(['Pending: true']);
      expect(root).toMatchRenderedOutput('Pending: trueA');

      // The optimistic transition update renders, but the pending state
      // stays until the action finishes.
      await act(() => resolveText('Wait for data'));
      assertLog(['B']);
      expect(root).toMatchRenderedOutput('Pending: trueB');

      await act(() => resolveText('Wait for action to finish'));
      assertLog(['Pending: false', 'B']);
      expect(root).toMatchRenderedOutput('Pending: falseB');
    },
  );

  // @gate enableOptimisticTransitions
  it(
    'urgent optimistic updates on a root without an optimistic transition ' +
      'update are not reverted by one on another root',
    async () => {
      // We don't guarantee consistency across roots, but each root behaves
      // as if it were rendering by itself.
      const startTransition = React.startTransition;

      let setIsPending;
      function PendingIndicator() {
        const [isPending, _setIsPending] = useOptimistic(false);
        setIsPending = _setIsPending;
        return <Text text={'Pending: ' + isPending} />;
      }

      let setOptimisticText;
      function Content({text}) {
        const [optimisticText, _setOptimisticText] =
          useOptimisticTransition(text);
        setOptimisticText = _setOptimisticText;
        return <Text text={optimisticText} />;
      }

      const root1 = ReactNoop.createRoot();
      const root2 = ReactNoop.createRoot();
      await act(() => {
        root1.render(<PendingIndicator />);
        root2.render(<Content text="A" />);
      });
      assertLog(['Pending: false', 'A']);

      await act(() => {
        startTransition(async () => {
          setIsPending(true);
          setOptimisticText('B');
          await getText('Wait for action to finish');
        });
      });
      // The optimistic transition update renders on the second root. The
      // first root has no optimistic transition update, so its pending state
      // stays until the action finishes.
      assertLog(['Pending: true', 'B']);
      expect(root1).toMatchRenderedOutput('Pending: true');
      expect(root2).toMatchRenderedOutput('B');

      await act(() => resolveText('Wait for action to finish'));
      assertLog(['A', 'Pending: false']);
      expect(root1).toMatchRenderedOutput('Pending: false');
      expect(root2).toMatchRenderedOutput('A');
    },
  );
});
