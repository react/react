/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {CompilerError} from '..';
import {
  ArrayExpression,
  BasicBlock,
  CallExpression,
  GeneratedSource,
  getHookKind,
  HIRFunction,
  Identifier,
  Hole,
  IdentifierId,
  Instruction,
  InstructionValue,
  isArrayType,
  isMapType,
  isPlainObjectType,
  isPrimitiveType,
  isSetType,
  isSetStateType,
  isStartTransitionType,
  LoadLocal,
  makeInstructionId,
  Place,
  SpreadPattern,
  StoreLocal,
} from '../HIR';
import {createTemporaryPlace} from '../HIR/HIRBuilder';
import {
  eachInstructionValueOperand,
  eachPatternOperand,
  eachTerminalOperand,
} from '../HIR/visitors';
import {getOrInsertWith, retainWhere} from '../Utils/utils';
import {findReferencedIdentifiers, State} from './DeadCodeElimination';

/**
 * Optimizes the code for running specifically in an SSR environment. Functions that call
 * setState or startTransition are treated as event handlers and emptied, unless code that runs
 * during render calls or otherwise uses them (see findRemovableFunctions).
 *
 * Optimizations:
 * - Inline useState/useReducer whose setter or dispatch function is not read once the
 *   optimizations below are applied, and whose value is the same in every render pass
 * - Remove effects
 * - Remove refs where known to be unused during render (eg directly passed to a dom node)
 * - Replace event handlers with empty functions
 * - Inline useMemo/useCallback in a function that renders only once
 */
export function optimizeForSSR(fn: HIRFunction): void {
  const inlinedState = new Map<IdentifierId, InstructionValue>();
  // The results of every useState/useReducer call, whether or not it can be inlined
  const stateHooks = new Map<IdentifierId, Identifier>();
  // State hook results used other than by `[state, ...] = <result>` destructuring
  const exposedStateHooks = new Set<IdentifierId>();
  /*
   * The results of `[state, ...] = <state hook result>` destructurings, mapped to the hook result.
   * A destructuring assignment evaluates to the whole tuple: `pair = ([state, setState] = ...)`
   */
  const destructuredStateHooks = new Map<IdentifierId, IdentifierId>();
  // Inlinable state whose initial value is a primitive literal
  const constantState = new Set<IdentifierId>();
  // Inlinable useReducer calls with an initializer, which React calls only on mount
  const reducerInitializers = new Set<IdentifierId>();
  const primitives = new Set<IdentifierId>();
  /*
   * Places that `place()` calls without a receiver: a function expression, a variable, or a
   * temporary holding one. Codegen may substitute any other temporary into the call, so a
   * temporary holding `obj.compute` would become the call `obj.compute()`.
   */
  const unboundCallees = new Set<IdentifierId>();
  // useMemo/useCallback calls, which stay hooks unless the function renders only once
  const manualMemos: Array<{instr: Instruction; inlined: InstructionValue}> =
    [];
  // The function expression a place holds, for places that hold one
  const functionExpressions = new Map<IdentifierId, IdentifierId>();
  // Array literals, to check the dependency lists of useMemo/useCallback
  const arrayExpressions = new Map<IdentifierId, ArrayExpression>();
  // A custom hook may update its own state during render, or return a setter that is called
  let callsCustomHook = false;
  const exposeStateHook = (id: IdentifierId): void => {
    const hook = stateHooks.has(id) ? id : destructuredStateHooks.get(id);
    if (hook !== undefined) {
      inlinedState.delete(hook);
      exposedStateHooks.add(hook);
    }
  };
  /**
   * First pass identifies useState/useReducer which can be safely inlined. Any use
   * of the hook return other than destructuring (with a specific pattern) prevents
   * inlining.
   *
   * Supported cases:
   * - `const [state, ] = useState( <primitive-array-or-object> )`
   * - `const [state, ] = useReducer(..., <value>)`
   * - `const [state, ] = useReducer[..., <value>, <init>]`, if `init` is a function expression
   */
  for (const block of fn.body.blocks.values()) {
    for (const instr of block.instructions) {
      const {value} = instr;
      switch (value.kind) {
        case 'Primitive': {
          primitives.add(instr.lvalue.identifier.id);
          break;
        }
        case 'LoadGlobal': {
          unboundCallees.add(instr.lvalue.identifier.id);
          break;
        }
        case 'FunctionExpression': {
          functionExpressions.set(
            instr.lvalue.identifier.id,
            instr.lvalue.identifier.id,
          );
          unboundCallees.add(instr.lvalue.identifier.id);
          break;
        }
        /*
         * Only locals are followed. A context variable is reassigned somewhere, possibly in a
         * closure, so it may hold any of several functions.
         */
        case 'LoadLocal':
        case 'TypeCastExpression': {
          const from = value.kind === 'LoadLocal' ? value.place : value.value;
          if (
            (value.kind === 'LoadLocal' && from.identifier.name !== null) ||
            unboundCallees.has(from.identifier.id)
          ) {
            unboundCallees.add(instr.lvalue.identifier.id);
          }
          const held = functionExpressions.get(from.identifier.id);
          if (held !== undefined) {
            functionExpressions.set(instr.lvalue.identifier.id, held);
          }
          break;
        }
        case 'LoadContext': {
          unboundCallees.add(instr.lvalue.identifier.id);
          break;
        }
        case 'StoreLocal': {
          const held = functionExpressions.get(value.value.identifier.id);
          if (held !== undefined) {
            functionExpressions.set(value.lvalue.place.identifier.id, held);
          }
          break;
        }
        case 'ArrayExpression': {
          arrayExpressions.set(instr.lvalue.identifier.id, value);
          break;
        }
        case 'Destructure': {
          if (
            stateHooks.has(value.value.identifier.id) &&
            value.lvalue.pattern.kind === 'ArrayPattern' &&
            value.lvalue.pattern.items.length >= 1 &&
            value.lvalue.pattern.items[0].kind === 'Identifier'
          ) {
            // Allow destructuring of inlined states
            destructuredStateHooks.set(
              instr.lvalue.identifier.id,
              value.value.identifier.id,
            );
            continue;
          }
          break;
        }
        case 'MethodCall':
        case 'CallExpression': {
          const calleee =
            value.kind === 'CallExpression' ? value.callee : value.property;
          const hookKind = getHookKind(fn.env, calleee.identifier);
          if (hookKind === 'useState' || hookKind === 'useReducer') {
            stateHooks.set(instr.lvalue.identifier.id, instr.lvalue.identifier);
          } else if (hookKind === 'Custom') {
            callsCustomHook = true;
          }
          switch (hookKind) {
            case 'useReducer': {
              if (
                value.args.length === 2 &&
                value.args[0].kind === 'Identifier' &&
                value.args[1].kind === 'Identifier'
              ) {
                const arg = value.args[1];
                const replace: LoadLocal = {
                  kind: 'LoadLocal',
                  place: arg,
                  loc: arg.loc,
                };
                inlinedState.set(instr.lvalue.identifier.id, replace);
                if (primitives.has(arg.identifier.id)) {
                  constantState.add(instr.lvalue.identifier.id);
                }
              } else if (
                value.args.length === 3 &&
                value.args[0].kind === 'Identifier' &&
                value.args[1].kind === 'Identifier' &&
                value.args[2].kind === 'Identifier' &&
                /*
                 * `init(arg)` behaves like React's call of the initializer, which React makes only
                 * if `init` is defined, and without a receiver, only if `init` is a function
                 * expression. Types are inferred optimistically, so a Function type doesn't rule
                 * out undefined.
                 */
                functionExpressions.has(value.args[2].identifier.id)
              ) {
                const arg = value.args[1];
                const initializer = value.args[2];
                const replace: CallExpression = {
                  kind: 'CallExpression',
                  callee: initializer,
                  args: [arg],
                  loc: value.loc,
                };
                inlinedState.set(instr.lvalue.identifier.id, replace);
                reducerInitializers.add(instr.lvalue.identifier.id);
              }
              break;
            }
            case 'useState': {
              if (
                value.args.length === 1 &&
                value.args[0].kind === 'Identifier'
              ) {
                const arg = value.args[0];
                if (
                  isPrimitiveType(arg.identifier) ||
                  isPlainObjectType(arg.identifier) ||
                  isArrayType(arg.identifier)
                ) {
                  const replace: LoadLocal = {
                    kind: 'LoadLocal',
                    place: arg,
                    loc: arg.loc,
                  };
                  inlinedState.set(instr.lvalue.identifier.id, replace);
                  if (primitives.has(arg.identifier.id)) {
                    constantState.add(instr.lvalue.identifier.id);
                  }
                }
              }
              break;
            }
            case 'useMemo':
            case 'useCallback': {
              const callback = value.args[0];
              if (callback === undefined || callback.kind !== 'Identifier') {
                break;
              }
              const deps = value.args[1];
              const depsArray =
                deps !== undefined && deps.kind === 'Identifier'
                  ? arrayExpressions.get(deps.identifier.id)
                  : undefined;
              /*
               * On the first render, useMemo returns `fn()` and useCallback returns `fn`. React
               * calls `fn` without a receiver, and so does code that calls useCallback's result,
               * so a property (`useMemo(obj.compute, deps)`) keeps the hook. So does a dependency
               * list that can't simply be dropped: one that isn't an array literal, or that has a
               * spread element, whose iteration may run user code.
               */
              const inlinable =
                value.args.length <= 2 &&
                unboundCallees.has(callback.identifier.id) &&
                (deps === undefined ||
                  (depsArray !== undefined &&
                    depsArray.elements.every(
                      element => element.kind !== 'Spread',
                    )));
              if (inlinable) {
                manualMemos.push({
                  instr,
                  inlined:
                    hookKind === 'useMemo'
                      ? {
                          kind: 'CallExpression',
                          callee: callback,
                          args: [],
                          loc: value.loc,
                        }
                      : {kind: 'LoadLocal', place: callback, loc: value.loc},
                });
              }
              break;
            }
          }
        }
      }
      // Any use of useState/useReducer return besides destructuring prevents inlining
      if (stateHooks.size !== 0) {
        for (const operand of eachInstructionValueOperand(value)) {
          exposeStateHook(operand.identifier.id);
        }
      }
    }
    if (stateHooks.size !== 0) {
      for (const operand of eachTerminalOperand(block.terminal)) {
        exposeStateHook(operand.identifier.id);
      }
    }
  }
  /**
   * Second pass removes code that does not run during SSR: event handlers, effects, and the
   * event handler and ref props of builtin elements.
   */
  const removableFunctions = findRemovableFunctions(fn);
  for (const block of fn.body.blocks.values()) {
    for (const instr of block.instructions) {
      const {value} = instr;
      switch (value.kind) {
        case 'FunctionExpression': {
          if (removableFunctions.has(value.loweredFunc.func)) {
            emptyFunctionBody(value.loweredFunc.func);
          }
          break;
        }
        case 'JsxExpression': {
          if (
            value.tag.kind === 'BuiltinTag' &&
            value.tag.name.indexOf('-') === -1
          ) {
            const tag = value.tag.name;
            retainWhere(value.props, prop => {
              return (
                prop.kind === 'JsxSpreadAttribute' ||
                (!isKnownEventHandler(tag, prop.name) && prop.name !== 'ref')
              );
            });
          }
          break;
        }
        case 'MethodCall':
        case 'CallExpression': {
          const calleee =
            value.kind === 'CallExpression' ? value.callee : value.property;
          const hookKind = getHookKind(fn.env, calleee.identifier);
          switch (hookKind) {
            case 'useEffectEvent': {
              if (
                value.args.length === 1 &&
                value.args[0].kind === 'Identifier'
              ) {
                const load: LoadLocal = {
                  kind: 'LoadLocal',
                  place: value.args[0],
                  loc: value.loc,
                };
                instr.value = load;
              }
              break;
            }
            case 'useEffect':
            case 'useLayoutEffect':
            case 'useInsertionEffect': {
              // Drop effects
              instr.value = {
                kind: 'Primitive',
                value: undefined,
                loc: value.loc,
              };
              break;
            }
          }
        }
      }
    }
  }

  if (inlinedState.size === 0 && manualMemos.length === 0) {
    return;
  }

  /**
   * Inlining state drops its setter (or dispatch function) and evaluates its initial value on
   * every render pass, so it needs two guarantees. Liveness is computed the way dead code
   * elimination would see it after the removals above, without removing anything:
   *
   * - The setter is no longer read. A setter passed to a child, provided through context,
   *   returned from a custom hook, or called during render (which React supports) would be left
   *   undeclared, so that state keeps its hook.
   * - The value is the same in every render pass. A setter that is still read may update state
   *   during render, and React then renders the component again with the state and memoized
   *   values it already has. A custom hook may update its own state the same way, and a hook (or
   *   any other function that is not a component) may be rendered again by its caller. Inlined
   *   state and memoization would instead recompute their values. So when any of these is
   *   possible, useMemo/useCallback stay hooks, state that is read keeps its hook unless it starts
   *   at a primitive literal, and a reducer with an initializer keeps its hook even if its state
   *   is unread: React calls `init` only on the first pass, and dead code elimination keeps it.
   *
   * useMemo/useCallback are inlined first, so that their dependency lists do not count as reads.
   */
  const memoHooks = new Map<Instruction, InstructionValue>();
  for (const {instr, inlined} of manualMemos) {
    memoHooks.set(instr, instr.value);
    instr.value = inlined;
  }
  let live = findReferencedIdentifiers(fn);
  const renderPhaseUpdatesPossible =
    callsCustomHook ||
    fn.fnType !== 'Component' ||
    isAnySetterRead(fn, stateHooks, exposedStateHooks, live);
  if (renderPhaseUpdatesPossible && memoHooks.size !== 0) {
    for (const [instr, value] of memoHooks) {
      instr.value = value;
    }
    live = findReferencedIdentifiers(fn);
  }
  if (inlinedState.size === 0) {
    return;
  }
  const stateRead = new Set<IdentifierId>();
  for (const block of fn.body.blocks.values()) {
    for (const instr of block.instructions) {
      const {value} = instr;
      if (
        value.kind !== 'Destructure' ||
        !stateHooks.has(value.value.identifier.id) ||
        value.lvalue.pattern.kind !== 'ArrayPattern'
      ) {
        continue;
      }
      const [state, ...rest] = value.lvalue.pattern.items;
      if (isAnyItemRead(rest, live)) {
        inlinedState.delete(value.value.identifier.id);
      }
      if (
        state?.kind === 'Identifier' &&
        live.isIdOrNameUsed(state.identifier)
      ) {
        stateRead.add(value.value.identifier.id);
      }
    }
  }
  if (renderPhaseUpdatesPossible) {
    for (const id of [...inlinedState.keys()]) {
      if (
        reducerInitializers.has(id) ||
        (stateRead.has(id) && !constantState.has(id))
      ) {
        inlinedState.delete(id);
      }
    }
  }
  inlineState(fn, inlinedState);
}

/**
 * Whether a state hook's setter (or dispatch function) is still read, or a state hook's result
 * is used other than by destructuring.
 */
function isAnySetterRead(
  fn: HIRFunction,
  stateHooks: Map<IdentifierId, Identifier>,
  exposedStateHooks: Set<IdentifierId>,
  live: State,
): boolean {
  for (const [id, identifier] of stateHooks) {
    if (exposedStateHooks.has(id) && live.isIdUsed(identifier)) {
      return true;
    }
  }
  for (const block of fn.body.blocks.values()) {
    for (const instr of block.instructions) {
      const {value} = instr;
      if (
        value.kind === 'Destructure' &&
        stateHooks.has(value.value.identifier.id) &&
        value.lvalue.pattern.kind === 'ArrayPattern' &&
        isAnyItemRead(value.lvalue.pattern.items.slice(1), live)
      ) {
        return true;
      }
    }
  }
  return false;
}

function isAnyItemRead(
  items: Array<Place | SpreadPattern | Hole>,
  live: State,
): boolean {
  return items.some(item =>
    item.kind === 'Identifier'
      ? live.isIdOrNameUsed(item.identifier)
      : item.kind === 'Spread' && live.isIdOrNameUsed(item.place.identifier),
  );
}

/**
 * Replaces the given useState/useReducer calls with their initial value, and their
 * `[state, ...]` destructuring with a StoreLocal of the state.
 */
function inlineState(
  fn: HIRFunction,
  inline: Map<IdentifierId, InstructionValue>,
): void {
  for (const block of fn.body.blocks.values()) {
    for (const instr of block.instructions) {
      const {value} = instr;
      switch (value.kind) {
        case 'Destructure': {
          if (inline.has(value.value.identifier.id)) {
            // Canonical check is part of determining if state can inline, this is for TS
            CompilerError.invariant(
              value.lvalue.pattern.kind === 'ArrayPattern' &&
                value.lvalue.pattern.items.length >= 1 &&
                value.lvalue.pattern.items[0].kind === 'Identifier',
              {
                reason:
                  'Expected a valid destructuring pattern for inlined state',
                message: 'Expected a valid destructuring pattern',
                loc: value.loc,
              },
            );
            const store: StoreLocal = {
              kind: 'StoreLocal',
              loc: value.loc,
              type: null,
              lvalue: {
                kind: value.lvalue.kind,
                place: value.lvalue.pattern.items[0],
              },
              value: value.value,
            };
            instr.value = store;
          }
          break;
        }
        case 'MethodCall':
        case 'CallExpression': {
          const calleee =
            value.kind === 'CallExpression' ? value.callee : value.property;
          const hookKind = getHookKind(fn.env, calleee.identifier);
          if (hookKind === 'useReducer' || hookKind === 'useState') {
            const replace = inline.get(instr.lvalue.identifier.id);
            if (replace != null) {
              instr.value = replace;
            }
          }
          break;
        }
      }
    }
  }
}

function hasKnownNonRenderCall(fn: HIRFunction): boolean {
  for (const block of fn.body.blocks.values()) {
    for (const instr of block.instructions) {
      if (
        instr.value.kind === 'CallExpression' &&
        (isSetStateType(instr.value.callee.identifier) ||
          isStartTransitionType(instr.value.callee.identifier))
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns the functions to empty as event handlers: function expressions that call setState or
 * startTransition, and that nothing running during render can observe.
 *
 * Calling a setter does not make a function an event handler. React supports a component
 * updating its own state while it renders, and code often does so through a helper
 * (`onRenderItem(item)`) or an array callback (`items.forEach(item => setMax(item))`).
 *
 * The compiled function runs during render, and so does every function that code running during
 * render calls, tests, stores, or passes along. A few places are assumed to receive event
 * handlers, which React does not call while rendering on the server: `on*` props of components
 * and every prop of builtin elements, the arguments of React hooks that do not call them during
 * render (effects, useCallback, useRef, ...), and the value a component returns. A function that
 * only reaches those places is emptied rather than removed, so it can still be called, tested and
 * passed along like the original. Functions are followed through locals, context variables,
 * objects, arrays, and hooks that return what they are given.
 */
function findRemovableFunctions(fn: HIRFunction): Set<HIRFunction> {
  const removable = new Set<HIRFunction>();
  for (const block of fn.body.blocks.values()) {
    for (const instr of block.instructions) {
      if (
        instr.value.kind === 'FunctionExpression' &&
        hasKnownNonRenderCall(instr.value.loweredFunc.func)
      ) {
        removable.add(instr.value.loweredFunc.func);
      }
    }
  }
  if (removable.size === 0) {
    return removable;
  }
  const flow = new ValueFlow();
  const functions: Array<HIRFunction> = [];
  collectFunctions(fn, functions);
  for (const f of functions) {
    flow.collect(f);
  }
  flow.propagate();

  const runsDuringRender = new Set<HIRFunction>([fn]);
  const queue: Array<HIRFunction> = [fn];
  while (queue.length !== 0) {
    const current = queue.pop()!;
    for (const place of eachRenderUse(current, current === fn, flow)) {
      for (const used of flow.reach(place)) {
        if (!runsDuringRender.has(used)) {
          runsDuringRender.add(used);
          queue.push(used);
        }
      }
    }
  }
  for (const f of runsDuringRender) {
    removable.delete(f);
  }
  return removable;
}

function collectFunctions(
  fn: HIRFunction,
  functions: Array<HIRFunction>,
): void {
  functions.push(fn);
  for (const block of fn.body.blocks.values()) {
    for (const instr of block.instructions) {
      if (
        instr.value.kind === 'FunctionExpression' ||
        instr.value.kind === 'ObjectMethod'
      ) {
        collectFunctions(instr.value.loweredFunc.func, functions);
      }
    }
  }
}

/**
 * The functions each value may hold, following moves through locals, context variables, phis,
 * objects, arrays, iterators, and hooks that return what they are given. Objects and arrays hold
 * every function stored in them. `direct` has the values that may be a function themselves,
 * rather than an object or array holding one: function expressions, values loaded out of an
 * object, array or iterator that holds a function, and the values those move into.
 *
 * Rather than computing the set of functions every value holds, which is quadratic when many
 * functions share an object, `reach` walks the moves backward from the values that render uses,
 * visiting each value at most once.
 */
class ValueFlow {
  direct: Set<IdentifierId> = new Set();
  // The function each function expression or object method defines
  #defined: Map<IdentifierId, HIRFunction> = new Map();
  // The values each value moves into, and the values that move into each value
  #moves: Map<IdentifierId, Array<IdentifierId>> = new Map();
  #sources: Map<IdentifierId, Array<IdentifierId>> = new Map();
  #directMoves: Map<IdentifierId, Array<IdentifierId>> = new Map();
  // Values loaded out of another value, which may be a function if that value holds one
  #loads: Array<[IdentifierId, IdentifierId]> = [];
  #reached: Set<IdentifierId> = new Set();

  collect(fn: HIRFunction): void {
    for (const block of fn.body.blocks.values()) {
      for (const phi of block.phis) {
        for (const operand of phi.operands.values()) {
          this.#move(operand, phi.place, true);
        }
      }
      for (const instr of block.instructions) {
        const {lvalue, value} = instr;
        switch (value.kind) {
          case 'FunctionExpression':
          case 'ObjectMethod': {
            this.#defined.set(lvalue.identifier.id, value.loweredFunc.func);
            this.direct.add(lvalue.identifier.id);
            break;
          }
          case 'LoadLocal':
          case 'LoadContext': {
            this.#move(value.place, lvalue, true);
            break;
          }
          case 'StoreLocal':
          case 'StoreContext': {
            this.#move(value.value, value.lvalue.place, true);
            this.#move(value.value, lvalue, true);
            break;
          }
          case 'TypeCastExpression': {
            this.#move(value.value, lvalue, true);
            break;
          }
          case 'Destructure': {
            for (const place of eachPatternOperand(value.lvalue.pattern)) {
              this.#load(value.value, place);
            }
            this.#move(value.value, lvalue, true);
            break;
          }
          case 'PropertyLoad':
          case 'ComputedLoad': {
            this.#load(value.object, lvalue);
            break;
          }
          case 'PropertyStore':
          case 'ComputedStore': {
            this.#move(value.value, lvalue, true);
            break;
          }
          case 'ObjectExpression': {
            for (const property of value.properties) {
              this.#move(property.place, lvalue, false);
            }
            break;
          }
          case 'ArrayExpression': {
            for (const element of value.elements) {
              if (element.kind === 'Identifier') {
                this.#move(element, lvalue, false);
              } else if (element.kind === 'Spread') {
                this.#move(element.place, lvalue, false);
              }
            }
            break;
          }
          case 'GetIterator': {
            this.#move(value.collection, lvalue, false);
            break;
          }
          case 'IteratorNext': {
            this.#load(value.iterator, lvalue);
            this.#load(value.collection, lvalue);
            break;
          }
          case 'CallExpression':
          case 'MethodCall': {
            const callee =
              value.kind === 'CallExpression' ? value.callee : value.property;
            const hook = hookArgumentUses(fn, callee, value.args);
            if (hook !== null) {
              for (const arg of hook.returned) {
                this.#move(arg, lvalue, hook.returnsArgument);
              }
            }
            break;
          }
        }
      }
    }
  }

  propagate(): void {
    const holdsFunction = new Set<IdentifierId>(this.#defined.keys());
    const queue = [...holdsFunction];
    while (queue.length !== 0) {
      const id = queue.pop()!;
      for (const into of this.#moves.get(id) ?? []) {
        if (!holdsFunction.has(into)) {
          holdsFunction.add(into);
          queue.push(into);
        }
      }
    }
    for (const [from, into] of this.#loads) {
      if (holdsFunction.has(from)) {
        this.direct.add(into);
      }
    }
    const directQueue = [...this.direct];
    while (directQueue.length !== 0) {
      const id = directQueue.pop()!;
      for (const into of this.#directMoves.get(id) ?? []) {
        if (!this.direct.has(into)) {
          this.direct.add(into);
          directQueue.push(into);
        }
      }
    }
  }

  /**
   * Yields the functions that `place` may hold, except those an earlier call already yielded.
   */
  *reach(place: Place): Iterable<HIRFunction> {
    if (this.#reached.has(place.identifier.id)) {
      return;
    }
    this.#reached.add(place.identifier.id);
    const stack = [place.identifier.id];
    while (stack.length !== 0) {
      const id = stack.pop()!;
      const defined = this.#defined.get(id);
      if (defined !== undefined) {
        yield defined;
      }
      for (const source of this.#sources.get(id) ?? []) {
        if (!this.#reached.has(source)) {
          this.#reached.add(source);
          stack.push(source);
        }
      }
    }
  }

  #load(from: Place, into: Place): void {
    this.#move(from, into, false);
    this.#loads.push([from.identifier.id, into.identifier.id]);
  }

  #move(from: Place, into: Place, direct: boolean): void {
    if (from.identifier.id === into.identifier.id) {
      return;
    }
    getOrInsertWith(this.#moves, from.identifier.id, () => []).push(
      into.identifier.id,
    );
    getOrInsertWith(this.#sources, into.identifier.id, () => []).push(
      from.identifier.id,
    );
    if (direct) {
      getOrInsertWith(this.#directMoves, from.identifier.id, () => []).push(
        into.identifier.id,
      );
    }
  }
}

/**
 * How a hook uses its arguments, or null if the callee is not a hook: the arguments it may call
 * during render, and those its result may hold (`returnsArgument` if it returns the argument
 * itself). A custom hook may do both with every argument.
 */
function hookArgumentUses(
  fn: HIRFunction,
  callee: Place,
  args: Array<Place | SpreadPattern>,
): {
  called: Array<Place>;
  returned: Array<Place>;
  returnsArgument: boolean;
} | null {
  const hookKind = getHookKind(fn.env, callee.identifier);
  if (hookKind === null) {
    return null;
  }
  const places = args.map(arg => (arg.kind === 'Identifier' ? arg : arg.place));
  switch (hookKind) {
    case 'useState': {
      // A lazy initial value
      return {called: places, returned: [], returnsArgument: false};
    }
    case 'useReducer': {
      /*
       * React calls `init(initialArg)` on mount, so `init` may call functions in `initialArg`.
       * React calls the reducer only when `dispatch` is called.
       */
      return {
        called: places.length > 2 ? places.slice(1) : [],
        returned: places.slice(0, 2),
        returnsArgument: false,
      };
    }
    case 'useMemo': {
      return {called: places.slice(0, 1), returned: [], returnsArgument: false};
    }
    case 'useCallback':
    case 'useEffectEvent': {
      return {called: [], returned: places.slice(0, 1), returnsArgument: true};
    }
    case 'useRef':
    case 'useOptimistic': {
      return {called: [], returned: places.slice(0, 1), returnsArgument: false};
    }
    case 'useActionState': {
      // On the server, calling the returned dispatch function calls the action
      return {called: [], returned: places.slice(0, 2), returnsArgument: false};
    }
    case 'useEffect':
    case 'useLayoutEffect':
    case 'useInsertionEffect':
    case 'useImperativeHandle':
    case 'useContext':
    case 'useTransition': {
      return {called: [], returned: [], returnsArgument: false};
    }
    default: {
      return {called: places, returned: places, returnsArgument: false};
    }
  }
}

/**
 * Yields the places whose value render may call or otherwise observe when `fn` runs during
 * render. Moves between values are left to ValueFlow, and a nested function's body is visited
 * only if that function itself runs during render.
 */
function* eachRenderUse(
  fn: HIRFunction,
  isOutermost: boolean,
  flow: ValueFlow,
): Iterable<Place> {
  for (const block of fn.body.blocks.values()) {
    for (const instr of block.instructions) {
      const {value} = instr;
      switch (value.kind) {
        case 'FunctionExpression':
        case 'ObjectMethod':
        case 'LoadLocal':
        case 'LoadContext':
        case 'StoreLocal':
        case 'StoreContext':
        case 'TypeCastExpression':
        case 'IteratorNext':
        // Markers for manual memoization, which does not run
        case 'StartMemoize':
        case 'FinishMemoize': {
          break;
        }
        case 'PropertyLoad': {
          // Reading a property of a function, such as `fn.length`, needs the function itself
          if (flow.direct.has(value.object.identifier.id)) {
            yield value.object;
          }
          break;
        }
        case 'Destructure': {
          // An array pattern iterates its value, which runs the value's own iterator
          if (
            flow.direct.has(value.value.identifier.id) ||
            (value.lvalue.pattern.kind === 'ArrayPattern' &&
              !hasBuiltInIterator(value.value.identifier))
          ) {
            yield value.value;
          }
          break;
        }
        case 'ArrayExpression': {
          for (const element of value.elements) {
            if (
              element.kind === 'Spread' &&
              !hasBuiltInIterator(element.place.identifier)
            ) {
              yield element.place;
            }
          }
          break;
        }
        case 'GetIterator': {
          if (!hasBuiltInIterator(value.collection.identifier)) {
            yield value.collection;
          }
          break;
        }
        case 'ComputedLoad': {
          if (flow.direct.has(value.object.identifier.id)) {
            yield value.object;
          }
          yield value.property;
          break;
        }
        case 'ObjectExpression': {
          for (const property of value.properties) {
            if (property.kind !== 'ObjectProperty') {
              continue;
            }
            if (property.key.kind === 'computed') {
              yield property.key.name;
            } else if (property.key.name === '__proto__') {
              /*
               * `{__proto__: proto}` sets the object's prototype, whose getters may call any
               * function the object holds when render reads a property
               */
              yield instr.lvalue;
            }
          }
          break;
        }
        case 'JsxExpression': {
          if (value.tag.kind === 'Identifier') {
            yield value.tag;
            // A component may call any prop during render, except event handlers and refs
            for (const prop of value.props) {
              if (prop.kind === 'JsxSpreadAttribute') {
                yield prop.argument;
              } else if (
                !isKnownEventHandler('', prop.name) &&
                prop.name !== 'ref'
              ) {
                yield prop.place;
              }
            }
          }
          if (value.children != null) {
            // Children may be render props
            yield* value.children;
          }
          break;
        }
        case 'CallExpression':
        case 'MethodCall': {
          const callee =
            value.kind === 'CallExpression' ? value.callee : value.property;
          yield callee;
          if (value.kind === 'MethodCall') {
            yield value.receiver;
          }
          const hook = hookArgumentUses(fn, callee, value.args);
          if (hook === null) {
            for (const arg of value.args) {
              yield arg.kind === 'Identifier' ? arg : arg.place;
            }
          } else {
            yield* hook.called;
          }
          break;
        }
        default: {
          yield* eachInstructionValueOperand(value);
        }
      }
    }
    // A component's return value is rendered, and the JSX case above covers its props
    if (
      !(
        isOutermost &&
        fn.fnType === 'Component' &&
        block.terminal.kind === 'return'
      )
    ) {
      yield* eachTerminalOperand(block.terminal);
    }
  }
}

/**
 * Whether iterating a value runs only React's or the language's own code. A Primitive type isn't
 * enough: types are inferred optimistically, so a value used in arithmetic may still be an object
 * with its own iterator.
 */
function hasBuiltInIterator(identifier: Identifier): boolean {
  return (
    isArrayType(identifier) || isMapType(identifier) || isSetType(identifier)
  );
}

/**
 * Replaces a function's body with an empty one and keeps its parameters, so that the function
 * can still be called, tested and passed along: `() => {}`. A rest parameter is dropped: it
 * doesn't count toward the function's `length`, and its unnamed temporary would need a name.
 */
function emptyFunctionBody(fn: HIRFunction): void {
  fn.params = fn.params.filter(param => param.kind !== 'Spread');
  const place = createTemporaryPlace(fn.env, GeneratedSource);
  const block: BasicBlock = {
    kind: 'block',
    id: fn.body.entry,
    instructions: [
      {
        id: makeInstructionId(0),
        lvalue: place,
        value: {kind: 'Primitive', value: undefined, loc: GeneratedSource},
        effects: null,
        loc: GeneratedSource,
      },
    ],
    terminal: {
      kind: 'return',
      returnVariant: 'Void',
      loc: GeneratedSource,
      value: {...place},
      id: makeInstructionId(1),
      effects: null,
    },
    preds: new Set(),
    phis: new Set(),
  };
  fn.body.blocks = new Map([[block.id, block]]);
  fn.context = [];
  fn.aliasingEffects = [];
}

const EVENT_HANDLER_PATTERN = /^on[A-Z]/;
function isKnownEventHandler(_tag: string, prop: string): boolean {
  return EVENT_HANDLER_PATTERN.test(prop);
}
