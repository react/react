
## Input

```javascript
function Component({value}) {
  try {
    return value?.['reason'];
  } catch {
    return null;
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{value: {reason: 'ok'}}],
  sequentialRenders: [
    {value: {reason: 'ok'}},
    {value: {reason: 'ok'}},
    {value: {reason: 'changed'}},
    {value: {}},
    {value: null},
  ],
};

```

## Code

```javascript
function Component(t0) {
  const { value } = t0;
  try {
    return value?.reason;
  } catch {
    return null;
  }
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ value: { reason: "ok" } }],
  sequentialRenders: [
    { value: { reason: "ok" } },
    { value: { reason: "ok" } },
    { value: { reason: "changed" } },
    { value: {} },
    { value: null },
  ],
};

```
      
### Eval output
(kind: ok) "ok"
"ok"
"changed"

