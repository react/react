
## Input

```javascript
// @expectNothingCompiled
// Both `Symbol` and `globalThis` are shadowed in this module. When `Symbol` is
// shadowed, codegen emits `globalThis.Symbol.for(...)` to reach the global
// Symbol, but that would resolve to the local `globalThis` here and crash at
// runtime, so the compiler must skip optimizing this file.
const globalThis = {Symbol: {}};
const Symbol = 'not the global Symbol';

export function Row() {
  const style = {flex: 1};
  return <div style={style} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Row,
  params: [{}],
};

```

## Code

```javascript
// @expectNothingCompiled
// Both `Symbol` and `globalThis` are shadowed in this module. When `Symbol` is
// shadowed, codegen emits `globalThis.Symbol.for(...)` to reach the global
// Symbol, but that would resolve to the local `globalThis` here and crash at
// runtime, so the compiler must skip optimizing this file.
const globalThis = { Symbol: {} };
const Symbol = "not the global Symbol";

export function Row() {
  const style = { flex: 1 };
  return <div style={style} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Row,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div style="flex: 1;"></div>