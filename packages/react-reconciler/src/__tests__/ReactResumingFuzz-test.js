/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment node
 */

/* eslint-disable no-for-of-loops/no-for-of-loops */

'use strict';

// Renders random trees, interrupts their transitions after a given number of
// units of work, and checks that nothing about the result gives that away.
//
// The state of every component is the list of the updates that it has
// processed, for example ".3.7", and everything else about it (whether it shows
// its children, the order of its list, ...) follows from that. What has to be on
// the screen at the end is then the result of applying the updates that were
// dispatched to the instances that are still mounted, in order. That doesn't
// depend on which commits there were in between, so it's the same for an
// interrupted and an uninterrupted run.
//
// Every commit in between is only checked for what has to be true regardless of
// timing:
// - What a component got from its parent or from context is the state that is on
//   the screen for that parent or provider.
// - A component's updates are processed in order, and aren't taken back.
// - The updates of a transition appear together.
// - The effect of each kind is mounted at most once, and cleaned up with the
//   values that it was created with.
//
// A failure is reduced to a small case before it is reported. To work with it:
//   RESUMING_FUZZ_SEEDS=5000    runs more seeds,
//   RESUMING_FUZZ_START=1000    starts from another one,
//   RESUMING_FUZZ_CASE='{...}'  runs the case that a failure printed,
//   RESUMING_FUZZ_DEBUG=1       prints each step and what is on the screen.

const Random = require('random-seed');

const SEEDS = +process.env.RESUMING_FUZZ_SEEDS || 150;
const EXHAUSTIVE_SEEDS = Math.ceil(SEEDS / 6);
const START = +process.env.RESUMING_FUZZ_START || 0;
const DEBUG = !!process.env.RESUMING_FUZZ_DEBUG;
const MAX_SHRINK_ATTEMPTS = 600;

const COMPONENT_TYPES = [
  'function',
  'function',
  'reducer',
  'memo',
  'memoCompare',
  'forwardRef',
  'class',
  'pureClass',
];
const REF_TYPES = ['object', 'callback', 'stableCallback', 'cleanup'];
const BOOLEAN_FEATURES = [
  // The node wraps its children, instead of being next to them.
  'host',
  // The element is created once, so the parent never updates it.
  'isStatic',
  // Its children are created by its parent.
  'slot',
  'store',
  'derive',
  'deferred',
  'initialDeferred',
  'transition',
  'optimistic',
  'layoutState',
  'passiveState',
];

const UNKNOWN_STATE = 'unknown';

// ---- What a component does with its state ----------------------------------

function count(state) {
  return state.split('.').length - 1;
}

function hash(state) {
  let result = 0;
  for (let i = 0; i < state.length; i++) {
    result = (result * 31 + state.charCodeAt(i)) % 65521;
  }
  return result;
}

function isOn(spec, state) {
  return (count(state) % 2 === 1) === !!spec.startsOff;
}

function arrange(list, state) {
  if (state === '' || list.length === 0) {
    return list;
  }
  const h = hash(state);
  const rotate = h % list.length;
  const result = list.slice(rotate).concat(list.slice(0, rotate));
  if (h & 8) {
    result.reverse();
  }
  if (h & 16) {
    result.splice((h >> 5) % result.length, 1);
  }
  return result;
}

function dataKey(spec, state) {
  return spec.id + ':' + (hash(state) % 3);
}

function containsNode(spec, id) {
  return spec.id === id || spec.children.some(child => containsNode(child, id));
}

function readsData(spec) {
  return !!spec.data || spec.children.some(readsData);
}

// ---- Generating trees and scripts ------------------------------------------

function pick(rand, list) {
  return list[rand.range(list.length)];
}

function chance(rand, percent) {
  return rand.range(100) < percent;
}

function generateTree(rand, options, ids, depth) {
  const spec = {
    id: 'n' + ids.length,
    comp: pick(rand, COMPONENT_TYPES),
    kind: 'plain',
    children: [],
  };
  ids.push(spec.id);
  if (chance(rand, 60)) {
    spec.host = true;
  }
  if (chance(rand, 25)) {
    spec.isStatic = true;
  }
  if (chance(rand, 40)) {
    spec.readsContext = 1 + rand.range(2);
  }
  if (chance(rand, 50)) {
    spec.ref = pick(rand, REF_TYPES);
  }
  if (chance(rand, 20)) {
    spec.derive = true;
  }
  if (chance(rand, 10)) {
    spec.store = true;
  }
  if (chance(rand, 10)) {
    spec.deferred = true;
    // Next to a component that throws a promise, React currently renders this
    // forever, with or without interruptions.
    if (chance(rand, 50) && !options.suspense) {
      spec.initialDeferred = true;
    }
  }
  if (chance(rand, 10)) {
    spec.transition = true;
  }
  if (chance(rand, 10)) {
    spec.optimistic = true;
  }
  if (chance(rand, 10)) {
    spec.layoutState = true;
  }
  if (chance(rand, 10)) {
    spec.passiveState = true;
  }
  if (options.suspense && chance(rand, 20)) {
    spec.data = pick(rand, ['use', 'throw']);
    if (chance(rand, 70)) {
      spec.startsWithData = true;
    }
  }
  if (depth > 0 && ids.length < options.size) {
    const kinds = ['plain', 'maybe', 'list', 'key', 'context', 'context'];
    if (options.suspense) {
      kinds.push('suspense', 'suspense');
    }
    if (options.activity) {
      kinds.push('activity', 'activity');
    }
    spec.kind = pick(rand, kinds);
    if (spec.kind === 'context') {
      spec.providesContext = 1 + rand.range(2);
    }
    if (
      (spec.kind === 'maybe' || spec.kind === 'activity') &&
      chance(rand, 50)
    ) {
      spec.startsOff = true;
    }
    if (chance(rand, 20)) {
      spec.slot = true;
    }
    const childCount = 1 + rand.range(3);
    for (let i = 0; i < childCount && ids.length < options.size; i++) {
      spec.children.push(generateTree(rand, options, ids, depth - 1));
    }
  }
  return spec;
}

function generateTargets(rand, ids, max) {
  const targets = [];
  const targetCount = 1 + rand.range(max);
  for (let i = 0; i < targetCount; i++) {
    const target = {id: pick(rand, ids)};
    if (chance(rand, 5)) {
      target.noop = true;
    }
    targets.push(target);
  }
  return targets;
}

const URGENT = ['sync', 'sync', 'sync', 'discrete', 'continuous', 'default'];

function generateInterruption(rand, ids, options) {
  const n = rand.range(100);
  if (n < 6) {
    return {op: 'store', mode: pick(rand, ['sync', 'default', 'transition'])};
  }
  if (n < 12) {
    return {
      op: 'render',
      root: rand.range(options.roots),
      mode: pick(rand, ['sync', 'default', 'transition']),
    };
  }
  if (n < 24 && options.suspense) {
    // Data can be there before React is told about it.
    return {op: 'resolve', index: rand.range(4), early: rand.range(3) === 0};
  }
  if (n < 27) {
    return {op: 'advance', ms: pick(rand, [100, 10000])};
  }
  if (n < 45) {
    return generateTransition(rand, ids);
  }
  if (n < 48) {
    return {op: 'update', mode: 'idle', targets: generateTargets(rand, ids, 2)};
  }
  return {
    op: 'update',
    mode: pick(rand, URGENT),
    targets: generateTargets(rand, ids, 2),
  };
}

function generateTransition(rand, ids) {
  const op = {
    op: 'update',
    mode: 'transition',
    targets: generateTargets(rand, ids, 3),
  };
  if (chance(rand, 15)) {
    op.mode = 'action';
    op.then = generateTargets(rand, ids, 2);
  }
  if (chance(rand, 20)) {
    op.hook = pick(rand, ids);
  }
  return op;
}

function generateOptions(rand, maxSize) {
  return {
    size: 2 + rand.range(maxSize - 1),
    suspense: chance(rand, 40),
    activity: chance(rand, 40),
    roots: chance(rand, 30) ? 2 + rand.range(2) : 1,
  };
}

// Each transition gets the next of 10 lanes, and lower ones go first. If they
// start over at the first one, the next transition interrupts the previous one.
function generateLane(rand) {
  return chance(rand, 60) ? 8 + rand.range(2) : rand.range(10);
}

// Several transitions that don't finish.
function generateTransitions(rand, ids, maxUnits) {
  const ops = [];
  if (chance(rand, 60)) {
    // Even less urgent, so any transition interrupts it.
    ops.push(
      {op: 'update', mode: 'idle', targets: generateTargets(rand, ids, 3)},
      {op: 'work', units: 1 + rand.range(maxUnits)},
    );
  }
  const transitions = 1 + rand.range(3);
  for (let i = 0; i < transitions; i++) {
    ops.push(generateTransition(rand, ids));
    ops.push({op: 'work', units: 1 + rand.range(maxUnits)});
  }
  return ops;
}

// Shows fallbacks, and gets to the end of trying those boundaries again. When
// that continues after an interruption, only some of the data may be there.
function generateSuspendedRetry(rand, ids) {
  const everything = 10000;
  const ops = [
    {op: 'update', mode: 'sync', targets: ids.map(id => ({id}))},
    {op: 'work', units: everything},
    {op: 'work', units: everything},
    {op: 'update', mode: 'sync', targets: generateTargets(rand, ids, 2)},
  ];
  const resolved = 1 + rand.range(2);
  for (let i = 0; i < resolved; i++) {
    ops.push({op: 'resolve', index: rand.range(4), early: chance(rand, 70)});
  }
  ops.push({op: 'work', units: everything});
  return ops;
}

// Numbers the updates, so that they keep their numbers when others are removed.
function numberUpdates(script) {
  let next = 1;
  script.forEach(op => {
    if (op.op === 'render' || op.op === 'store') {
      op.update = next++;
    }
    [op.targets, op.then].forEach(targets => {
      if (targets) {
        targets.forEach(target => {
          target.update = next++;
        });
      }
    });
  });
  return script;
}

function generateRoots(rand, options, ids) {
  const roots = [];
  for (let i = 0; i < options.roots; i++) {
    // The limit is for all of them.
    options.size += ids.length;
    roots.push(generateTree(rand, options, ids, 4));
  }
  return roots;
}

function generateCase(seed) {
  const rand = Random.create('random' + seed);
  const options = generateOptions(rand, 14);
  const ids = [];
  const roots = generateRoots(rand, options, ids);
  const script = [];
  // With a deferred value, boundaries that are throttled can keep canceling each
  // other forever. React does that with or without this feature.
  const canRetryTogether =
    options.suspense && !JSON.stringify(roots).includes('"deferred"');
  const rounds = 1 + rand.range(3);
  for (let i = 0; i < rounds; i++) {
    if (canRetryTogether && chance(rand, 30)) {
      script.push(...generateSuspendedRetry(rand, ids));
    } else if (chance(rand, 50)) {
      script.push(...generateTransitions(rand, ids, 2 + ids.length));
    } else {
      script.push(generateTransition(rand, ids));
      script.push({op: 'work', units: rand.range(3 + ids.length * 3)});
    }
    const interruptions = 1 + rand.range(4);
    for (let j = 0; j < interruptions; j++) {
      script.push(generateInterruption(rand, ids, options));
      if (chance(rand, 70)) {
        script.push({op: 'work', units: rand.range(3 + ids.length * 2)});
      }
    }
    if (chance(rand, 40)) {
      script.push({op: 'settle'});
    }
  }
  return {
    strict: chance(rand, 10),
    lane: generateLane(rand),
    roots,
    script: numberUpdates(script),
  };
}

// A small tree, and a script whose first step is run for every number of units.
function generateExhaustiveCase(seed) {
  const rand = Random.create('exhaustive' + seed);
  const options = generateOptions(rand, 6);
  options.roots = 1;
  const ids = [];
  const roots = generateRoots(rand, options, ids);
  const script = [generateTransition(rand, ids), {op: 'work', units: 0}];
  if (chance(rand, 40)) {
    // Get everything on its second fiber first.
    script.unshift(
      {op: 'update', mode: 'sync', targets: ids.map(id => ({id}))},
      {op: 'settle'},
    );
  }
  if (chance(rand, 40)) {
    script.push(...generateTransitions(rand, ids, 2 + ids.length));
  }
  const interruptions = 1 + rand.range(2);
  for (let i = 0; i < interruptions; i++) {
    script.push(generateInterruption(rand, ids, options));
    script.push({op: 'work', units: rand.range(3 + ids.length)});
  }
  return {
    strict: false,
    lane: generateLane(rand),
    roots,
    script: numberUpdates(script),
  };
}

// ---- Components ------------------------------------------------------------

function createEnvironment() {
  jest.resetModules();
  const environment = {unitsLeft: Infinity, didRunOut: false};
  jest.doMock('scheduler', () => {
    const actual = jest.requireActual('scheduler/unstable_mock');
    return {
      ...actual,
      // React asks this before each unit of work.
      unstable_shouldYield() {
        if (environment.unitsLeft <= 0) {
          environment.didRunOut = true;
          // Scheduler doesn't stop for a task that has expired. It calls React
          // again right away, and then there has to be some progress.
          environment.unitsLeft = 1;
          return true;
        }
        environment.unitsLeft--;
        return actual.unstable_shouldYield();
      },
    };
  });
  const React = require('react');
  environment.React = React;
  environment.ReactNoop = require('react-noop-renderer');
  environment.Scheduler = require('scheduler');
  environment.priorities = require('react-reconciler/constants');
  const {
    useState,
    useReducer,
    useMemo,
    useRef,
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useInsertionEffect,
    useImperativeHandle,
    useDeferredValue,
    useTransition,
    useOptimistic,
    useSyncExternalStore,
    use,
    Fragment,
    Suspense,
    Activity,
  } = React;

  const contexts = [null, React.createContext('-'), React.createContext('-')];

  function createChild(app, spec, owner) {
    if (spec.isStatic) {
      const existing = app.staticElements.get(spec.id);
      if (existing !== undefined) {
        return existing;
      }
      owner = null;
    }
    const props = {
      key: spec.id,
      app,
      spec,
      owner,
      slot: spec.slot
        ? spec.children.map(child => createChild(app, child, owner))
        : null,
    };
    if (spec.comp === 'forwardRef') {
      props.ref = app.getHandle(spec.id);
    }
    const element = React.createElement(getComponent(spec), props);
    if (spec.isStatic) {
      app.staticElements.set(spec.id, element);
    }
    return element;
  }

  function renderNode(app, spec, state, slot, data, ref) {
    const own = spec.id + '=' + state;
    let body =
      slot !== null
        ? slot
        : spec.children.map(child => createChild(app, child, own));
    switch (spec.kind) {
      case 'maybe':
        body = isOn(spec, state) ? body : null;
        break;
      case 'list':
        body = arrange(body, state);
        break;
      case 'key':
        body = <Fragment key={count(state)}>{body}</Fragment>;
        break;
      case 'activity':
        body = (
          <Activity mode={isOn(spec, state) ? 'visible' : 'hidden'}>
            {body}
          </Activity>
        );
        break;
      case 'suspense':
        body = (
          <Suspense fallback={<fallback prop={spec.id} />}>{body}</Suspense>
        );
        break;
      case 'context': {
        const Context = contexts[spec.providesContext];
        body = <Context value={own}>{body}</Context>;
        break;
      }
    }
    const prop = JSON.stringify({id: spec.id, state, ...data});
    return spec.host ? (
      <node prop={prop} ref={ref}>
        {'#' + state}
        {body}
      </node>
    ) : (
      <>
        <node prop={prop} ref={ref}>
          {'#' + state}
        </node>
        {body}
      </>
    );
  }

  // Tells the app about the instance. An insertion effect isn't disconnected
  // when the tree is hidden, so this is what's mounted, visible or not.
  function useInstance(app, spec) {
    const [instance] = useState(() => app.createInstance(spec));
    useInsertionEffect(() => {
      app.mountInstance(instance);
      return () => app.unmountInstance(instance);
    }, [app, instance]);
    return instance;
  }

  const append = (state, update) => state + '.' + update;

  function useNode({app, spec, owner, slot}, handle) {
    const instance = useInstance(app, spec);
    const data = {owner};

    let state;
    let dispatch;
    let setState;
    if (spec.comp === 'reducer') {
      [state, dispatch] = useReducer(append, '');
    } else {
      [state, setState] = useState('');
      dispatch = update => setState(s => append(s, update));
    }
    const dispatchNoop =
      spec.comp === 'reducer' ? () => {} : () => setState(s => s);

    if (spec.derive) {
      // An update during the render phase.
      const [derived, setDerived] = useState(owner);
      if (derived !== owner) {
        setDerived(owner);
      }
      data.derived = derived;
    }
    if (spec.readsContext) {
      data.context = useContext(contexts[spec.readsContext]);
    }
    if (spec.store) {
      data.store = useSyncExternalStore(app.store.subscribe, app.store.get);
    }
    if (spec.deferred) {
      data.deferred = spec.initialDeferred
        ? useDeferredValue(state, 'initial')
        : useDeferredValue(state);
    }
    let start = null;
    if (spec.transition) {
      const [isPending, _start] = useTransition();
      data.isPending = isPending;
      start = _start;
    }
    let setOptimistic = null;
    if (spec.optimistic) {
      const [optimistic, _setOptimistic] = useOptimistic(state, append);
      data.optimistic = optimistic;
      setOptimistic = _setOptimistic;
    }
    if (spec.layoutState) {
      const [layoutState, setLayoutState] = useState('');
      useLayoutEffect(() => setLayoutState(state), [state]);
      data.layoutState = layoutState;
    }
    if (spec.passiveState) {
      const [passiveState, setPassiveState] = useState('');
      useEffect(() => setPassiveState(state), [state]);
      data.passiveState = passiveState;
    }
    if (useMemo(() => 'memo:' + state, [state]) !== 'memo:' + state) {
      app.fail('memo', `${spec.id} got the value of another state`);
    }

    useInsertionEffect(() => {
      instance.dispatch = dispatch;
      instance.dispatchNoop = dispatchNoop;
      instance.start = start;
      instance.setOptimistic = setOptimistic;
      // The first ones have to keep working.
    }, []);

    const objectRef = useRef(null);
    const callback = host => app.setRef(spec.id, host);
    const stableCallback = useCallback(callback, [app, spec]);
    let ref = null;
    switch (spec.ref) {
      case 'object':
        ref = objectRef;
        instance.ref = objectRef;
        break;
      case 'callback':
        ref = callback;
        break;
      case 'stableCallback':
        ref = stableCallback;
        break;
      case 'cleanup':
        ref = host => {
          app.setRef(spec.id, host);
          return () => app.setRef(spec.id, null);
        };
        break;
    }

    const lastState = useRef(null);
    useLayoutEffect(() => {
      if (spec.ref === 'object' && objectRef.current === null) {
        app.fail('ref', `${spec.id} isn't attached during its layout effect`);
      }
      lastState.current = state;
      app.mountEffect(instance, 'layout', state);
      return () => {
        if (lastState.current !== state) {
          app.fail('ref', `${spec.id} lost the value of its ref`);
        }
        app.unmountEffect(instance, 'layout', state);
      };
    }, [app, spec, instance, state]);
    useEffect(() => {
      app.mountEffect(instance, 'passive', state);
      return () => app.unmountEffect(instance, 'passive', state);
    }, [app, instance, state]);
    useEffect(() => {
      app.mountEffect(instance, 'mount', '');
      return () => app.unmountEffect(instance, 'mount', '');
    }, [app, instance]);
    useImperativeHandle(handle, () => ({state}), [state]);

    if (spec.data) {
      data.data = readData(app, spec, state);
    }
    return renderNode(app, spec, state, slot, data, ref);
  }

  function readData(app, spec, state) {
    const record = app.getData(dataKey(spec, state), spec.startsWithData);
    if (spec.data === 'use' && !isClass(spec)) {
      return use(record.promise);
    }
    if (!record.isResolved) {
      throw record.promise;
    }
    return record.key;
  }

  function isClass(spec) {
    return spec.comp === 'class' || spec.comp === 'pureClass';
  }

  function FunctionNode(props) {
    return useNode(props, null);
  }
  const MemoNode = React.memo(function MemoNode(props) {
    return useNode(props, null);
  });
  const MemoCompareNode = React.memo(
    function MemoCompareNode(props) {
      return useNode(props, null);
    },
    (a, b) => a.owner === b.owner && a.slot === b.slot,
  );
  const ForwardRefNode = React.forwardRef(function ForwardRefNode(props, ref) {
    return useNode(props, ref);
  });

  function InstanceOfClass({app, spec, component}) {
    const instance = useInstance(app, spec);
    component.instance = instance;
    useInsertionEffect(() => {
      instance.dispatch = component.dispatch;
      instance.dispatchNoop = component.dispatchNoop;
      instance.start = null;
      instance.setOptimistic = null;
    }, [instance, component]);
    return null;
  }

  function createClassNode(Base, Context) {
    class ClassNode extends Base {
      static getDerivedStateFromProps(props, state) {
        return state.derived === props.owner ? null : {derived: props.owner};
      }
      state = {log: '', derived: null};
      committedState = null;
      dispatch = update => {
        const instance = this.instance;
        this.setState(
          ({log}) => ({log: append(log, update)}),
          () => instance.callbacks.push(update),
        );
      };
      dispatchNoop = () => this.setState(null);
      setRef = host => this.props.app.setRef(this.props.spec.id, host);
      componentDidMount() {
        const {app} = this.props;
        // When a hidden component is shown without being rendered again,
        // `this.state` can be from a render that didn't commit. React doesn't
        // reset it, with or without this feature.
        const state = app.hideableIds.has(this.props.spec.id)
          ? UNKNOWN_STATE
          : this.state.log;
        this.committedState = state;
        app.mountEffect(this.instance, 'class', state);
      }
      componentDidUpdate(prevProps, prevState) {
        const {app, spec} = this.props;
        if (
          this.committedState !== UNKNOWN_STATE &&
          prevState.log !== this.committedState
        ) {
          app.fail(
            'prevState',
            `${spec.id} updated from "${prevState.log}" but was on ` +
              `"${this.committedState}"`,
          );
        }
        this.committedState = this.state.log;
        app.unmountEffect(this.instance, 'class', prevState.log);
        app.mountEffect(this.instance, 'class', this.state.log);
      }
      componentWillUnmount() {
        const {app} = this.props;
        app.unmountEffect(this.instance, 'class', this.state.log);
      }
      render() {
        const {app, spec, owner, slot} = this.props;
        const state = this.state.log;
        const data = {owner};
        if (spec.derive) {
          data.derived = this.state.derived;
        }
        if (spec.readsContext) {
          data.context = this.context;
        }
        if (spec.data) {
          data.data = readData(app, spec, state);
        }
        return (
          <>
            <InstanceOfClass app={app} spec={spec} component={this} />
            {renderNode(
              app,
              spec,
              state,
              slot,
              data,
              spec.ref ? this.setRef : null,
            )}
          </>
        );
      }
    }
    if (Context !== null) {
      ClassNode.contextType = Context;
    }
    return ClassNode;
  }
  const ClassNodes = contexts.map(Context =>
    createClassNode(React.Component, Context),
  );
  const PureClassNodes = contexts.map(Context =>
    createClassNode(React.PureComponent, Context),
  );

  function getComponent(spec) {
    switch (spec.comp) {
      case 'memo':
        return MemoNode;
      case 'memoCompare':
        return MemoCompareNode;
      case 'forwardRef':
        return ForwardRefNode;
      case 'class':
        return ClassNodes[spec.readsContext || 0];
      case 'pureClass':
        return PureClassNodes[spec.readsContext || 0];
      default:
        return FunctionNode;
    }
  }

  environment.createChild = createChild;
  return environment;
}

// ---- What the components report to -----------------------------------------

class FuzzFailure extends Error {}

function createApp(testCase) {
  let nextInstance = 1;
  let storeValue = 'initial';
  const listeners = new Set();
  const hideableIds = new Set();
  const findHideable = (spec, canHide) => {
    if (canHide) {
      hideableIds.add(spec.id);
    }
    canHide = canHide || spec.kind === 'activity' || spec.kind === 'suspense';
    spec.children.forEach(child => findHideable(child, canHide));
  };
  testCase.roots.forEach(spec => findHideable(spec, false));
  const app = {
    hideableIds,
    staticElements: new Map(),
    // The instances that are mounted, by the id of their node.
    instances: new Map(),
    effects: new Map(),
    refs: new Map(),
    handles: new Map(),
    data: new Map(),
    pending: [],
    failures: [],
    fail(category, message) {
      app.failures.push(new FuzzFailure(`[${category}] ${message}`));
    },
    store: {
      get: () => storeValue,
      set(value) {
        storeValue = value;
        Array.from(listeners).forEach(listener => listener());
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    createInstance(spec) {
      return {
        name: `${spec.id}#${nextInstance++}`,
        // The updates that were dispatched, and the ones that were seen on the
        // screen.
        dispatched: '',
        seen: '',
        callbacks: [],
        ref: null,
      };
    },
    getInstances(id) {
      let instances = app.instances.get(id);
      if (instances === undefined) {
        instances = new Set();
        app.instances.set(id, instances);
      }
      return instances;
    },
    mountInstance(instance) {
      const instances = app.getInstances(instance.name.split('#')[0]);
      if (instances.has(instance)) {
        app.fail('instance', `${instance.name} mounted twice`);
      }
      instances.add(instance);
    },
    unmountInstance(instance) {
      const instances = app.getInstances(instance.name.split('#')[0]);
      if (!instances.delete(instance)) {
        app.fail('instance', `${instance.name} unmounted but wasn't mounted`);
      }
    },
    mountEffect(instance, type, state) {
      const key = `${instance.name} ${type}`;
      if (app.effects.has(key)) {
        app.fail('effect', `${key} effect mounted twice without a cleanup`);
      }
      app.effects.set(key, state);
    },
    unmountEffect(instance, type, state) {
      const key = `${instance.name} ${type}`;
      if (!app.effects.has(key)) {
        app.fail('effect', `${key} effect was cleaned up but isn't mounted`);
      } else if (
        app.effects.get(key) !== state &&
        app.effects.get(key) !== UNKNOWN_STATE
      ) {
        app.fail(
          'effect',
          `${key} effect of "${app.effects.get(key)}" got the cleanup of ` +
            `"${state}"`,
        );
      }
      app.effects.delete(key);
    },
    setRef(id, host) {
      if (host !== null && app.refs.has(id)) {
        app.fail('ref', `${id} was attached twice`);
      }
      if (host === null) {
        app.refs.delete(id);
      } else {
        app.refs.set(id, host);
      }
    },
    getHandle(id) {
      let handle = app.handles.get(id);
      if (handle === undefined) {
        handle = {current: null};
        app.handles.set(id, handle);
      }
      return handle;
    },
    getData(key, isInitial) {
      let record = app.data.get(key);
      if (record === undefined) {
        record = {key, isResolved: false};
        record.promise = new Promise(resolve => {
          record.resolve = () => {
            record.isResolved = true;
            resolve(key);
          };
        });
        app.data.set(key, record);
        if (isInitial && key.endsWith(':0')) {
          record.resolve();
        } else {
          app.pending.push(record);
        }
      }
      return record;
    },
  };
  return app;
}

// ---- Reading the screen ----------------------------------------------------

function readScreen(children, isParentHidden) {
  return children.map(child => {
    const hidden = isParentHidden || child.hidden;
    if (child.type === undefined) {
      return {text: child.text, hidden};
    }
    const nested =
      child.text !== null
        ? [{text: child.text, hidden}]
        : readScreen(child.children, hidden);
    return child.type === 'fallback'
      ? {fallback: child.prop, hidden, children: nested}
      : {data: JSON.parse(child.prop), host: child, hidden, children: nested};
  });
}

function printScreen(nodes, indent) {
  let result = '';
  nodes.forEach(node => {
    result += '\n' + indent + (node.hidden ? '(hidden) ' : '');
    if (node.text !== undefined) {
      result += JSON.stringify(node.text);
    } else if (node.fallback !== undefined) {
      result += 'fallback of ' + node.fallback;
    } else {
      const data = {...node.data};
      if (node.hidden) {
        // Effects don't run in there, and stores are only subscribed to once
        // it's shown.
        delete data.store;
        delete data.layoutState;
        delete data.passiveState;
      }
      result += Object.keys(data)
        .sort()
        .map(key => `${key}:${JSON.stringify(data[key])}`)
        .join(' ');
    }
    if (node.children) {
      result += printScreen(node.children, indent + '  ');
    }
  });
  return result;
}

function forEachNode(nodes, callback) {
  nodes.forEach(node => {
    if (node.data !== undefined) {
      callback(node);
    }
    if (node.children) {
      forEachNode(node.children, callback);
    }
  });
}

// ---- Running a case --------------------------------------------------------

async function flushMicrotasks() {
  for (let i = 0; i < 12; i++) {
    await null;
  }
}

function getFiberRoot(root) {
  const children = root.getChildren();
  if (children.length === 0 || children[0].fiber === undefined) {
    return null;
  }
  let fiber = children[0].fiber;
  while (fiber.return !== null) {
    fiber = fiber.return;
  }
  return fiber.stateNode;
}

// Runs a case and returns what went wrong, or null.
async function runCase(environment, testCase, stats) {
  const {React, ReactNoop, Scheduler, priorities, createChild} = environment;
  const app = createApp(testCase);
  const debug = DEBUG
    ? message => process.stdout.write(message + '\n')
    : () => {};
  // Transitions that updated several components, which have to appear together.
  const batches = [];
  let rootStates = [];
  let roots = [];

  const previousError = console.error;
  const previousWarn = console.warn;
  const onLog = (format, ...args) => {
    let i = 0;
    const message = String((format && format.message) || format)
      .replace(/%s/g, () => String(args[i++]))
      .split('\n')[0];
    app.fail('console', message);
  };
  console.error = onLog;
  console.warn = onLog;

  function throwFailures() {
    if (app.failures.length > 0) {
      throw app.failures[0];
    }
  }

  function element(index) {
    const child = createChild(
      app,
      testCase.roots[index],
      'root=' + rootStates[index],
    );
    return testCase.strict ? (
      <React.StrictMode>{child}</React.StrictMode>
    ) : (
      child
    );
  }

  function readVisibleNodes() {
    const visible = new Map();
    roots.forEach(root => {
      forEachNode(readScreen(root.getChildren(), false), node => {
        if (!node.hidden) {
          if (visible.has(node.data.id)) {
            app.fail('screen', `${node.data.id} is on the screen twice`);
          }
          visible.set(node.data.id, node);
        }
      });
    });
    return visible;
  }

  function onlyInstance(id) {
    const instances = app.getInstances(id);
    if (instances.size !== 1) {
      app.fail('instance', `${id} is mounted ${instances.size} times`);
      throwFailures();
    }
    return Array.from(instances)[0];
  }

  // What has to be true for anything that was committed.
  // A boundary that's on the screen shows its children or its fallback.
  function checkFallbacks(visible) {
    const fallbacks = new Set();
    const collect = nodes =>
      nodes.forEach(node => {
        if (node.fallback !== undefined && !node.hidden) {
          fallbacks.add(node.fallback);
        }
        if (node.children) {
          collect(node.children);
        }
      });
    roots.forEach(root => collect(readScreen(root.getChildren(), false)));
    const check = spec => {
      if (
        spec.kind === 'suspense' &&
        spec.children.length > 0 &&
        visible.has(spec.id) &&
        !fallbacks.has(spec.id) &&
        !spec.children.some(child => visible.has(child.id))
      ) {
        app.fail('fallback', `${spec.id} shows neither children nor fallback`);
      }
      spec.children.forEach(check);
    };
    testCase.roots.forEach(check);
  }

  function checkCommit() {
    throwFailures();
    const visible = readVisibleNodes();
    checkFallbacks(visible);
    visible.forEach(({data, children}) => {
      const {id, state} = data;
      if (children[0].text !== '#' + state) {
        app.fail('tearing', `${id} is on "${state}" but its text isn't`);
      }
      ['owner', 'context', 'derived'].forEach(name => {
        if (!data[name] || data[name] === '-') {
          return;
        }
        const [source, sourceState] = data[name].split('=');
        if (source === 'root') {
          return;
        }
        const node = visible.get(source);
        if (node === undefined || node.data.state !== sourceState) {
          app.fail(
            'tearing',
            `the ${name} of ${id} is "${data[name]}" but ${source} is on ` +
              (node === undefined ? 'nothing' : `"${node.data.state}"`),
          );
        }
      });
      const instance = onlyInstance(id);
      const updates = state.split('.');
      const dispatched = instance.dispatched
        .split('.')
        .filter(update => updates.includes(update));
      if (dispatched.join('.') !== state) {
        app.fail(
          'updates',
          `${id} is on "${state}" after "${instance.dispatched}"`,
        );
      }
      if (instance.seen.split('.').some(update => !updates.includes(update))) {
        app.fail(
          'updates',
          `${id} went back from "${instance.seen}" to "${state}"`,
        );
      }
      instance.seen = state;
    });
    batches.forEach(batch => {
      if (batch.isIgnored) {
        return;
      }
      const nodes = batch.targets.map(({id, instance}) =>
        app.getInstances(id).has(instance) ? visible.get(id) : undefined,
      );
      if (nodes.includes(undefined)) {
        // Something was unmounted or hidden, which can make it miss a commit.
        batch.isIgnored = true;
        return;
      }
      const applied = nodes.filter((node, i) =>
        node.data.state.split('.').includes(String(batch.targets[i].update)),
      );
      if (applied.length !== 0 && applied.length !== nodes.length) {
        app.fail(
          'tearing',
          'only part of a transition is on the screen: ' +
            batch.targets.map(({id, update}) => `${id}.${update}`).join(' '),
        );
      }
    });
    throwFailures();
  }

  function dispatch(targets, isTransition) {
    const updated = [];
    targets.forEach(({id, update, noop}) => {
      const instances = Array.from(app.getInstances(id));
      if (instances.length === 0) {
        return;
      }
      const instance = instances[0];
      if (noop) {
        instance.dispatchNoop();
        return;
      }
      if (isTransition && instance.setOptimistic) {
        instance.setOptimistic('optimistic');
      }
      instance.dispatched += '.' + update;
      instance.dispatch(update);
      updated.push({id, update, instance});
    });
    if (isTransition) {
      // Each root commits on its own.
      testCase.roots.forEach(spec => {
        const batch = updated.filter(({id}) => containsNode(spec, id));
        if (batch.length > 1) {
          batches.push({targets: batch, isIgnored: false});
        }
      });
    }
    return updated;
  }

  function runWithMode(op, callback) {
    switch (op.mode) {
      case 'sync':
        ReactNoop.flushSync(callback);
        break;
      case 'discrete':
        ReactNoop.unstable_runWithPriority(
          priorities.DiscreteEventPriority,
          callback,
        );
        break;
      case 'continuous':
        ReactNoop.unstable_runWithPriority(
          priorities.ContinuousEventPriority,
          callback,
        );
        break;
      case 'default':
        callback();
        break;
      case 'idle':
        ReactNoop.idleUpdates(callback);
        break;
      default: {
        let start = React.startTransition;
        if (op.hook) {
          app.getInstances(op.hook).forEach(instance => {
            start = instance.start || start;
          });
        }
        if (op.mode === 'action') {
          start(async () => {
            callback();
            await new Promise(resolve => {
              app.pending.push({key: 'action', resolve});
            });
            start(() => {
              dispatch(op.then, true);
            });
          });
        } else {
          start(callback);
        }
      }
    }
  }

  // Works until the next paint, or for the given number of units.
  async function work(units) {
    await flushMicrotasks();
    environment.unitsLeft = units;
    environment.didRunOut = false;
    try {
      Scheduler.unstable_flushUntilNextPaint();
    } finally {
      environment.unitsLeft = Infinity;
    }
    await flushMicrotasks();
    checkCommit();
    return environment.didRunOut;
  }

  async function settle() {
    for (let i = 0; i < 1000; i++) {
      await flushMicrotasks();
      // Two boundaries that are ready but throttled keep canceling each other
      // until the throttle is over, so this needs time to pass.
      Scheduler.unstable_advanceTime(20);
      if (Scheduler.unstable_hasPendingWork()) {
        await work(Infinity);
      } else if (jest.getTimerCount() > 0) {
        jest.runOnlyPendingTimers();
      } else {
        checkCommit();
        return;
      }
    }
    app.fail('settle', 'React keeps scheduling work');
    throwFailures();
  }

  function resolvePending(index, isEarly) {
    if (isEarly && app.pending.length > 0) {
      app.pending[index % app.pending.length].isResolved = true;
      return;
    }
    if (app.pending.length > 0) {
      const [record] = app.pending.splice(index % app.pending.length, 1);
      debug('  resolved ' + record.key);
      record.resolve();
    }
  }

  function printRoots() {
    return roots
      .map(root => printScreen(readScreen(root.getChildren(), false), '  '))
      .join('\n  ---');
  }

  // What the screen has to be once nothing is pending.
  function getExpectedScreen(spec, owner, context, hidden, effects) {
    const {id, ref} = spec;
    const instance = onlyInstance(id);
    const state = instance.dispatched;
    const own = `${id}=${state}`;
    owner = spec.isStatic ? null : owner;
    const data = {id, state, owner};
    const isClass = spec.comp === 'class' || spec.comp === 'pureClass';
    if (spec.derive) {
      data.derived = owner;
    }
    if (spec.readsContext) {
      data.context = context[spec.readsContext];
    }
    if (spec.data) {
      data.data = dataKey(spec, state);
    }
    if (!isClass) {
      if (spec.store) {
        data.store = app.store.get();
      }
      if (spec.transition) {
        data.isPending = false;
      }
      ['deferred', 'optimistic', 'layoutState', 'passiveState'].forEach(
        name => {
          if (spec[name]) {
            data[name] = state;
          }
        },
      );
    }
    if (!hidden) {
      if (isClass) {
        effects.set(`${instance.name} class`, state);
        // They run when their update commits, which may be out of order.
        const ran = instance.callbacks.slice().sort((a, b) => a - b);
        if (
          ran.join('.') !==
          state
            .split('.')
            .slice(1)
            .sort((a, b) => a - b)
            .join('.')
        ) {
          app.fail(
            'callbacks',
            `${id} is on "${state}" but the callbacks that ran are ` +
              `"${instance.callbacks.join('.')}"`,
          );
        }
      } else {
        effects.set(`${instance.name} layout`, state);
        effects.set(`${instance.name} passive`, state);
        effects.set(`${instance.name} mount`, '');
      }
    }
    if (spec.comp === 'forwardRef') {
      const {current} = app.getHandle(id);
      const actual = current === null ? null : current.state;
      if (actual !== (hidden ? null : state)) {
        app.fail(
          'ref',
          `the handle of ${id} is ${JSON.stringify(actual)} but its state is ` +
            JSON.stringify(state),
        );
      }
    }

    let children = spec.children;
    let isHiddenInside = hidden;
    switch (spec.kind) {
      case 'maybe':
        children = isOn(spec, state) ? children : [];
        break;
      case 'list':
        children = arrange(children, state);
        break;
      case 'activity':
        isHiddenInside = hidden || !isOn(spec, state);
        break;
      case 'context':
        context = context.slice();
        context[spec.providesContext] = own;
        break;
    }
    const body = [];
    children.forEach(child => {
      body.push(
        ...getExpectedScreen(
          child,
          spec.slot ? owner : own,
          context,
          isHiddenInside,
          effects,
        ),
      );
    });
    const text = [{text: '#' + state, hidden}];
    const node = {data, hidden, hasRef: !!ref, instance};
    return spec.host
      ? [{...node, children: text.concat(body)}]
      : [{...node, children: text}, ...body];
  }

  function checkFinalResult() {
    const effects = new Map();
    const mounted = new Set();
    let expected = '';
    const hosts = new Map();
    roots.forEach((root, i) => {
      forEachNode(readScreen(root.getChildren(), false), node => {
        hosts.set(node.data.id, node.host);
      });
      const screen = getExpectedScreen(
        testCase.roots[i],
        'root=' + rootStates[i],
        [null, '-', '-'],
        false,
        effects,
      );
      expected += (i === 0 ? '' : '\n  ---') + printScreen(screen, '  ');
      forEachNode(screen, ({data, hidden, hasRef, instance}) => {
        mounted.add(data.id);
        if (hasRef) {
          const actual =
            instance.ref !== null
              ? instance.ref.current
              : app.refs.get(data.id) || null;
          const host = hidden ? null : hosts.get(data.id);
          // Persistent renderers create a node again when it changes. It keeps
          // its id, and a ref can still have an earlier one.
          const isSame =
            actual === host ||
            (actual !== null && host != null && actual.id === host.id);
          if (!isSame) {
            app.fail(
              'ref',
              `${data.id} is ` +
                (actual === null
                  ? 'not attached'
                  : hidden
                    ? 'attached but hidden'
                    : 'attached to something else'),
            );
          }
        }
      });
    });
    const actual = printRoots();
    if (actual !== expected) {
      app.failures.unshift(
        new FuzzFailure(`[screen] Expected:${expected}\n\nReceived:${actual}`),
      );
    }
    app.instances.forEach((instances, id) => {
      if (instances.size > 0 && !mounted.has(id)) {
        app.fail('instance', `${id} is still mounted`);
      }
    });
    effects.forEach((state, key) => {
      if (
        app.effects.get(key) !== state &&
        app.effects.get(key) !== UNKNOWN_STATE
      ) {
        app.fail(
          'effect',
          `${key} effect should be on "${state}" but is ` +
            (app.effects.has(key)
              ? `on "${app.effects.get(key)}"`
              : 'not mounted'),
        );
      }
    });
    app.effects.forEach((state, key) => {
      if (!effects.has(key)) {
        app.fail('effect', `${key} effect is still mounted`);
      }
    });
    roots.forEach(root => {
      const fiberRoot = getFiberRoot(root);
      if (fiberRoot !== null && fiberRoot.pausedRenders) {
        app.fail('leak', 'an unfinished tree is kept with nothing pending');
      }
    });
    throwFailures();
  }

  async function runOp(op) {
    switch (op.op) {
      case 'update': {
        let updated = [];
        runWithMode(op, () => {
          updated = dispatch(
            op.targets,
            op.mode === 'transition' || op.mode === 'action',
          );
        });
        checkCommit();
        if (op.mode === 'sync' && !testCase.roots.some(readsData)) {
          const visible = readVisibleNodes();
          updated.forEach(({id, update, instance}) => {
            if (
              app.getInstances(id).has(instance) &&
              visible.has(id) &&
              !instance.seen.split('.').includes(String(update))
            ) {
              app.fail('updates', `flushSync did not apply ${id}.${update}`);
            }
          });
        }
        break;
      }
      case 'render':
        if (op.root < roots.length) {
          runWithMode(op, () => {
            rootStates[op.root] = op.update;
            roots[op.root].render(element(op.root));
          });
        }
        break;
      case 'store':
        runWithMode(op, () => app.store.set('v' + op.update));
        break;
      case 'work': {
        const didRunOut = await work(op.units);
        if (didRunOut) {
          stats.interrupted++;
          stats.lastWorkRanOut = true;
        } else {
          stats.lastWorkRanOut = false;
        }
        if (stats.firstWorkRanOut === null) {
          stats.firstWorkRanOut = didRunOut;
        }
        break;
      }
      case 'settle':
        await settle();
        break;
      case 'resolve':
        resolvePending(op.index, op.early);
        break;
      case 'advance':
        Scheduler.unstable_advanceTime(op.ms);
        break;
    }
    checkCommit();
    const pausedCount = Math.max(
      ...roots.map(root => {
        const fiberRoot = getFiberRoot(root);
        return fiberRoot !== null && fiberRoot.pausedRenders
          ? fiberRoot.pausedRenders.length
          : 0;
      }),
    );
    if (pausedCount > 0) {
      stats.paused++;
    }
    if (pausedCount > 1) {
      stats.pausedTogether++;
    }
  }

  // Makes the next transition use a given lane. Which one is next depends on
  // all the cases before this one.
  async function chooseLane(index) {
    let update;
    function Component() {
      update = React.useReducer(n => n + 1, 0)[1];
      return <node />;
    }
    const root = ReactNoop.createRoot();
    ReactNoop.flushSync(() => root.render(<Component />));
    const fiberRoot = getFiberRoot(root);
    let lane;
    do {
      React.startTransition(update);
      lane = fiberRoot.pendingLanes;
      await settle();
      // The first one is 1 << 8.
    } while (lane !== 1 << (8 + ((index + 9) % 10)));
    ReactNoop.flushSync(() => root.render(null));
    await settle();
  }

  async function settleEverything() {
    await settle();
    for (let i = 0; app.pending.length > 0; i++) {
      if (i > 200) {
        app.fail('settle', 'the components keep asking for data');
        throwFailures();
      }
      resolvePending(0);
      await settle();
    }
  }

  stats.firstWorkRanOut = null;
  try {
    rootStates = testCase.roots.map(() => 0);
    roots = testCase.roots.map(() => ReactNoop.createRoot());
    roots.forEach((root, i) => root.render(element(i)));
    await settleEverything();
    checkFinalResult();
    await chooseLane(testCase.lane || 0);
    debug('mounted' + printRoots());
    for (let i = 0; i < testCase.script.length; i++) {
      debug(JSON.stringify(testCase.script[i]));
      await runOp(testCase.script[i]);
      debug(printRoots().slice(1));
    }
    debug('settle everything');
    await settleEverything();
    debug(printRoots().slice(1));
    checkFinalResult();

    ReactNoop.flushSync(() => roots.forEach(root => root.render(null)));
    await settle();
    app.instances.forEach((instances, id) => {
      if (instances.size > 0) {
        app.fail('instance', `${id} is still mounted without its root`);
      }
    });
    app.effects.forEach((state, key) => {
      app.fail('effect', `${key} effect is still mounted without its root`);
    });
    app.refs.forEach((host, id) => {
      app.fail('ref', `${id} is still attached without its root`);
    });
    throwFailures();
    return null;
  } catch (error) {
    global.infiniteLoopError = null;
    return error;
  } finally {
    console.error = previousError;
    console.warn = previousWarn;
  }
}

// ---- Reducing a failure ----------------------------------------------------

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function getCategory(error) {
  return error instanceof FuzzFailure
    ? error.message.split(']')[0]
    : error.message.split('\n')[0].replace(/\d+/g, '');
}

// All the ways to make a case a bit simpler, from big to small steps.
function* getSimplerCases(testCase) {
  const {script, roots} = testCase;
  for (let size = script.length >> 1; size > 0; size >>= 1) {
    for (let i = 0; i + size <= script.length; i += size) {
      const next = clone(testCase);
      next.script.splice(i, size);
      yield next;
    }
  }
  if (roots.length > 1) {
    for (let i = 0; i < roots.length; i++) {
      const next = clone(testCase);
      next.roots.splice(i, 1);
      next.script.forEach(op => {
        if (op.op === 'render') {
          op.root = 0;
        }
      });
      yield next;
    }
  }
  if (testCase.strict) {
    yield {...clone(testCase), strict: false};
  }
  if (testCase.lane) {
    yield {...clone(testCase), lane: 0};
  }
  // Visits the nodes by path, because each case is a copy.
  const paths = [];
  const collect = (spec, path) => {
    paths.push(path);
    spec.children.forEach((child, i) => collect(child, [...path, i]));
  };
  roots.forEach((spec, i) => collect(spec, [i]));
  const edit = (path, callback) => {
    const next = clone(testCase);
    let siblings = next.roots;
    for (let i = 0; i < path.length - 1; i++) {
      siblings = siblings[path[i]].children;
    }
    callback(siblings[path[path.length - 1]], siblings, path[path.length - 1]);
    return next;
  };
  for (const path of paths) {
    if (path.length > 1) {
      yield edit(path, (spec, siblings, i) => siblings.splice(i, 1));
      yield edit(path, (spec, siblings, i) =>
        siblings.splice(i, 1, ...spec.children),
      );
    } else {
      const spec = roots[path[0]];
      for (let i = 0; i < spec.children.length; i++) {
        yield edit(path, (_, siblings, index) => {
          siblings[index] = spec.children[i];
        });
      }
    }
  }
  for (const path of paths) {
    let spec = null;
    edit(path, node => {
      spec = node;
    });
    if (spec.kind !== 'plain') {
      yield edit(path, node => {
        node.kind = 'plain';
        delete node.providesContext;
        delete node.startsOff;
      });
    }
    if (spec.comp !== 'function') {
      yield edit(path, node => {
        node.comp = 'function';
      });
    }
    for (const name of [
      ...BOOLEAN_FEATURES,
      'readsContext',
      'ref',
      'data',
      'startsWithData',
      'startsOff',
    ]) {
      if (spec[name]) {
        yield edit(path, node => {
          delete node[name];
        });
      }
    }
  }
  for (let i = 0; i < script.length; i++) {
    const op = script[i];
    for (const name of ['targets', 'then']) {
      if (op[name] && op[name].length > (name === 'then' ? 0 : 1)) {
        for (let j = 0; j < op[name].length; j++) {
          const next = clone(testCase);
          next.script[i][name].splice(j, 1);
          yield next;
        }
      }
    }
    if (op.hook) {
      const next = clone(testCase);
      delete next.script[i].hook;
      yield next;
    }
    const simplerMode =
      op.mode === 'action'
        ? 'transition'
        : URGENT.includes(op.mode) && op.mode !== 'sync'
          ? 'sync'
          : null;
    if (simplerMode !== null) {
      const next = clone(testCase);
      next.script[i].mode = simplerMode;
      delete next.script[i].then;
      yield next;
    }
    if (op.op === 'work' && op.units > 0) {
      for (const units of [op.units >> 1, op.units - 1]) {
        const next = clone(testCase);
        next.script[i].units = units;
        yield next;
      }
    }
  }
}

describe('ReactResumingFuzz', () => {
  jest.setTimeout(300000);

  // Creating one takes much longer than running a case, so they share it until
  // something fails.
  let environment = null;
  const reportedCategories = new Set();
  const totals = {runs: 0, interrupted: 0, paused: 0, pausedTogether: 0};

  async function run(testCase) {
    if (environment === null) {
      environment = createEnvironment();
    }
    const stats = {
      interrupted: 0,
      paused: 0,
      pausedTogether: 0,
      firstWorkRanOut: null,
      lastWorkRanOut: false,
    };
    const error = await runCase(environment, testCase, stats);
    if (error !== null) {
      environment = null;
    }
    totals.runs++;
    totals.interrupted += stats.interrupted;
    totals.paused += stats.paused;
    totals.pausedTogether += stats.pausedTogether;
    return {error, stats};
  }

  async function reportFailure(testCase, firstError) {
    let smallest = testCase;
    let error = firstError;
    const category = getCategory(firstError);
    let attempts = 0;
    // This takes a while. Unless we're looking for bugs, one small case of each
    // kind is enough.
    let didImprove =
      !DEBUG &&
      (!reportedCategories.has(category) || !!process.env.RESUMING_FUZZ_SEEDS);
    reportedCategories.add(category);
    while (didImprove) {
      didImprove = false;
      for (const candidate of getSimplerCases(smallest)) {
        if (attempts++ > MAX_SHRINK_ATTEMPTS) {
          break;
        }
        const result = await run(candidate);
        if (result.error !== null && getCategory(result.error) === category) {
          smallest = candidate;
          error = result.error;
          didImprove = true;
          break;
        }
      }
    }
    const nodes = [];
    const print = (spec, indent) => {
      const {children, ...rest} = spec;
      nodes.push(indent + JSON.stringify(rest));
      children.forEach(child => print(child, indent + '  '));
    };
    smallest.roots.forEach(spec => print(spec, '  '));
    error.message +=
      `\n\nTree:\n${nodes.join('\n')}` +
      `\n\nThe next transition uses lane ${1 + (smallest.lane || 0)} of 10.` +
      `\n\nScript:\n${smallest.script
        .map(op => '  ' + JSON.stringify(op))
        .join('\n')}` +
      `\n\nRun it again with RESUMING_FUZZ_CASE='${JSON.stringify(smallest)}'`;
    if (error instanceof FuzzFailure) {
      // Where the test noticed it isn't interesting.
      error.stack = error.message;
    }
    if (process.env.RESUMING_FUZZ_SEEDS) {
      // Jest only prints failures when it's done.
      process.stdout.write(`\n${error.message}\n`);
    }
    throw error;
  }

  if (process.env.RESUMING_FUZZ_CASE) {
    it('runs the given case', async () => {
      const testCase = JSON.parse(process.env.RESUMING_FUZZ_CASE);
      const {error} = await run(testCase);
      if (error !== null) {
        await reportFailure(testCase, error);
      }
    });
    return;
  }

  // Not a loop, because those are limited to 5000 iterations in our tests.
  Array.from({length: SEEDS}, (_, i) => START + i).forEach(seed => {
    it(`settles on the same result after interruptions (${seed})`, async () => {
      const testCase = generateCase(seed);
      const {error} = await run(testCase);
      if (error !== null) {
        await reportFailure(testCase, error);
      }
    });
  });

  Array.from({length: EXHAUSTIVE_SEEDS}, (_, i) => START + i).forEach(seed => {
    it(`can be interrupted after any unit of work (${seed})`, async () => {
      const testCase = generateExhaustiveCase(seed);
      const step = testCase.script.find(op => op.op === 'work');
      let didRunOut = true;
      for (let units = 0; didRunOut && units < 200; units++) {
        step.units = units;
        const {error, stats} = await run(testCase);
        if (error !== null) {
          await reportFailure(testCase, error);
        }
        didRunOut = stats.firstWorkRanOut;
      }
    });
  });

  it('did interrupt renders, and kept unfinished trees', () => {
    if (DEBUG || process.env.RESUMING_FUZZ_SEEDS) {
      process.stdout.write(JSON.stringify(totals) + '\n');
    }
    expect(totals.interrupted).toBeGreaterThan(totals.runs / 4);
    if (gate(flags => flags.enableResumingInterruptedRenders)) {
      expect(totals.paused).toBeGreaterThan(totals.runs / 10);
      expect(totals.pausedTogether).toBeGreaterThan(totals.runs / 100);
    } else {
      expect(totals.paused).toBe(0);
    }
  });
});
