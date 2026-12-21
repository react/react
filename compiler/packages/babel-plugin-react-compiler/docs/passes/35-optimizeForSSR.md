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
- Function expressions that call setState or startTransition (event handlers) are emptied to `() => {}`, unless code that runs during render calls, tests, stores, or passes them along (see Phase 2)
- `useEffectEvent(fn)` becomes `fn`
- Event handler props (`on[A-Z]...`) and `ref` props are removed from builtin elements; custom elements (tags containing `-`) keep them
- `const [state, setState] = useState(value)` becomes `const state = value`, `useReducer(reducer, arg)` becomes `arg`, and `useReducer(reducer, arg, init)` becomes `init(arg)`, but only if the setter (or dispatch function) is no longer read once the code above is removed. `init(arg)` is used only if `init` is a function expression in the function: React calls `init` only if it is defined, and without a receiver. Any other `init` keeps the hook: a module-level or imported binding or a prop may be undefined (an inferred Function type doesn't rule that out), and a property needs its receiver. While the function can render more than once (any setter in it is still read, it calls a custom hook, or it is not a component), state that is read is also only inlined if it starts at a primitive literal, and `useReducer(reducer, arg, init)` is not inlined. Otherwise the hook is left in place.
- `useMemo(fn, deps)` becomes `fn()` and `useCallback(fn, deps)` becomes `fn` in a function that renders only once. Otherwise they stay hooks. A `useMemo` or `useCallback` whose callback is a property (`useMemo(obj.compute, deps)`), or a temporary holding one, also stays a hook: React calls the callback without a receiver, but codegen substitutes temporaries, so the inlined call would be `obj.compute()`. So does one whose dependency list isn't an array literal or has a spread element (`[...items]`), whose iteration may run user code. SSR mode doesn't outline functions (`outlineFunctions`): a kept hook compares its dependencies by identity, and an outlined function's identity would never change.

## Algorithm

### Phase 1: Find State That May Be Inlined
A candidate is a `useState(value)` call where `value` is a primitive, plain object, or array, or a `useReducer(reducer, arg)` / `useReducer(reducer, arg, init)` call. Its result must be used only by an array destructuring whose first item is an identifier: any other use of the result rules it out, including a use of the destructuring's own value, which is the whole tuple (`const pair = ([state, setState] = useState(0))`).

The pass also collects `useMemo` and `useCallback` calls. SSR mode keeps them until this pass (`enableDropManualMemoization` is off), because whether they can be inlined depends on phase 3.

### Phase 2: Remove Client-Only Code
Replace effects with `undefined`, empty event handlers, replace `useEffectEvent(fn)` with `fn`, and remove event handler and `ref` props from builtin elements.

An event handler is a function expression that calls setState or startTransition and that nothing running during render uses (`findRemovableFunctions`). The compiled function runs during render, and so does every function that code running during render calls, tests, stores, or passes along: a callback given to `items.map` or `items.forEach`, a `useMemo` callback, a lazy `useState` initializer, an argument of a custom hook, `useActionState`'s action (on the server, calling the returned dispatch function calls it), or a prop of a component other than `on*` and `ref` (a component may call a render prop such as `renderItem` or `children`). Functions are followed through locals, context variables, objects, arrays, and hooks that return what they are given (`useCallback`, `useRef`, ...). A value loaded out of an object, array or iterator that holds a function may be that function, so reading a property of it (`handlers.onClick.name`) uses it. React calls `init(initialArg)` on mount, so a `useReducer` with an `init` also uses the functions in `initialArg`. An object literal with `__proto__` counts as used: its prototype's getters may call any function it holds. Iterating a value runs the value's own iterator unless it is an array, Map or Set; an inferred primitive type isn't trusted there, since types are inferred optimistically. The analysis walks moves backward from the values that render uses, visiting each value once, so it stays linear when many functions share an object.

A few places are assumed to receive event handlers, which React does not call while rendering on the server: `on*` props of components and every prop of builtin elements, the arguments of React hooks that do not call them during render (effects, `useCallback`, `useRef`, `useImperativeHandle`, ...), and the value a component returns. A hook's return value is not one of them: its caller may call a returned function during render.

An event handler is emptied rather than replaced with `undefined`: it keeps its parameters (except a rest parameter) and loses its body, so code that receives it still sees a function (`disabled={!onClick}` renders as it does on the client), and calling it does nothing. Its captured variables are no longer read, so its setter can still be inlined away.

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

### `useMemo` Callback That Is a Method
```javascript
const value = useMemo(obj.compute, []); // kept: React calls `compute` without a receiver
const result = useCallback(obj.method, [obj])(); // kept: inlining would call `obj.method()`
const total = useMemo(() => a + b, [...items]); // kept: dropping the list would skip iterating `items`
```

### Event Handler Listed as a Dependency
```javascript
const onClick = () => setUnused(count);
const derived = useMemo(() => count, [onClick]);
// becomes:
const onClick = () => {}; // still a new function on every render
const derived = useMemo(() => count, [onClick]);
```
During a render-phase update, `onClick` is a new function, as in the original, so `useMemo` recomputes `derived`. SSR mode doesn't outline functions, so an emptied function isn't moved to a module-level function whose identity never changes.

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
A function counts as an event handler only if its own body calls setState or startTransition, and nothing that runs during render uses it. A function whose only setState call is inside a nested function is kept as is.

### Functions That Update State During Render
React supports a component updating its own state during render, including through a helper or a callback:
```javascript
const [groups, setGroups] = useState(new Map());
const next = new Map(groups);
function onRenderGroup(id, title) {
  if (!next.has(id)) {
    next.set(id, title);
    setGroups(next);
  }
}
sections.forEach(section => onRenderGroup(section.id, section.title)); // both functions are kept
```
Both functions are kept, so `setGroups` is still read and the `useState` is kept too.

### Event Handler Passed to a Component
```javascript
const [saved, setSaved] = useState(false);
return <Button onClick={() => setSaved(true)}>Save</Button>;
// becomes:
const saved = false;
return <Button onClick={_temp}>Save</Button>; // function _temp() {}
```
A component that tests its `onClick` prop renders as it does on the client. If a component calls such a function during render, the call does nothing. For a state update that matches React: calling another component's setter during server rendering is ignored. Other side effects of the original function are skipped.

### Event Handler Read Back From an Element
Props aren't followed into JSX elements, since a component receives its `on*` props as event handlers. So a component that reads a prop back out of an element it created and calls it during render gets the emptied function:
```javascript
const element = <Child onCheck={check} />;
const result = element.props.onCheck(); // calls the emptied `check`
```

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
- `onChange` calls `setState` and only reaches the `onChange` prop of `<input>`, so it is emptied; the `onChange` and `ref` props are removed from `<input>`, and dead code elimination removes `onChange`
- `setState` is then unread, so `useState(0)` is inlined to `const state = 0`
- The effect is removed, which leaves `ref` and the `useRef` call unused, so dead code elimination removes them
