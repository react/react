
## Input

```javascript
// @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText1} from 'shared-runtime';

function Example(props) {
  const Component = props.show
    ? StaticText1
    : (message => {
        throw new Error(message);
      })('Unexpected');
  return <Component />;
}

```

## Code

```javascript
// @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import { StaticText1 } from "shared-runtime";

function Example(props) {
  const Component = props.show
    ? StaticText1
    : ((message) => {
        throw new Error(message);
      })("Unexpected");
  return <Component />;
}

```

## Logs

```
{"kind":"CompileSuccess","fnLoc":{"start":{"line":4,"column":0,"index":109},"end":{"line":11,"column":1,"index":287},"filename":"iife-with-argument-in-conditional-throws.ts"},"fnName":"Example","memoSlots":4,"memoBlocks":2,"memoValues":2,"prunedMemoBlocks":0,"prunedMemoValues":0}
```
      
### Eval output
(kind: exception) Fixture not implemented