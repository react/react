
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
{"kind":"CompileSuccess","fnLoc":{"start":{"line":9,"column":0,"index":192},"end":{"line":16,"column":1,"index":359},"filename":"iife-in-nullish-coalescing-throws.ts"},"fnName":"Example","memoSlots":4,"memoBlocks":2,"memoValues":2,"prunedMemoBlocks":0,"prunedMemoValues":0}
```
      
### Eval output
(kind: exception) Fixture not implemented