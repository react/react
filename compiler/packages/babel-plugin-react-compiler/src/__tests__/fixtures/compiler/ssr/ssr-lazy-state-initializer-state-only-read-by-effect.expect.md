
## Input

```javascript
// @outputMode:"ssr"
import {useEffect, useState} from 'react';

function parseConfig(json) {
  if (!json.endsWith('}')) {
    throw new Error('Malformed config');
  }
  return JSON.parse(json);
}

function Component({json}) {
  // React calls a lazy initializer on mount even if the state is never read, so the hook is kept
  const [config] = useState(() => parseConfig(json));
  useEffect(() => {
    document.title = String(config.title);
  }, [config]);
  return <div>ok</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{json: '{'}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useEffect, useState } from "react";

function parseConfig(json) {
  if (!json.endsWith("}")) {
    throw new Error("Malformed config");
  }

  return JSON.parse(json);
}

function Component(t0) {
  const { json } = t0;

  useState(() => parseConfig(json));

  return <div>ok</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ json: "{" }],
};

```
      
### Eval output
(kind: exception) Malformed config