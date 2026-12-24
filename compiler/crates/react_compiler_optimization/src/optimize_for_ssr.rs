// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.

//! Optimizes the code for running in an SSR environment.
//!
//! Functions that call setState or startTransition are treated as event handlers
//! and emptied, unless code that runs during render calls or otherwise uses them
//! (see `find_removable_functions`).
//!
//! Optimizations:
//! - Inline useState/useReducer whose setter or dispatch function is not read
//!   once the optimizations below are applied, and whose value is the same in
//!   every render pass
//! - Remove effects (useEffect, useLayoutEffect, useInsertionEffect)
//! - Replace event handlers (functions that call setState or startTransition and
//!   that nothing running during render uses) with empty functions
//! - Remove known event handler props and ref props from builtin JSX tags
//! - Inline useEffectEvent to its argument
//! - Inline useMemo/useCallback in a function that renders only once
//!
//! Ported from TypeScript `src/Optimization/OptimizeForSSR.ts`.

use rustc_hash::{FxHashMap, FxHashSet};

use indexmap::{IndexMap, IndexSet};
use react_compiler_hir::environment::Environment;
use react_compiler_hir::object_shape::HookKind;
use react_compiler_hir::visitors::{
    each_instruction_value_operand, each_pattern_operand, each_terminal_operand,
};
use react_compiler_hir::{
    ArrayElement, ArrayPatternElement, BasicBlock, BlockKind, EvaluationOrder, FunctionId,
    HirFunction, IdentifierId, Instruction, InstructionId, InstructionValue, JsxAttribute, JsxTag,
    ObjectPropertyKey, ObjectPropertyOrSpread, ParamPattern, Pattern, Place, PlaceOrSpread,
    PrimitiveValue, ReactFunctionType, ReturnVariant, Terminal, is_set_state_type,
    is_start_transition_type,
};
use react_compiler_lowering::hir_builder::create_temporary_place;

use crate::dead_code_elimination::{
    State, find_referenced_identifiers, is_id_or_name_used, is_id_used,
};

/// Optimizes a function for SSR by inlining state hooks, removing effects,
/// removing event handlers, and stripping known event handler / ref JSX props.
///
/// Corresponds to TS `optimizeForSSR(fn: HIRFunction): void`.
pub fn optimize_for_ssr(func: &mut HirFunction, env: &mut Environment) {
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
    // The function expression a place holds, for places that hold one
    let mut function_expressions: FxHashMap<IdentifierId, IdentifierId> = FxHashMap::default();
    // Array literals, to check the dependency lists of useMemo/useCallback
    let mut array_expressions: FxHashMap<IdentifierId, Vec<ArrayElement>> = FxHashMap::default();
    // useMemo/useCallback calls, which stay hooks unless the function renders only once, with
    // what they return on the first render
    let mut manual_memos: Vec<(InstructionId, InstructionValue)> = Vec::new();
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
                    }
                    match hook_kind {
                        Some(HookKind::UseReducer) => {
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
                                let callback_id =
                                    env.identifiers[callback.identifier.0 as usize].id;
                                let deps = args.get(1);
                                let deps_array = match deps {
                                    Some(PlaceOrSpread::Place(deps)) => array_expressions
                                        .get(&env.identifiers[deps.identifier.0 as usize].id),
                                    _ => None,
                                };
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
                                    let inlined = if matches!(hook_kind, Some(HookKind::UseMemo)) {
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
    // - Empty a FunctionExpression that calls setState/startTransition if nothing running during
    //   render uses it
    // - Remove known event handler props and ref props from builtin JSX tags
    // - Replace useEffectEvent(fn) with LoadLocal(fn)
    // - Replace useEffect/useLayoutEffect/useInsertionEffect with Primitive(undefined)
    let removable_functions = find_removable_functions(func, env);
    let mut emptied: Vec<FunctionId> = Vec::new();
    for (_block_id, block) in &func.body.blocks {
        for &instr_id in &block.instructions {
            if let InstructionValue::FunctionExpression { lowered_func, .. } =
                &func.instructions[instr_id.0 as usize].value
            {
                if removable_functions.contains(&lowered_func.func) {
                    emptied.push(lowered_func.func);
                }
            }
        }
    }
    for function_id in emptied {
        empty_function_body(env, function_id);
    }
    for (_block_id, block) in &mut func.body.blocks {
        for &instr_id in &block.instructions {
            let instr = &mut func.instructions[instr_id.0 as usize];
            match &instr.value {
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

/// Returns the functions to empty as event handlers: function expressions that call setState or
/// startTransition, and that nothing running during render can observe.
///
/// Calling a setter does not make a function an event handler. React supports a component
/// updating its own state while it renders, and code often does so through a helper
/// (`onRenderItem(item)`) or an array callback (`items.forEach(item => setMax(item))`).
///
/// The compiled function runs during render, and so does every function that code running during
/// render calls, tests, stores, or passes along. A few places are assumed to receive event
/// handlers, which React does not call while rendering on the server: `on*` props of components
/// and every prop of builtin elements, the arguments of React hooks that do not call them during
/// render (effects, useCallback, useRef, ...), and the value a component returns. A function that
/// only reaches those places is emptied rather than removed, so it can still be called, tested and
/// passed along like the original. Functions are followed through locals, context variables,
/// objects, arrays, and hooks that return what they are given.
///
/// Corresponds to TS `findRemovableFunctions(fn: HIRFunction): Set<HIRFunction>`.
fn find_removable_functions(func: &HirFunction, env: &Environment) -> FxHashSet<FunctionId> {
    let mut removable: FxHashSet<FunctionId> = FxHashSet::default();
    for (_block_id, block) in &func.body.blocks {
        for &instr_id in &block.instructions {
            if let InstructionValue::FunctionExpression { lowered_func, .. } =
                &func.instructions[instr_id.0 as usize].value
            {
                if has_known_non_render_call(&env.functions[lowered_func.func.0 as usize], env) {
                    removable.insert(lowered_func.func);
                }
            }
        }
    }
    if removable.is_empty() {
        return removable;
    }
    let mut flow = ValueFlow::default();
    flow.collect(func, env);
    let mut nested: Vec<FunctionId> = Vec::new();
    collect_functions(func, env, &mut nested);
    for &id in &nested {
        flow.collect(&env.functions[id.0 as usize], env);
    }
    flow.propagate();

    // `None` is the compiled function itself
    let mut runs_during_render: FxHashSet<FunctionId> = FxHashSet::default();
    let mut queue: Vec<Option<FunctionId>> = vec![None];
    while let Some(current) = queue.pop() {
        let uses = match current {
            None => each_render_use(func, env, true, &flow),
            Some(id) => each_render_use(&env.functions[id.0 as usize], env, false, &flow),
        };
        for place in &uses {
            for used in flow.reach(env.identifiers[place.identifier.0 as usize].id) {
                if runs_during_render.insert(used) {
                    queue.push(Some(used));
                }
            }
        }
    }
    removable.retain(|id| !runs_during_render.contains(id));
    removable
}

/// Collects the functions nested in `func`, at any depth.
fn collect_functions(func: &HirFunction, env: &Environment, functions: &mut Vec<FunctionId>) {
    for (_block_id, block) in &func.body.blocks {
        for &instr_id in &block.instructions {
            match &func.instructions[instr_id.0 as usize].value {
                InstructionValue::FunctionExpression { lowered_func, .. }
                | InstructionValue::ObjectMethod { lowered_func, .. } => {
                    functions.push(lowered_func.func);
                    collect_functions(&env.functions[lowered_func.func.0 as usize], env, functions);
                }
                _ => {}
            }
        }
    }
}

/// The functions each value may hold, following moves through locals, context variables, phis,
/// objects, arrays, iterators, and hooks that return what they are given. Objects and arrays hold
/// every function stored in them. `direct` has the values that may be a function themselves,
/// rather than an object or array holding one: function expressions, values loaded out of an
/// object, array or iterator that holds a function, and the values those move into.
///
/// Rather than computing the set of functions every value holds, which is quadratic when many
/// functions share an object, `reach` walks the moves backward from the values that render uses,
/// visiting each value at most once.
///
/// Corresponds to TS `ValueFlow`.
#[derive(Default)]
struct ValueFlow {
    direct: FxHashSet<IdentifierId>,
    // The function each function expression or object method defines
    defined: FxHashMap<IdentifierId, FunctionId>,
    // The values each value moves into, and the values that move into each value
    moves: FxHashMap<IdentifierId, Vec<IdentifierId>>,
    sources: FxHashMap<IdentifierId, Vec<IdentifierId>>,
    direct_moves: FxHashMap<IdentifierId, Vec<IdentifierId>>,
    // Values loaded out of another value, which may be a function if that value holds one
    loads: Vec<(IdentifierId, IdentifierId)>,
    reached: FxHashSet<IdentifierId>,
}

impl ValueFlow {
    fn collect(&mut self, func: &HirFunction, env: &Environment) {
        let id = |place: &Place| env.identifiers[place.identifier.0 as usize].id;
        for (_block_id, block) in &func.body.blocks {
            for phi in &block.phis {
                for operand in phi.operands.values() {
                    self.move_value(id(operand), id(&phi.place), true);
                }
            }
            for &instr_id in &block.instructions {
                let instr = &func.instructions[instr_id.0 as usize];
                let into = id(&instr.lvalue);
                match &instr.value {
                    InstructionValue::FunctionExpression { lowered_func, .. }
                    | InstructionValue::ObjectMethod { lowered_func, .. } => {
                        self.defined.insert(into, lowered_func.func);
                        self.direct.insert(into);
                    }
                    InstructionValue::LoadLocal { place, .. }
                    | InstructionValue::LoadContext { place, .. } => {
                        self.move_value(id(place), into, true);
                    }
                    InstructionValue::StoreLocal { lvalue, value, .. }
                    | InstructionValue::StoreContext { lvalue, value, .. } => {
                        self.move_value(id(value), id(&lvalue.place), true);
                        self.move_value(id(value), into, true);
                    }
                    InstructionValue::TypeCastExpression { value, .. } => {
                        self.move_value(id(value), into, true);
                    }
                    InstructionValue::Destructure { lvalue, value, .. } => {
                        for place in each_pattern_operand(&lvalue.pattern) {
                            self.load(id(value), id(&place));
                        }
                        self.move_value(id(value), into, true);
                    }
                    InstructionValue::PropertyLoad { object, .. }
                    | InstructionValue::ComputedLoad { object, .. } => {
                        self.load(id(object), into);
                    }
                    InstructionValue::PropertyStore { value, .. }
                    | InstructionValue::ComputedStore { value, .. } => {
                        self.move_value(id(value), into, true);
                    }
                    InstructionValue::ObjectExpression { properties, .. } => {
                        for property in properties {
                            let place = match property {
                                ObjectPropertyOrSpread::Property(property) => &property.place,
                                ObjectPropertyOrSpread::Spread(spread) => &spread.place,
                            };
                            self.move_value(id(place), into, false);
                        }
                    }
                    InstructionValue::ArrayExpression { elements, .. } => {
                        for element in elements {
                            match element {
                                ArrayElement::Place(place) => {
                                    self.move_value(id(place), into, false)
                                }
                                ArrayElement::Spread(spread) => {
                                    self.move_value(id(&spread.place), into, false)
                                }
                                ArrayElement::Hole => {}
                            }
                        }
                    }
                    InstructionValue::GetIterator { collection, .. } => {
                        self.move_value(id(collection), into, false);
                    }
                    InstructionValue::IteratorNext {
                        iterator,
                        collection,
                        ..
                    } => {
                        self.load(id(iterator), into);
                        self.load(id(collection), into);
                    }
                    InstructionValue::CallExpression { callee, args, .. }
                    | InstructionValue::MethodCall {
                        property: callee,
                        args,
                        ..
                    } => {
                        if let Some(hook) = hook_argument_uses(env, callee, args) {
                            for arg in &hook.returned {
                                self.move_value(id(arg), into, hook.returns_argument);
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    fn propagate(&mut self) {
        let mut holds_function: FxHashSet<IdentifierId> = self.defined.keys().copied().collect();
        let mut queue: Vec<IdentifierId> = holds_function.iter().copied().collect();
        while let Some(id) = queue.pop() {
            if let Some(targets) = self.moves.get(&id) {
                for &into in targets {
                    if holds_function.insert(into) {
                        queue.push(into);
                    }
                }
            }
        }
        for &(from, into) in &self.loads {
            if holds_function.contains(&from) {
                self.direct.insert(into);
            }
        }
        let mut direct_queue: Vec<IdentifierId> = self.direct.iter().copied().collect();
        while let Some(id) = direct_queue.pop() {
            if let Some(targets) = self.direct_moves.get(&id) {
                for &into in targets {
                    if self.direct.insert(into) {
                        direct_queue.push(into);
                    }
                }
            }
        }
    }

    /// Returns the functions that the value `id` may hold, except those an earlier call already
    /// returned.
    fn reach(&mut self, id: IdentifierId) -> Vec<FunctionId> {
        let Self {
            defined,
            sources,
            reached,
            ..
        } = self;
        let mut functions = Vec::new();
        if !reached.insert(id) {
            return functions;
        }
        let mut stack = vec![id];
        while let Some(id) = stack.pop() {
            if let Some(&function) = defined.get(&id) {
                functions.push(function);
            }
            for &source in sources.get(&id).into_iter().flatten() {
                if reached.insert(source) {
                    stack.push(source);
                }
            }
        }
        functions
    }

    fn load(&mut self, from: IdentifierId, into: IdentifierId) {
        self.move_value(from, into, false);
        self.loads.push((from, into));
    }

    fn move_value(&mut self, from: IdentifierId, into: IdentifierId, direct: bool) {
        if from == into {
            return;
        }
        self.moves.entry(from).or_default().push(into);
        self.sources.entry(into).or_default().push(from);
        if direct {
            self.direct_moves.entry(from).or_default().push(into);
        }
    }
}

/// How a hook uses its arguments: those it may call during render, and those its result may hold
/// (`returns_argument` if it returns the argument itself). A custom hook may do both with every
/// argument.
struct HookArgumentUses {
    called: Vec<Place>,
    returned: Vec<Place>,
    returns_argument: bool,
}

/// Returns how a hook uses its arguments, or `None` if the callee is not a hook.
///
/// Corresponds to TS `hookArgumentUses`.
fn hook_argument_uses(
    env: &Environment,
    callee: &Place,
    args: &[PlaceOrSpread],
) -> Option<HookArgumentUses> {
    let hook_kind = get_hook_kind(env, callee.identifier)?;
    let places: Vec<Place> = args
        .iter()
        .map(|arg| match arg {
            PlaceOrSpread::Place(place) => place.clone(),
            PlaceOrSpread::Spread(spread) => spread.place.clone(),
        })
        .collect();
    let range = |start: usize, end: usize| -> Vec<Place> {
        places[start.min(places.len())..end.min(places.len())].to_vec()
    };
    let uses = match hook_kind {
        // A lazy initial value
        HookKind::UseState => HookArgumentUses {
            called: places.clone(),
            returned: Vec::new(),
            returns_argument: false,
        },
        // React calls `init(initialArg)` on mount, so `init` may call functions in `initialArg`.
        // React calls the reducer only when `dispatch` is called.
        HookKind::UseReducer => HookArgumentUses {
            called: if places.len() > 2 {
                range(1, places.len())
            } else {
                Vec::new()
            },
            returned: range(0, 2),
            returns_argument: false,
        },
        HookKind::UseMemo => HookArgumentUses {
            called: range(0, 1),
            returned: Vec::new(),
            returns_argument: false,
        },
        HookKind::UseCallback | HookKind::UseEffectEvent => HookArgumentUses {
            called: Vec::new(),
            returned: range(0, 1),
            returns_argument: true,
        },
        HookKind::UseRef | HookKind::UseOptimistic => HookArgumentUses {
            called: Vec::new(),
            returned: range(0, 1),
            returns_argument: false,
        },
        // On the server, calling the returned dispatch function calls the action
        HookKind::UseActionState => HookArgumentUses {
            called: Vec::new(),
            returned: range(0, 2),
            returns_argument: false,
        },
        HookKind::UseEffect
        | HookKind::UseLayoutEffect
        | HookKind::UseInsertionEffect
        | HookKind::UseImperativeHandle
        | HookKind::UseContext
        | HookKind::UseTransition => HookArgumentUses {
            called: Vec::new(),
            returned: Vec::new(),
            returns_argument: false,
        },
        HookKind::Custom => HookArgumentUses {
            called: places.clone(),
            returned: places.clone(),
            returns_argument: false,
        },
    };
    Some(uses)
}

/// Returns the places whose value render may call or otherwise observe when `func` runs during
/// render. Moves between values are left to `ValueFlow`, and a nested function's body is visited
/// only if that function itself runs during render.
///
/// Corresponds to TS `eachRenderUse`.
fn each_render_use(
    func: &HirFunction,
    env: &Environment,
    is_outermost: bool,
    flow: &ValueFlow,
) -> Vec<Place> {
    let is_direct = |place: &Place| {
        flow.direct
            .contains(&env.identifiers[place.identifier.0 as usize].id)
    };
    let mut uses = Vec::new();
    for (_block_id, block) in &func.body.blocks {
        for &instr_id in &block.instructions {
            let instr = &func.instructions[instr_id.0 as usize];
            let value = &instr.value;
            match value {
                InstructionValue::FunctionExpression { .. }
                | InstructionValue::ObjectMethod { .. }
                | InstructionValue::LoadLocal { .. }
                | InstructionValue::LoadContext { .. }
                | InstructionValue::StoreLocal { .. }
                | InstructionValue::StoreContext { .. }
                | InstructionValue::TypeCastExpression { .. }
                | InstructionValue::IteratorNext { .. } => {}
                // Markers for manual memoization, which does not run
                InstructionValue::StartMemoize { .. } | InstructionValue::FinishMemoize { .. } => {}
                InstructionValue::PropertyLoad { object, .. } => {
                    // Reading a property of a function, such as `fn.length`, needs the function
                    // itself
                    if is_direct(object) {
                        uses.push(object.clone());
                    }
                }
                InstructionValue::Destructure { lvalue, value, .. } => {
                    // An array pattern iterates its value, which runs the value's own iterator
                    if is_direct(value)
                        || (matches!(lvalue.pattern, Pattern::Array(_))
                            && !has_built_in_iterator(env, value))
                    {
                        uses.push(value.clone());
                    }
                }
                InstructionValue::ArrayExpression { elements, .. } => {
                    for element in elements {
                        if let ArrayElement::Spread(spread) = element {
                            if !has_built_in_iterator(env, &spread.place) {
                                uses.push(spread.place.clone());
                            }
                        }
                    }
                }
                InstructionValue::GetIterator { collection, .. } => {
                    if !has_built_in_iterator(env, collection) {
                        uses.push(collection.clone());
                    }
                }
                InstructionValue::ComputedLoad {
                    object, property, ..
                } => {
                    if is_direct(object) {
                        uses.push(object.clone());
                    }
                    uses.push(property.clone());
                }
                InstructionValue::ObjectExpression { properties, .. } => {
                    for property in properties {
                        let ObjectPropertyOrSpread::Property(property) = property else {
                            continue;
                        };
                        match &property.key {
                            ObjectPropertyKey::Computed { name } => uses.push(name.clone()),
                            // `{__proto__: proto}` sets the object's prototype, whose getters may
                            // call any function the object holds when render reads a property
                            ObjectPropertyKey::Identifier { name }
                            | ObjectPropertyKey::String { name }
                                if name == "__proto__" =>
                            {
                                uses.push(instr.lvalue.clone());
                            }
                            _ => {}
                        }
                    }
                }
                InstructionValue::JsxExpression {
                    tag,
                    props,
                    children,
                    ..
                } => {
                    if let JsxTag::Place(tag) = tag {
                        uses.push(tag.clone());
                        // A component may call any prop during render, except event handlers
                        // and refs
                        for prop in props {
                            match prop {
                                JsxAttribute::SpreadAttribute { argument } => {
                                    uses.push(argument.clone());
                                }
                                JsxAttribute::Attribute { name, place } => {
                                    if !is_known_event_handler("", name) && name != "ref" {
                                        uses.push(place.clone());
                                    }
                                }
                            }
                        }
                    }
                    if let Some(children) = children {
                        // Children may be render props
                        uses.extend(children.iter().cloned());
                    }
                }
                InstructionValue::CallExpression { callee, args, .. } => {
                    push_call_uses(&mut uses, env, callee, args);
                }
                InstructionValue::MethodCall {
                    receiver,
                    property,
                    args,
                    ..
                } => {
                    uses.push(property.clone());
                    uses.push(receiver.clone());
                    push_call_argument_uses(&mut uses, env, property, args);
                }
                _ => uses.extend(each_instruction_value_operand(value, env)),
            }
        }
        // A component's return value is rendered, and the JSX case above covers its props
        if !(is_outermost
            && func.fn_type == ReactFunctionType::Component
            && matches!(block.terminal, Terminal::Return { .. }))
        {
            uses.extend(each_terminal_operand(&block.terminal));
        }
    }
    uses
}

fn push_call_uses(
    uses: &mut Vec<Place>,
    env: &Environment,
    callee: &Place,
    args: &[PlaceOrSpread],
) {
    uses.push(callee.clone());
    push_call_argument_uses(uses, env, callee, args);
}

/// Adds the arguments of a call made during render that the callee may call: every argument of a
/// call that is not a hook, and for a hook, those `hook_argument_uses` names.
fn push_call_argument_uses(
    uses: &mut Vec<Place>,
    env: &Environment,
    callee: &Place,
    args: &[PlaceOrSpread],
) {
    match hook_argument_uses(env, callee, args) {
        Some(hook) => uses.extend(hook.called),
        None => uses.extend(args.iter().map(|arg| match arg {
            PlaceOrSpread::Place(place) => place.clone(),
            PlaceOrSpread::Spread(spread) => spread.place.clone(),
        })),
    }
}

/// Whether iterating a value runs only React's or the language's own code. A Primitive type isn't
/// enough: types are inferred optimistically, so a value used in arithmetic may still be an object
/// with its own iterator.
fn has_built_in_iterator(env: &Environment, place: &Place) -> bool {
    let ty = &env.types[env.identifiers[place.identifier.0 as usize].type_.0 as usize];
    react_compiler_hir::is_array_type(ty)
        || react_compiler_hir::is_map_type(ty)
        || react_compiler_hir::is_set_type(ty)
}

/// Replaces a function's body with an empty one and keeps its parameters, so that the function
/// can still be called, tested and passed along: `() => {}`. A rest parameter is dropped: it
/// doesn't count toward the function's `length`, and its unnamed temporary would need a name.
///
/// Corresponds to TS `emptyFunctionBody`.
fn empty_function_body(env: &mut Environment, function_id: FunctionId) {
    let place = create_temporary_place(env, None);
    let func = &mut env.functions[function_id.0 as usize];
    func.params
        .retain(|param| !matches!(param, ParamPattern::Spread(_)));
    let entry = func.body.entry;
    func.instructions = vec![Instruction {
        id: EvaluationOrder(0),
        lvalue: place.clone(),
        value: InstructionValue::Primitive {
            value: PrimitiveValue::Undefined,
            loc: None,
        },
        loc: None,
        effects: None,
    }];
    let mut blocks = IndexMap::default();
    blocks.insert(
        entry,
        BasicBlock {
            kind: BlockKind::Block,
            id: entry,
            instructions: vec![InstructionId(0)],
            terminal: Terminal::Return {
                value: place,
                return_variant: ReturnVariant::Void,
                id: EvaluationOrder(1),
                loc: None,
                effects: None,
            },
            preds: IndexSet::default(),
            phis: Vec::new(),
        },
    );
    func.body.blocks = blocks;
    func.context = Vec::new();
    func.aliasing_effects = Some(Vec::new());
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
