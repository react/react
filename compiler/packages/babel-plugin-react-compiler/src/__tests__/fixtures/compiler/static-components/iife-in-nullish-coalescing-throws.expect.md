
## Input

```javascript
// @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText1, StaticText2} from 'shared-runtime';

const COMPONENTS = {
  first: StaticText1,
  second: StaticText2,
};

function Example({type}) {
  const Component =
    COMPONENTS[type] ??
    (() => {
      throw new Error(`Unknown type: ${type}`);
    })();
  return <Component />;
}

```

## Code

```javascript
// @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import { StaticText1, StaticText2 } from "shared-runtime";

const COMPONENTS = {
  first: StaticText1,
  second: StaticText2,
};

function Example({ type }) {
  const Component =
    COMPONENTS[type] ??
    (() => {
      throw new Error(`Unknown type: ${type}`);
    })();
  return <Component />;
}

```

## Logs

```
{"kind":"CompileError","detail":{"category":"StaticComponents","reason":"Cannot create components during render","description":"Components created during render will reset their state each time they are created. Declare components outside of render","severity":"Error","suggestions":null,"details":[{"kind":"error","loc":{"start":{"line":15,"column":10,"index":344},"end":{"line":15,"column":19,"index":353},"filename":"iife-in-nullish-coalescing-throws.ts"},"message":"This component is created during render"},{"kind":"error","loc":{"start":{"line":12,"column":4,"index":267},"end":{"line":14,"column":8,"index":332},"filename":"iife-in-nullish-coalescing-throws.ts"},"message":"The component is created during render here"}]},"fnLoc":null}
{"kind":"CompileSuccess","fnLoc":{"start":{"line":9,"column":0,"index":192},"end":{"line":16,"column":1,"index":359},"filename":"iife-in-nullish-coalescing-throws.ts"},"fnName":"Example","memoSlots":4,"memoBlocks":2,"memoValues":2,"prunedMemoBlocks":0,"prunedMemoValues":0}
```
      
### Eval output
(kind: exception) Fixture not implemented