// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.

//! Optimizes the code for running in an SSR environment.
//!
//! Assumes that event handlers (functions that call setState or startTransition)
//! are not called during render, which allows removing them.
//!
//! Optimizations:
//! - Inline useState/useReducer whose setter or dispatch function is not read
//!   once the optimizations below are applied, and whose value is the same in
//!   every render pass
//! - Remove effects (useEffect, useLayoutEffect, useInsertionEffect)
//! - Remove event handlers (functions that call setState or startTransition)
//! - Remove known event handler props and ref props from builtin JSX tags
//! - Inline useEffectEvent to its argument
//! - Inline useMemo/useCallback in a function that renders only once
//!
//! Ported from TypeScript `src/Optimization/OptimizeForSSR.ts`.

use rustc_hash::{FxHashMap, FxHashSet};

use react_compiler_hir::environment::Environment;
use react_compiler_hir::object_shape::HookKind;
use react_compiler_hir::visitors::{each_instruction_value_operand, each_terminal_operand};
use react_compiler_hir::{
    ArrayElement, ArrayPatternElement, HirFunction, IdentifierId, InstructionId, InstructionKind,
    InstructionValue, Place, PlaceOrSpread, PrimitiveValue, ReactFunctionType, is_set_state_type,
    is_start_transition_type,
};

use crate::dead_code_elimination::{
    State, find_referenced_identifiers, is_id_or_name_used, is_id_used,
};

/// Optimizes a function for SSR by inlining state hooks, removing effects,
/// removing event handlers, and stripping known event handler / ref JSX props.
///
/// Corresponds to TS `optimizeForSSR(fn: HIRFunction): void`.
pub fn optimize_for_ssr(func: &mut HirFunction, env: &Environment) {
    // Phase 1: Identify useState/useReducer calls that can be safely inlined.
    //
    // For useState(initialValue) where initialValue is primitive/object/array,
    // store a LoadLocal of the initial value.
    //
    // For useReducer(reducer, initialArg) store a LoadLocal of initialArg.
    // For useReducer(reducer, initialArg, init) store a CallExpression of init(initialArg), if
    // `init` is a known function.
    //
    // Any use of the hook return other than the expected destructuring pattern
    // prevents inlining (we delete from inlined_state if we see the identifier used
    // as an operand elsewhere).
    let mut inlined_state: FxHashMap<IdentifierId, InlinedStateReplacement> = FxHashMap::default();
    // The results of every useState/useReducer call, whether or not it can be inlined, mapped to
    // the identifier their liveness is tracked by
    let mut state_hooks: FxHashMap<IdentifierId, IdentifierId> = FxHashMap::default();
    // State hook results used other than by `[state, ...] = <result>` destructuring
    let mut exposed_state_hooks: FxHashSet<IdentifierId> = FxHashSet::default();
    // The results of `[state, ...] = <state hook result>` destructurings, mapped to the hook
    // result. A destructuring assignment evaluates to the whole tuple:
    // `pair = ([state, setState] = ...)`
    let mut destructured_state_hooks: FxHashMap<IdentifierId, IdentifierId> = FxHashMap::default();
    // Inlinable state whose initial value is a primitive literal
    let mut constant_state: FxHashSet<IdentifierId> = FxHashSet::default();
    // Inlinable useReducer calls with an initializer, which React calls only on mount
    let mut reducer_initializers: FxHashSet<IdentifierId> = FxHashSet::default();
    let mut primitives: FxHashSet<IdentifierId> = FxHashSet::default();
    // Places that `place()` calls without a receiver: a function expression, a variable, or a
    // temporary holding one. Codegen may substitute any other temporary into the call, so a
    // temporary holding `obj.compute` would become the call `obj.compute()`.
    let mut unbound_callees: FxHashSet<IdentifierId> = FxHashSet::default();
    // useMemo/useCallback calls, which stay hooks unless the function renders only once, with
    // what they return on the first render
    let mut manual_memos: Vec<(InstructionId, InstructionValue)> = Vec::new();
    // Function expressions to keep even if they call a setter: React calls them during render (a
    // useMemo callback, a lazy initial state, a reducer initializer, or a custom hook's argument),
    // or compares them as dependencies of useMemo/useCallback, which needs a new function each
    // time the component renders, as in the original
    let mut kept_functions: FxHashSet<IdentifierId> = FxHashSet::default();
    // Function declarations, which stay functions: codegen emits them as declarations
    let mut function_declarations: FxHashSet<IdentifierId> = FxHashSet::default();
    // Array literals, to check the dependency lists of useMemo/useCallback
    let mut array_expressions: FxHashMap<IdentifierId, Vec<ArrayElement>> = FxHashMap::default();
    // Whether a useMemo callback may be a function the pass can't identify, as in
    // `useMemo(cond ? a : b, deps)`. Any function expression may then run during render.
    let mut unresolved_memo_callback = false;
    // The function expression a place holds, for places that hold one
    let mut function_expressions: FxHashMap<IdentifierId, IdentifierId> = FxHashMap::default();
    // A custom hook may update its own state during render, or return a setter that is called
    let mut calls_custom_hook = false;

    for (_block_id, block) in &func.body.blocks {
        for &instr_id in &block.instructions {
            let instr = &func.instructions[instr_id.0 as usize];
            let lvalue_id = env.identifiers[instr.lvalue.identifier.0 as usize].id;
            match &instr.value {
                InstructionValue::Primitive { .. } => {
                    primitives.insert(lvalue_id);
                }
                InstructionValue::LoadGlobal { .. } => {
                    unbound_callees.insert(lvalue_id);
                }
                InstructionValue::FunctionExpression { .. } => {
                    function_expressions.insert(lvalue_id, lvalue_id);
                    unbound_callees.insert(lvalue_id);
                }
                // Only locals are followed. A context variable is reassigned somewhere, possibly in
                // a closure, so it may hold any of several functions.
                InstructionValue::LoadLocal { place: from, .. }
                | InstructionValue::TypeCastExpression { value: from, .. } => {
                    let from_identifier = &env.identifiers[from.identifier.0 as usize];
                    if (matches!(instr.value, InstructionValue::LoadLocal { .. })
                        && from_identifier.name.is_some())
                        || unbound_callees.contains(&from_identifier.id)
                    {
                        unbound_callees.insert(lvalue_id);
                    }
                    if let Some(&held) = function_expressions.get(&from_identifier.id) {
                        function_expressions.insert(lvalue_id, held);
                    }
                }
                InstructionValue::LoadContext { .. } => {
                    unbound_callees.insert(lvalue_id);
                }
                InstructionValue::StoreLocal { lvalue, value, .. } => {
                    let value_id = env.identifiers[value.identifier.0 as usize].id;
                    if let Some(&held) = function_expressions.get(&value_id) {
                        function_expressions
                            .insert(env.identifiers[lvalue.place.identifier.0 as usize].id, held);
                    }
                    if lvalue.kind == InstructionKind::Function {
                        function_declarations.insert(value_id);
                    }
                }
                InstructionValue::StoreContext { lvalue, value, .. } => {
                    if lvalue.kind == InstructionKind::Function {
                        function_declarations
                            .insert(env.identifiers[value.identifier.0 as usize].id);
                    }
                }
                InstructionValue::ArrayExpression { elements, .. } => {
                    array_expressions.insert(lvalue_id, elements.clone());
                }
                InstructionValue::Destructure { value, lvalue, .. } => {
                    let value_id = env.identifiers[value.identifier.0 as usize].id;
                    if state_hooks.contains_key(&value_id) {
                        if let react_compiler_hir::Pattern::Array(arr) = &lvalue.pattern {
                            if let Some(ArrayPatternElement::Place(_)) = arr.items.first() {
                                // Allow destructuring of inlined states
                                destructured_state_hooks.insert(lvalue_id, value_id);
                                continue;
                            }
                        }
                    }
                }
                InstructionValue::MethodCall { property, args, .. }
                | InstructionValue::CallExpression {
                    callee: property,
                    args,
                    ..
                } => {
                    // Determine callee based on instruction kind
                    let callee_id = property.identifier;
                    let hook_kind = get_hook_kind(env, callee_id);
                    if matches!(hook_kind, Some(HookKind::UseState | HookKind::UseReducer)) {
                        state_hooks.insert(lvalue_id, instr.lvalue.identifier);
                    } else if matches!(hook_kind, Some(HookKind::Custom)) {
                        calls_custom_hook = true;
                        // A custom hook may call its arguments during render
                        for arg in args {
                            if let PlaceOrSpread::Place(place) = arg {
                                keep_function(
                                    place,
                                    env,
                                    &function_expressions,
                                    &mut kept_functions,
                                );
                            }
                        }
                    }
                    match hook_kind {
                        Some(HookKind::UseReducer) => {
                            // React calls a reducer initializer during render
                            if let Some(PlaceOrSpread::Place(init)) = args.get(2) {
                                keep_function(
                                    init,
                                    env,
                                    &function_expressions,
                                    &mut kept_functions,
                                );
                            }
                            if args.len() == 2 {
                                if let (PlaceOrSpread::Place(_), PlaceOrSpread::Place(arg)) =
                                    (&args[0], &args[1])
                                {
                                    inlined_state.insert(
                                        lvalue_id,
                                        InlinedStateReplacement::LoadLocal {
                                            place: arg.clone(),
                                            loc: arg.loc,
                                        },
                                    );
                                    if primitives
                                        .contains(&env.identifiers[arg.identifier.0 as usize].id)
                                    {
                                        constant_state.insert(lvalue_id);
                                    }
                                }
                            } else if args.len() == 3 {
                                if let (
                                    PlaceOrSpread::Place(_),
                                    PlaceOrSpread::Place(arg),
                                    PlaceOrSpread::Place(initializer),
                                ) = (&args[0], &args[1], &args[2])
                                {
                                    // `init(arg)` behaves like React's call of the initializer,
                                    // which React makes only if `init` is defined, and without a
                                    // receiver, only if `init` is a function expression. Types are
                                    // inferred optimistically, so a Function type doesn't rule out
                                    // undefined.
                                    let initializer_id =
                                        env.identifiers[initializer.identifier.0 as usize].id;
                                    if function_expressions.contains_key(&initializer_id) {
                                        let call_loc = instr.value.loc().copied();
                                        inlined_state.insert(
                                            lvalue_id,
                                            InlinedStateReplacement::CallExpression {
                                                callee: initializer.clone(),
                                                arg: arg.clone(),
                                                loc: call_loc,
                                            },
                                        );
                                        reducer_initializers.insert(lvalue_id);
                                    }
                                }
                            }
                        }
                        Some(HookKind::UseState) => {
                            // React calls a lazy initial state during render
                            if let Some(PlaceOrSpread::Place(arg)) = args.first() {
                                keep_function(arg, env, &function_expressions, &mut kept_functions);
                            }
                            if args.len() == 1 {
                                if let PlaceOrSpread::Place(arg) = &args[0] {
                                    let arg_type = &env.types[env.identifiers
                                        [arg.identifier.0 as usize]
                                        .type_
                                        .0
                                        as usize];
                                    if react_compiler_hir::is_primitive_type(arg_type)
                                        || react_compiler_hir::is_plain_object_type(arg_type)
                                        || react_compiler_hir::is_array_type(arg_type)
                                    {
                                        inlined_state.insert(
                                            lvalue_id,
                                            InlinedStateReplacement::LoadLocal {
                                                place: arg.clone(),
                                                loc: arg.loc,
                                            },
                                        );
                                        if primitives.contains(
                                            &env.identifiers[arg.identifier.0 as usize].id,
                                        ) {
                                            constant_state.insert(lvalue_id);
                                        }
                                    }
                                }
                            }
                        }
                        Some(HookKind::UseMemo | HookKind::UseCallback) => {
                            if let Some(PlaceOrSpread::Place(callback)) = args.first() {
                                let is_memo = matches!(hook_kind, Some(HookKind::UseMemo));
                                let callback_id =
                                    env.identifiers[callback.identifier.0 as usize].id;
                                let deps = args.get(1);
                                let deps_array = match deps {
                                    Some(PlaceOrSpread::Place(deps)) => array_expressions
                                        .get(&env.identifiers[deps.identifier.0 as usize].id),
                                    _ => None,
                                };
                                for element in deps_array.into_iter().flatten() {
                                    if let ArrayElement::Place(place) = element {
                                        keep_function(
                                            place,
                                            env,
                                            &function_expressions,
                                            &mut kept_functions,
                                        );
                                    }
                                }
                                if is_memo {
                                    match function_expressions.get(&callback_id) {
                                        Some(&held) => {
                                            kept_functions.insert(held);
                                        }
                                        None => unresolved_memo_callback = true,
                                    }
                                }
                                // On the first render, useMemo returns `fn()` and useCallback
                                // returns `fn`. React calls `fn` without a receiver, and so does
                                // code that calls useCallback's result, so a property
                                // (`useMemo(obj.compute, deps)`) keeps the hook. So does a
                                // dependency list that can't simply be dropped: one that isn't an
                                // array literal, or that has a spread element, whose iteration
                                // may run user code.
                                let inlinable = args.len() <= 2
                                    && unbound_callees.contains(&callback_id)
                                    && (deps.is_none()
                                        || deps_array.is_some_and(|elements| {
                                            elements.iter().all(|element| {
                                                !matches!(element, ArrayElement::Spread(_))
                                            })
                                        }));
                                if inlinable {
                                    let loc = instr.value.loc().copied();
                                    let inlined = if is_memo {
                                        InstructionValue::CallExpression {
                                            callee: callback.clone(),
                                            args: Vec::new(),
                                            loc,
                                        }
                                    } else {
                                        InstructionValue::LoadLocal {
                                            place: callback.clone(),
                                            loc,
                                        }
                                    };
                                    manual_memos.push((instr_id, inlined));
                                }
                            }
                        }
                        _ => {}
                    }
                }
                _ => {}
            }

            // Any use of useState/useReducer return besides destructuring prevents inlining
            if !state_hooks.is_empty() {
                let operands = each_instruction_value_operand(&instr.value, env);
                for operand in &operands {
                    expose_state_hook(
                        env.identifiers[operand.identifier.0 as usize].id,
                        &state_hooks,
                        &destructured_state_hooks,
                        &mut inlined_state,
                        &mut exposed_state_hooks,
                    );
                }
            }
        }
        if !state_hooks.is_empty() {
            let operands = each_terminal_operand(&block.terminal);
            for operand in &operands {
                expose_state_hook(
                    env.identifiers[operand.identifier.0 as usize].id,
                    &state_hooks,
                    &destructured_state_hooks,
                    &mut inlined_state,
                    &mut exposed_state_hooks,
                );
            }
        }
    }

    // Phase 2: Remove code that does not run during SSR
    //
    // - Replace FunctionExpression with Primitive(undefined) if it calls setState/startTransition,
    //   unless useMemo runs it during render
    // - Remove known event handler props and ref props from builtin JSX tags
    // - Replace useEffectEvent(fn) with LoadLocal(fn)
    // - Replace useEffect/useLayoutEffect/useInsertionEffect with Primitive(undefined)
    for (_block_id, block) in &mut func.body.blocks {
        for &instr_id in &block.instructions {
            let instr = &mut func.instructions[instr_id.0 as usize];
            let lvalue_id = env.identifiers[instr.lvalue.identifier.0 as usize].id;
            match &instr.value {
                InstructionValue::FunctionExpression {
                    lowered_func, loc, ..
                } if !unresolved_memo_callback
                    && !kept_functions.contains(&lvalue_id)
                    && !function_declarations.contains(&lvalue_id) =>
                {
                    let inner_func = &env.functions[lowered_func.func.0 as usize];
                    if has_known_non_render_call(inner_func, env) {
                        let loc = *loc;
                        instr.value = InstructionValue::Primitive {
                            value: PrimitiveValue::Undefined,
                            loc,
                        };
                    }
                }
                InstructionValue::JsxExpression { tag, .. } => {
                    if let react_compiler_hir::JsxTag::Builtin(builtin) = tag {
                        // Only optimize non-custom-element builtin tags
                        if !builtin.name.contains('-') {
                            let tag_name = builtin.name.clone();
                            // Retain only props that are not known event handlers and not "ref"
                            if let InstructionValue::JsxExpression { props, .. } = &mut instr.value
                            {
                                props.retain(|prop| match prop {
                                    react_compiler_hir::JsxAttribute::SpreadAttribute {
                                        ..
                                    } => true,
                                    react_compiler_hir::JsxAttribute::Attribute {
                                        name, ..
                                    } => !is_known_event_handler(&tag_name, name) && name != "ref",
                                });
                            }
                        }
                    }
                }
                InstructionValue::MethodCall {
                    property,
                    args,
                    loc,
                    ..
                }
                | InstructionValue::CallExpression {
                    callee: property,
                    args,
                    loc,
                    ..
                } => {
                    let callee_id = property.identifier;
                    let hook_kind = get_hook_kind(env, callee_id);
                    match hook_kind {
                        Some(HookKind::UseEffectEvent) => {
                            if args.len() == 1 {
                                if let PlaceOrSpread::Place(arg) = &args[0] {
                                    let loc = *loc;
                                    instr.value = InstructionValue::LoadLocal {
                                        place: arg.clone(),
                                        loc,
                                    };
                                }
                            }
                        }
                        Some(
                            HookKind::UseEffect
                            | HookKind::UseLayoutEffect
                            | HookKind::UseInsertionEffect,
                        ) => {
                            let loc = *loc;
                            instr.value = InstructionValue::Primitive {
                                value: PrimitiveValue::Undefined,
                                loc,
                            };
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
        }
    }

    if inlined_state.is_empty() && manual_memos.is_empty() {
        return;
    }

    // Inlining state drops its setter (or dispatch function) and evaluates its initial value on
    // every render pass, so it needs two guarantees. Liveness is computed the way dead code
    // elimination would see it after the removals above, without removing anything:
    //
    // - The setter is no longer read. A setter passed to a child, provided through context,
    //   returned from a custom hook, or called during render (which React supports) would be
    //   left undeclared, so that state keeps its hook.
    // - The value is the same in every render pass. A setter that is still read may update state
    //   during render, and React then renders the component again with the state and memoized
    //   values it already has. A custom hook may update its own state the same way, and a hook
    //   (or any other function that is not a component) may be rendered again by its caller.
    //   Inlined state and memoization would instead recompute their values. So when any of these
    //   is possible, useMemo/useCallback stay hooks, state that is read keeps its hook unless it
    //   starts at a primitive literal, and a reducer with an initializer keeps its hook even if
    //   its state is unread: React calls `init` only on the first pass, and dead code
    //   elimination keeps it.
    //
    // useMemo/useCallback are inlined first, so that their dependency lists do not count as
    // reads.
    let mut memo_hooks: Vec<(InstructionId, InstructionValue)> = Vec::new();
    for (instr_id, inlined) in manual_memos {
        let original =
            std::mem::replace(&mut func.instructions[instr_id.0 as usize].value, inlined);
        memo_hooks.push((instr_id, original));
    }
    let mut live = find_referenced_identifiers(func, env);
    let render_phase_updates_possible = calls_custom_hook
        || func.fn_type != ReactFunctionType::Component
        || is_any_setter_read(func, env, &state_hooks, &exposed_state_hooks, &live);
    if render_phase_updates_possible && !memo_hooks.is_empty() {
        for (instr_id, original) in memo_hooks {
            func.instructions[instr_id.0 as usize].value = original;
        }
        live = find_referenced_identifiers(func, env);
    }
    if inlined_state.is_empty() {
        return;
    }
    let mut state_read: FxHashSet<IdentifierId> = FxHashSet::default();
    for (_block_id, block) in &func.body.blocks {
        for &instr_id in &block.instructions {
            let instr = &func.instructions[instr_id.0 as usize];
            let InstructionValue::Destructure { value, lvalue, .. } = &instr.value else {
                continue;
            };
            let value_id = env.identifiers[value.identifier.0 as usize].id;
            let react_compiler_hir::Pattern::Array(arr) = &lvalue.pattern else {
                continue;
            };
            if !state_hooks.contains_key(&value_id) {
                continue;
            }
            if is_any_item_read(arr.items.iter().skip(1), &live, env) {
                inlined_state.remove(&value_id);
            }
            if let Some(ArrayPatternElement::Place(state)) = arr.items.first() {
                if is_id_or_name_used(&live, &env.identifiers, state.identifier) {
                    state_read.insert(value_id);
                }
            }
        }
    }
    if render_phase_updates_possible {
        inlined_state.retain(|id, _| {
            !reducer_initializers.contains(id)
                && (!state_read.contains(id) || constant_state.contains(id))
        });
    }
    inline_state(func, env, &inlined_state);
}

/// Marks a state hook as used other than by `[state, ...] = <result>` destructuring, given an
/// operand that is its result or the result of such a destructuring.
fn expose_state_hook(
    id: IdentifierId,
    state_hooks: &FxHashMap<IdentifierId, IdentifierId>,
    destructured_state_hooks: &FxHashMap<IdentifierId, IdentifierId>,
    inlined_state: &mut FxHashMap<IdentifierId, InlinedStateReplacement>,
    exposed_state_hooks: &mut FxHashSet<IdentifierId>,
) {
    let hook = if state_hooks.contains_key(&id) {
        Some(id)
    } else {
        destructured_state_hooks.get(&id).copied()
    };
    if let Some(hook) = hook {
        inlined_state.remove(&hook);
        exposed_state_hooks.insert(hook);
    }
}

/// Adds the function expression `place` holds, if it holds one, to `kept`.
fn keep_function(
    place: &Place,
    env: &Environment,
    function_expressions: &FxHashMap<IdentifierId, IdentifierId>,
    kept: &mut FxHashSet<IdentifierId>,
) {
    if let Some(&held) = function_expressions.get(&env.identifiers[place.identifier.0 as usize].id)
    {
        kept.insert(held);
    }
}

/// Whether a state hook's setter (or dispatch function) is still read, or a state hook's result
/// is used other than by destructuring.
fn is_any_setter_read(
    func: &HirFunction,
    env: &Environment,
    state_hooks: &FxHashMap<IdentifierId, IdentifierId>,
    exposed_state_hooks: &FxHashSet<IdentifierId>,
    live: &State,
) -> bool {
    if state_hooks
        .iter()
        .any(|(id, identifier)| exposed_state_hooks.contains(id) && is_id_used(live, *identifier))
    {
        return true;
    }
    for (_block_id, block) in &func.body.blocks {
        for &instr_id in &block.instructions {
            let InstructionValue::Destructure { value, lvalue, .. } =
                &func.instructions[instr_id.0 as usize].value
            else {
                continue;
            };
            if !state_hooks.contains_key(&env.identifiers[value.identifier.0 as usize].id) {
                continue;
            }
            if let react_compiler_hir::Pattern::Array(arr) = &lvalue.pattern {
                if is_any_item_read(arr.items.iter().skip(1), live, env) {
                    return true;
                }
            }
        }
    }
    false
}

fn is_any_item_read<'a>(
    mut items: impl Iterator<Item = &'a ArrayPatternElement>,
    live: &State,
    env: &Environment,
) -> bool {
    items.any(|item| match item {
        ArrayPatternElement::Place(place) => {
            is_id_or_name_used(live, &env.identifiers, place.identifier)
        }
        ArrayPatternElement::Spread(spread) => {
            is_id_or_name_used(live, &env.identifiers, spread.place.identifier)
        }
        ArrayPatternElement::Hole => false,
    })
}

/// Replaces the given useState/useReducer calls with their initial value, and their
/// `[state, ...]` destructuring with a StoreLocal of the state.
fn inline_state(
    func: &mut HirFunction,
    env: &Environment,
    inline: &FxHashMap<IdentifierId, InlinedStateReplacement>,
) {
    for (_block_id, block) in &mut func.body.blocks {
        for &instr_id in &block.instructions {
            let instr = &mut func.instructions[instr_id.0 as usize];
            match &instr.value {
                InstructionValue::Destructure { value, lvalue, loc } => {
                    let value_id = env.identifiers[value.identifier.0 as usize].id;
                    if inline.contains_key(&value_id) {
                        // Invariant: destructuring pattern must be ArrayPattern with at least one Identifier item
                        if let react_compiler_hir::Pattern::Array(arr) = &lvalue.pattern {
                            if !arr.items.is_empty() {
                                if let ArrayPatternElement::Place(first_place) = &arr.items[0] {
                                    let loc = *loc;
                                    let kind = lvalue.kind;
                                    let store = InstructionValue::StoreLocal {
                                        lvalue: react_compiler_hir::LValue {
                                            place: first_place.clone(),
                                            kind,
                                        },
                                        value: value.clone(),
                                        type_annotation: None,
                                        loc,
                                    };
                                    instr.value = store;
                                }
                            }
                        }
                    }
                }
                InstructionValue::MethodCall { property, .. }
                | InstructionValue::CallExpression {
                    callee: property, ..
                } => {
                    let callee_id = property.identifier;
                    let hook_kind = get_hook_kind(env, callee_id);
                    if let Some(HookKind::UseReducer | HookKind::UseState) = hook_kind {
                        let lvalue_id = env.identifiers[instr.lvalue.identifier.0 as usize].id;
                        if let Some(replacement) = inline.get(&lvalue_id) {
                            instr.value = match replacement {
                                InlinedStateReplacement::LoadLocal { place, loc } => {
                                    InstructionValue::LoadLocal {
                                        place: place.clone(),
                                        loc: *loc,
                                    }
                                }
                                InlinedStateReplacement::CallExpression { callee, arg, loc } => {
                                    InstructionValue::CallExpression {
                                        callee: callee.clone(),
                                        args: vec![PlaceOrSpread::Place(arg.clone())],
                                        loc: *loc,
                                    }
                                }
                            };
                        }
                    }
                }
                _ => {}
            }
        }
    }
}

/// Replacement values for inlined useState/useReducer calls.
#[derive(Debug, Clone)]
enum InlinedStateReplacement {
    /// Replace with `LoadLocal { place }` — used for useState and useReducer(reducer, initialArg)
    LoadLocal {
        place: react_compiler_hir::Place,
        loc: Option<react_compiler_hir::SourceLocation>,
    },
    /// Replace with `CallExpression { callee, args: [arg] }` — used for useReducer(reducer, initialArg, init)
    CallExpression {
        callee: react_compiler_hir::Place,
        arg: react_compiler_hir::Place,
        loc: Option<react_compiler_hir::SourceLocation>,
    },
}

/// Returns true if the function body contains a call to setState or startTransition.
/// This identifies functions that are event handlers and can be replaced with undefined
/// during SSR.
///
/// Corresponds to TS `hasKnownNonRenderCall(fn: HIRFunction): boolean`.
fn has_known_non_render_call(func: &HirFunction, env: &Environment) -> bool {
    for (_block_id, block) in &func.body.blocks {
        for &instr_id in &block.instructions {
            let instr = &func.instructions[instr_id.0 as usize];
            if let InstructionValue::CallExpression { callee, .. } = &instr.value {
                let callee_type =
                    &env.types[env.identifiers[callee.identifier.0 as usize].type_.0 as usize];
                if is_set_state_type(callee_type) || is_start_transition_type(callee_type) {
                    return true;
                }
            }
        }
    }
    false
}

/// Returns true if the prop name matches the known event handler pattern `on[A-Z]`.
fn is_known_event_handler(_tag: &str, prop: &str) -> bool {
    if prop.len() < 3 {
        return false;
    }
    if !prop.starts_with("on") {
        return false;
    }
    let third_char = prop.as_bytes()[2];
    third_char.is_ascii_uppercase()
}

/// Get the hook kind for an identifier, if its type represents a hook.
fn get_hook_kind(env: &Environment, identifier_id: IdentifierId) -> Option<HookKind> {
    env.get_hook_kind_for_id(identifier_id)
        .ok()
        .flatten()
        .cloned()
}
