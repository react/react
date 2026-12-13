
## Input

```javascript
// @flow @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText1, StaticText2} from 'shared-runtime';

/**
 * Without a wildcard arm, this `match` is lowered to
 * `kind === 'a' ? StaticText1 : kind === 'b' ? StaticText2 : (() => { throw ... })()`.
 * The IIFE never returns, so `Icon` is always an imported component.
 */
component Picker(kind: 'a' | 'b') {
  const Icon = match (kind) {
    'a' => StaticText1,
    'b' => StaticText2,
  };
  return <Icon />;
}

```

## Code

```javascript
import { StaticText1, StaticText2 } from "shared-runtime";

function Picker({ kind }: $ReadOnly<{ kind: "a" | "b" }>): React.Node {
  const Icon =
    kind === "a"
      ? StaticText1
      : kind === "b"
        ? StaticText2
        : (() => {
            throw Error(
              "Match: No case succesfully matched. Make exhaustive or add a wildcard case using '_'. Argument: " +
                kind,
            );
          })();
  return <Icon />;
}

```

## Logs

```
{"kind":"CompileError","detail":{"category":"StaticComponents","reason":"Cannot create components during render","description":"Components created during render will reset their state each time they are created. Declare components outside of render","severity":"Error","suggestions":null,"details":[{"kind":"error","loc":{"start":{"line":14,"column":10},"end":{"line":14,"column":14}},"message":"This component is created during render"},{"kind":"error","loc":{"start":{"line":1,"column":0},"end":{"line":1,"column":0}},"message":"The component is created during render here"}]},"fnLoc":null}
{"kind":"CompileSuccess","fnLoc":{"start":{"line":9,"column":0},"end":{"line":15,"column":1}},"fnName":"Picker","memoSlots":4,"memoBlocks":2,"memoValues":2,"prunedMemoBlocks":0,"prunedMemoValues":0}
```
      
### Eval output
(kind: exception) Fixture not implemented