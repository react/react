
## Input

```javascript
// @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText1} from 'shared-runtime';

function Example(props) {
  const Component = props.show
    ? StaticText1
    : (function* () {
        throw new Error('Unexpected');
      })();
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
    : (function* () {
        throw new Error("Unexpected");
      })();
  return <Component />;
}

```

## Logs

```
{"kind":"CompileError","detail":{"category":"StaticComponents","reason":"Cannot create components during render","description":"Components created during render will reset their state each time they are created. Declare components outside of render","severity":"Error","suggestions":null,"details":[{"kind":"error","loc":{"start":{"line":10,"column":10,"index":267},"end":{"line":10,"column":19,"index":276},"filename":"invalid-generator-iife-in-conditional-throws.ts"},"message":"This component is created during render"},{"kind":"error","loc":{"start":{"line":7,"column":6,"index":190},"end":{"line":9,"column":10,"index":255},"filename":"invalid-generator-iife-in-conditional-throws.ts"},"message":"The component is created during render here"}]},"fnLoc":null}
{"kind":"CompileSuccess","fnLoc":{"start":{"line":4,"column":0,"index":109},"end":{"line":11,"column":1,"index":282},"filename":"invalid-generator-iife-in-conditional-throws.ts"},"fnName":"Example","memoSlots":4,"memoBlocks":2,"memoValues":2,"prunedMemoBlocks":0,"prunedMemoValues":0}
```
      
### Eval output
(kind: exception) Fixture not implemented