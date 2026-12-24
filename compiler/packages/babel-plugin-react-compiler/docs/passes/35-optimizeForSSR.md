# optimizeForSSR

## File
`src/Optimization/OptimizeForSSR.ts`

## Purpose
This pass runs only when `outputMode` is `'ssr'`. During Server-Side Rendering (SSR), React renders each component to HTML once, without a DOM. This means:

1. **Effects don't run** - `useEffect`, `useLayoutEffect`, and `useInsertionEffect` never fire
2. **Event handlers never fire** - There's no DOM to attach them to
3. **Refs aren't attached** - There's no DOM node to point at
4. **State starts at its initial value** - It can still change during that render: a component that calls its own setter during render is re-rendered with the new state, on the server too

The pass removes code that only matters on the client, and inlines initial state where nothing else needs the state's setter. Memoization is also disabled in SSR mode, but that is not part of this pass.

## Input Invariants
- Runs after `inferMutationAliasingEffects`; `deadCodeElimination` runs right after this pass in the pipeline
- Hook kinds and setState/startTransition types have been inferred

## Output Guarantees
- `useEffect`, `useLayoutEffect`, and `useInsertionEffect` calls become `undefined`
- Function expressions that call setState or startTransition (event handlers) become `undefined`, except functions React calls during render (a `useMemo` callback, a lazy initial state, a reducer initializer, or a custom hook's argument), functions listed as `useMemo`/`useCallback` dependencies, and function declarations. If a `useMemo` callback isn't a function expression the pass can identify (`useMemo(cond ? a : b, deps)`, or a reassigned variable that a closure captures), no function is replaced.
- `useEffectEvent(fn)` becomes `fn`
- Event handler props (`on[A-Z]...`) and `ref` props are removed from builtin elements; custom elements (tags containing `-`) keep them
- `const [state, setState] = useState(value)` becomes `const state = value`, `useReducer(reducer, arg)` becomes `arg`, and `useReducer(reducer, arg, init)` becomes `init(arg)`, but only if the setter (or dispatch function) is no longer read once the code above is removed. `init(arg)` is used only if `init` is a function expression in the function: React calls `init` only if it is defined, and without a receiver. Any other `init` keeps the hook: a module-level or imported binding or a prop may be undefined (an inferred Function type doesn't rule that out), and a property needs its receiver. While the function can render more than once (any setter in it is still read, it calls a custom hook, or it is not a component), state that is read is also only inlined if it starts at a primitive literal, and `useReducer(reducer, arg, init)` is not inlined. Otherwise the hook is left in place.
- `useMemo(fn, deps)` becomes `fn()` and `useCallback(fn, deps)` becomes `fn` in a function that renders only once. Otherwise they stay hooks. A `useMemo` or `useCallback` whose callback is a property (`useMemo(obj.compute, deps)`), or a temporary holding one, also stays a hook: React calls the callback without a receiver, but codegen substitutes temporaries, so the inlined call would be `obj.compute()`. So does one whose dependency list isn't an array literal or has a spread element (`[...items]`), whose iteration may run user code. SSR mode doesn't outline functions (`outlineFunctions`): a kept hook compares its dependencies by identity, and an outlined function's identity would never change.

## Algorithm

### Phase 1: Find State That May Be Inlined
A candidate is a `useState(value)` call where `value` is a primitive, plain object, or array, or a `useReducer(reducer, arg)` / `useReducer(reducer, arg, init)` call. Its result must be used only by an array destructuring whose first item is an identifier: any other use of the result rules it out, including a use of the destructuring's own value, which is the whole tuple (`const pair = ([state, setState] = useState(0))`).

The pass also collects `useMemo` and `useCallback` calls. SSR mode keeps them until this pass (`enableDropManualMemoization` is off), because whether they can be inlined depends on phase 3.

### Phase 2: Remove Client-Only Code
Replace effects and event handlers with `undefined`, replace `useEffectEvent(fn)` with `fn`, and remove event handler and `ref` props from builtin elements. Functions React calls during render are not event handlers even if they call a setter: a `useMemo` callback, a lazy initial state, a reducer initializer, and a custom hook's argument (a custom hook may call it). Functions listed as dependencies of `useMemo`/`useCallback` are kept too: when a render-phase update renders the component again, React compares the dependencies by identity, and the original function is new on every render. Function declarations are kept, since codegen emits them as declarations. The pass follows these functions through local variables to their function expression. If a `useMemo` callback can't be followed that way (it is chosen at runtime, comes from outside the function, or is a reassigned variable that a closure captures, which may hold any of several functions), it may be any of the function's function expressions, so none of them is replaced.

### Phase 3: Inline State Whose Setter Is Unread
Replace `useMemo(fn, deps)` with `fn()` and `useCallback(fn, deps)` with `fn`, what they return on the first render, so that their dependency lists don't count as reads. Then find which identifiers are still read once the code removed in phase 2 is gone, the way `deadCodeElimination` would see them (`findReferencedIdentifiers`), without removing anything yet.

The function can render more than once if any state hook's setter is still read, it calls a custom hook (which may update its own state during render, or return a setter that the function calls), or it is not a component (a hook runs again whenever its caller updates its own state during render). In that case the `useMemo` and `useCallback` calls are put back, and liveness is computed again: React keeps memoized values when it renders a component again, so recomputing them would pair new values with state kept from the first pass.

Then a candidate is inlined if:

1. **Its setter is unread.** No destructured item after the state is still read. A setter that is still read (called during render, passed to a child, provided through context, or returned from a custom hook) would be left pointing at a variable that is no longer declared.
2. **Its value is the same in every render pass.** React renders the component again with the state it already has, but inlined state recomputes its initial value. So if the function can render more than once (see above), a candidate whose state is read is only inlined if its initial value is a primitive literal. A `useReducer(reducer, arg, init)` keeps its hook in that case even if its state is unread, because React calls `init` only on the first pass, while `init(arg)` would run again on every pass.

The destructuring of an inlined candidate becomes `StoreLocal state` and the hook call becomes its initial value. Hook calls stay in place until this point, so `useReducer(reducer, arg, init)` with unread state still becomes `init(arg)`, which `deadCodeElimination` keeps: the initializer runs, as it does in the original component.

`deadCodeElimination` removes unused `useRef` calls in SSR mode, unused `useState` calls whose initial value is known not to be a function, and unused `useReducer` calls without an initializer. It keeps a `useState` call whose initial value may be a function and a `useReducer` call that has an initializer, so the initializer still runs when its state ends up unused.

## Edge Cases

### Setter Called During Render
```javascript
const [ready, setReady] = useState(false);
if (!ready) {
  setReady(true); // React re-renders with the new state: useState is kept
}
```

### Setter Passed Along
```javascript
const [open, setOpen] = useState(false);
return <Dialog open={open} onOpenChange={setOpen} />; // useState is kept
```
The same applies to a setter in a context value or returned from a custom hook, and to `useReducer`'s dispatch function.

### Other State During a Render-Phase Update
```javascript
const [ready, setReady] = useState(false);
const [snapshot] = useState({ready}); // kept: the re-render must not recompute it
const [label] = useState('ready'); // inlined: a primitive literal is the same in every pass
if (!ready) {
  setReady(true);
}
```

### Reducer Initializer With Unread State
```javascript
const parseConfig = text => JSON.parse(text);
const [config] = useReducer(reducer, json, parseConfig);
useEffect(() => apply(config));
// becomes:
const parseConfig = text => JSON.parse(text);
parseConfig(json); // still runs (and throws for malformed JSON)
```

### Reducer Initializer That May Be Undefined or a Method
```javascript
const [a] = useReducer(reducer, 0, props.init); // kept: React skips an undefined `init`
const [b] = useReducer(reducer, 0, helpers.init); // kept: React calls `init` without a receiver
const [c] = useReducer(reducer, 0, init); // kept: a module-level or imported `init` may be undefined
const [d] = useReducer(reducer, 0, arr.slice as any); // kept: React calls `slice` without a receiver
```

### `useMemo` Callback Chosen at Runtime or a Method
```javascript
const callback = cond ? updateDuringRender : fallback;
const a = useMemo(callback, [callback]); // no function in the component is replaced
let captured = updateDuringRender;
const read = () => captured;
if (cond) captured = fallback;
const c = useMemo(captured, [captured]); // no function in the component is replaced
const b = useMemo(obj.compute, []); // kept: React calls `compute` without a receiver
const d = useCallback(obj.method, [obj])(); // kept: inlining would call `obj.method()`
const e = useMemo(() => a + b, [...items]); // kept: dropping the list would skip iterating `items`
```

### Function That React Calls During Render
```javascript
const [ready, setReady] = useState(false);
const [value] = useState(() => {
  if (!ready) setReady(true); // kept: React calls the initializer during render
  return 42;
});
```
The same holds for a reducer initializer, a `useMemo` callback, and a custom hook's argument, so `setReady` is still read and `ready` keeps its hook.

### Event Handler Listed as a Dependency
```javascript
const onClick = () => setUnused(count);
const derived = useMemo(() => count, [onClick]); // `onClick` is kept
```
During a render-phase update, the original `onClick` is a new function, so `useMemo` recomputes `derived`. Replacing `onClick` with `undefined` would keep the stale value.

### Lazy Initial State With Unread State
```javascript
const [config] = useState(() => parseConfig(json));
useEffect(() => apply(config));
// becomes:
useState(() => parseConfig(json)); // React still calls the initializer on mount
```

### Hook Rendered Again by Its Caller
```javascript
function useSnapshot(ready) {
  const [snapshot] = useState({ready}); // kept: the caller may update its state during render
  return snapshot;
}
```

### Memoization During a Render-Phase Update
```javascript
const [ready, setReady] = useState(() => false);
const token = useMemo(() => ({}), []); // kept: React returns the first pass's value again
const [initial] = useState(token);
if (!ready) {
  setReady(true);
}
```
In a component that renders only once, `useMemo(() => compute(a), [a])` becomes `(() => compute(a))()` and `useCallback(fn, deps)` becomes `fn`.

### Destructuring Assignment That Exposes the Tuple
```javascript
let ready, setReady;
const pair = ([ready, setReady] = useState(false)); // kept: `pair[1]` is the setter
```

### Setter Only Read by Removed Code
```javascript
const [node, setNode] = useState(null);
return <div ref={setNode} data-measured={node !== null} />;
// becomes:
const node = null;
return <div data-measured={node !== null} />;
```

### Event Handler Detection
A function counts as an event handler only if its own body calls setState or startTransition. A function whose only setState call is inside a nested function is kept as is.

### Event Handlers Called During Render
The pass assumes event handlers are not called during render. A component that calls one during render (for example a local `reset()` helper that calls setState) gets `undefined` in its place and throws.

## TODOs
None in the source file.

## Example

### Fixture: `ssr/optimize-ssr.js`

**Input:**
```javascript
// @outputMode:"ssr"
function Component() {
  const [state, setState] = useState(0);
  const ref = useRef(null);
  const onChange = e => {
    setState(e.target.value);
  };
  useEffect(() => {
    log(ref.current.value);
  });
  return <input value={state} onChange={onChange} ref={ref} />;
}
```

**Output:**
```javascript
// @outputMode:"ssr"
function Component() {
  const state = 0;

  return <input value={state} />;
}
```

Key observations:
- `onChange` calls `setState`, so it is replaced with `undefined`; the `onChange` and `ref` props are removed from `<input>`
- `setState` is then unread, so `useState(0)` is inlined to `const state = 0`
- The effect is removed, which leaves `ref` and the `useRef` call unused, so dead code elimination removes them
