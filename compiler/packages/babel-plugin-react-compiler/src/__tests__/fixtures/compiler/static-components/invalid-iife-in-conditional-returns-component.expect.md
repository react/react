
## Input

```javascript
// @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText1} from 'shared-runtime';

function Example(props) {
  const Component = props.show ? StaticText1 : (() => () => <div />)();
  return <Component />;
}

```

## Code

```javascript
// @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import { StaticText1 } from "shared-runtime";

function Example(props) {
  const Component = props.show ? StaticText1 : (() => () => <div />)();
  return <Component />;
}

```

## Logs

```
{"kind":"CompileError","detail":{"category":"StaticComponents","reason":"Cannot create components during render","description":"Components created during render will reset their state each time they are created. Declare components outside of render","severity":"Error","suggestions":null,"details":[{"kind":"error","loc":{"start":{"line":6,"column":10,"index":217},"end":{"line":6,"column":19,"index":226},"filename":"invalid-iife-in-conditional-returns-component.ts"},"message":"This component is created during render"},{"kind":"error","loc":{"start":{"line":5,"column":47,"index":182},"end":{"line":5,"column":70,"index":205},"filename":"invalid-iife-in-conditional-returns-component.ts"},"message":"The component is created during render here"}]},"fnLoc":null}
{"kind":"CompileSuccess","fnLoc":{"start":{"line":4,"column":0,"index":109},"end":{"line":7,"column":1,"index":232},"filename":"invalid-iife-in-conditional-returns-component.ts"},"fnName":"Example","memoSlots":4,"memoBlocks":2,"memoValues":2,"prunedMemoBlocks":0,"prunedMemoValues":0}
```
      
### Eval output
(kind: exception) Fixture not implemented