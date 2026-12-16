
## Input

```javascript
// @flow @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText2} from 'shared-runtime';

component Picker(kind: 'a' | 'b') {
  const Icon = match (kind) {
    'a' => (() => <div />),
    'b' => StaticText2,
  };
  return <Icon />;
}

```

## Code

```javascript
import { StaticText2 } from "shared-runtime";

function Picker({ kind }: $ReadOnly<{ kind: "a" | "b" }>): React.Node {
  const Icon =
    kind === "a"
      ? () => <div />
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
{"kind":"CompileError","detail":{"category":"StaticComponents","reason":"Cannot create components during render","description":"Components created during render will reset their state each time they are created. Declare components outside of render","severity":"Error","suggestions":null,"details":[{"kind":"error","loc":{"start":{"line":9,"column":10},"end":{"line":9,"column":14}},"message":"This component is created during render"},{"kind":"error","loc":{"start":{"line":6,"column":12},"end":{"line":6,"column":25}},"message":"The component is created during render here"}]},"fnLoc":null}
{"kind":"CompileSuccess","fnLoc":{"start":{"line":4,"column":0},"end":{"line":10,"column":1}},"fnName":"Picker","memoSlots":4,"memoBlocks":2,"memoValues":2,"prunedMemoBlocks":0,"prunedMemoValues":0}
```
      
### Eval output
(kind: exception) Fixture not implemented