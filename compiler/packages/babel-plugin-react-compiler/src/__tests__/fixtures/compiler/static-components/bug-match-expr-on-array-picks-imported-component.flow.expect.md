
## Input

```javascript
// @flow @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText1, StaticText2} from 'shared-runtime';

/**
 * Records a known false positive. This `match` on an array is lowered to an
 * IIFE that takes the array as an argument and returns an imported component,
 * but the call's result is still marked as created during render, and the
 * "created here" location is the generated 1:0.
 */
component Picker(isFirst: boolean, isSecond: boolean) {
  const Icon = match ([isFirst, isSecond]) {
    [true, _] => StaticText1,
    _ => StaticText2,
  };
  return <Icon />;
}

```

## Code

```javascript
import { StaticText1, StaticText2 } from "shared-runtime";

function Picker({
  isFirst,
  isSecond,
}: $ReadOnly<{ isFirst: boolean, isSecond: boolean }>): React.Node {
  const Icon = (($$gen$m0) => {
    if (
      Array.isArray($$gen$m0) &&
      $$gen$m0.length === 2 &&
      $$gen$m0[0] === true
    ) {
      return StaticText1;
    }
    return StaticText2;
  })([isFirst, isSecond]);
  return <Icon />;
}

```

## Logs

```
{"kind":"CompileError","detail":{"category":"StaticComponents","reason":"Cannot create components during render","description":"Components created during render will reset their state each time they are created. Declare components outside of render","severity":"Error","suggestions":null,"details":[{"kind":"error","loc":{"start":{"line":15,"column":10},"end":{"line":15,"column":14}},"message":"This component is created during render"},{"kind":"error","loc":{"start":{"line":1,"column":0},"end":{"line":1,"column":0}},"message":"The component is created during render here"}]},"fnLoc":null}
{"kind":"CompileSuccess","fnLoc":{"start":{"line":10,"column":0},"end":{"line":16,"column":1}},"fnName":"Picker","memoSlots":5,"memoBlocks":2,"memoValues":2,"prunedMemoBlocks":0,"prunedMemoValues":0}
```
      
### Eval output
(kind: exception) Fixture not implemented