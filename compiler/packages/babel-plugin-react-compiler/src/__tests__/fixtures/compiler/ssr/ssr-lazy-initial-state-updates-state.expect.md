
## Input

```javascript
// @outputMode:"ssr"
import {useState} from 'react';

function Component() {
  const [flag, setFlag] = useState(false);
  // React calls the initializer during render, so it is kept
  const [val] = useState(() => {
    if (!flag) {
      setFlag(true);
    }
    return 42;
  });
  return (
    <div>
      {String(flag)}:{String(val)}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useState } from "react";

function Component() {
  const [flag, setFlag] = useState(false);

  const [val] = useState(() => {
    if (!flag) {
      setFlag(true);
    }

    return 42;
  });
  return (
    <div>
      {String(flag)}:{String(val)}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>true:42</div>