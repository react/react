/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {CompilerError} from '..';
import {
  ArrayExpression,
  CallExpression,
  getHookKind,
  HIRFunction,
  Identifier,
  Hole,
  IdentifierId,
  Instruction,
  InstructionKind,
  InstructionValue,
  isArrayType,
  isPlainObjectType,
  isPrimitiveType,
  isSetStateType,
  isStartTransitionType,
  LoadLocal,
  Place,
  SpreadPattern,
  StoreLocal,
} from '../HIR';
import {
  eachInstructionValueOperand,
  eachTerminalOperand,
} from '../HIR/visitors';
import {retainWhere} from '../Utils/utils';
import {findReferencedIdentifiers, State} from './DeadCodeElimination';

/**
 * Optimizes the code for running specifically in an SSR environment. This optimization
 * asssumes that event handlers (functions that call setState or startTransition) are not
 * called during render, which allows removing them.
 *
 * Optimizations:
 * - Inline useState/useReducer whose setter or dispatch function is not read once the
 *   optimizations below are applied, and whose value is the same in every render pass
 * - Remove effects
 * - Remove refs where known to be unused during render (eg directly passed to a dom node)
 * - Remove event handlers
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
  /*
   * Function expressions to keep even if they call a setter: React calls them during render (a
   * useMemo callback, a lazy initial state, a reducer initializer, or a custom hook's argument),
   * or compares them as dependencies of useMemo/useCallback, which needs a new function each time
   * the component renders, as in the original
   */
  const keptFunctions = new Set<IdentifierId>();
  // Function declarations, which stay functions: codegen emits them as declarations
  const functionDeclarations = new Set<IdentifierId>();
  // Array literals, to check the dependency lists of useMemo/useCallback
  const arrayExpressions = new Map<IdentifierId, ArrayExpression>();
  /*
   * Whether a useMemo callback may be a function the pass can't identify, as in
   * `useMemo(cond ? a : b, deps)`. Any function expression may then run during render.
   */
  let unresolvedMemoCallback = false;
  // The function expression a place holds, for places that hold one
  const functionExpressions = new Map<IdentifierId, IdentifierId>();
  // A custom hook may update its own state during render, or return a setter that is called
  let callsCustomHook = false;
  const exposeStateHook = (id: IdentifierId): void => {
    const hook = stateHooks.has(id) ? id : destructuredStateHooks.get(id);
    if (hook !== undefined) {
      inlinedState.delete(hook);
      exposedStateHooks.add(hook);
    }
  };
  const keepFunction = (
    place: Place | SpreadPattern | Hole | undefined,
  ): void => {
    if (place !== undefined && place.kind === 'Identifier') {
      const held = functionExpressions.get(place.identifier.id);
      if (held !== undefined) {
        keptFunctions.add(held);
      }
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
          if (value.lvalue.kind === InstructionKind.Function) {
            functionDeclarations.add(value.value.identifier.id);
          }
          break;
        }
        case 'StoreContext': {
          if (value.lvalue.kind === InstructionKind.Function) {
            functionDeclarations.add(value.value.identifier.id);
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
            // A custom hook may call its arguments during render
            for (const arg of value.args) {
              keepFunction(arg);
            }
          }
          switch (hookKind) {
            case 'useReducer': {
              // React calls a reducer initializer during render
              keepFunction(value.args[2]);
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
              // React calls a lazy initial state during render
              keepFunction(value.args[0]);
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
              for (const element of depsArray?.elements ?? []) {
                keepFunction(element);
              }
              if (hookKind === 'useMemo') {
                const held = functionExpressions.get(callback.identifier.id);
                if (held !== undefined) {
                  keptFunctions.add(held);
                } else {
                  unresolvedMemoCallback = true;
                }
              }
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
  for (const block of fn.body.blocks.values()) {
    for (const instr of block.instructions) {
      const {value} = instr;
      switch (value.kind) {
        case 'FunctionExpression': {
          // useMemo runs its callback during render
          if (
            !unresolvedMemoCallback &&
            !keptFunctions.has(instr.lvalue.identifier.id) &&
            !functionDeclarations.has(instr.lvalue.identifier.id) &&
            hasKnownNonRenderCall(value.loweredFunc.func)
          ) {
            instr.value = {
              kind: 'Primitive',
              value: undefined,
              loc: value.loc,
            };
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

const EVENT_HANDLER_PATTERN = /^on[A-Z]/;
function isKnownEventHandler(_tag: string, prop: string): boolean {
  return EVENT_HANDLER_PATTERN.test(prop);
}
