
## Input

```javascript
function Component({undefined, cond}) {
  if (cond) {
    return;
  }
  return undefined;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{undefined: 'shadowed', cond: false}],
  sequentialRenders: [
    {undefined: 'shadowed', cond: false},
    {undefined: 'shadowed', cond: true},
  ],
};

```

## Code

```javascript
function Component(t0) {
  const { undefined, cond } = t0;
  if (cond) {
    return;
  }

  return undefined;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ undefined: "shadowed", cond: false }],
  sequentialRenders: [
    { undefined: "shadowed", cond: false },
    { undefined: "shadowed", cond: true },
  ],
};

```
      
### Eval output
(kind: ok) "shadowed"
