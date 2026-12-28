
## Input

```javascript
let counter = 0;
const tags = new Map();

export function useTaggedFetcher(fetcher) {
  return async context => {
    counter += 1;
    const startedAt = counter;
    const answer = await fetcher(context);
    tags.set(answer, startedAt);
    return answer;
  };
}

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
let counter = 0;
const tags = new Map();

export function useTaggedFetcher(fetcher) {
  const $ = _c(2);
  let t0;
  if ($[0] !== fetcher) {
    t0 = async (context) => {
      counter = counter + 1;
      const startedAt = counter;
      const answer = await fetcher(context);
      tags.set(answer, startedAt);
      return answer;
    };
    $[0] = fetcher;
    $[1] = t0;
  } else {
    t0 = $[1];
  }
  return t0;
}

```
      
### Eval output
(kind: exception) Fixture not implemented