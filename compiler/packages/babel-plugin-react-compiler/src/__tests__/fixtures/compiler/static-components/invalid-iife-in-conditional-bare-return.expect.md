
## Input

```javascript
// @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText1} from 'shared-runtime';

function Example(props) {
  const Component = props.show
    ? StaticText1
    : (() => {
        if (props.fallback) {
          return;
        }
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
    : (() => {
        if (props.fallback) {
          return;
        }
        throw new Error("Unexpected");
      })();
  return <Component />;
}

```

## Logs

```
{"kind":"CompileError","detail":{"category":"StaticComponents","reason":"Cannot create components during render","description":"Components created during render will reset their state each time they are created. Declare components outside of render","severity":"Error","suggestions":null,"details":[{"kind":"error","loc":{"start":{"line":13,"column":10,"index":318},"end":{"line":13,"column":19,"index":327},"filename":"invalid-iife-in-conditional-bare-return.ts"},"message":"This component is created during render"},{"kind":"error","loc":{"start":{"line":7,"column":6,"index":190},"end":{"line":12,"column":10,"index":306},"filename":"invalid-iife-in-conditional-bare-return.ts"},"message":"The component is created during render here"}]},"fnLoc":null}
{"kind":"CompileSuccess","fnLoc":{"start":{"line":4,"column":0,"index":109},"end":{"line":14,"column":1,"index":333},"filename":"invalid-iife-in-conditional-bare-return.ts"},"fnName":"Example","memoSlots":5,"memoBlocks":2,"memoValues":2,"prunedMemoBlocks":0,"prunedMemoValues":0}
```
      
### Eval output
(kind: exception) Fixture not implemented