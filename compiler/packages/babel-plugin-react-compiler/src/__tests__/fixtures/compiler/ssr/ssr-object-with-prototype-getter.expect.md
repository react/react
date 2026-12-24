
## Input

```javascript
// @outputMode:"ssr"
import {useState, useMemo} from 'react';

const proto = {
  get label() {
    return this.compute();
  },
};

function Component({getTitle}) {
  const [ready, setReady] = useState(false);
  const title = useMemo(getTitle, []);
  // Reading `model.label` runs the prototype's getter, which calls `compute`
  const model = {
    __proto__: proto,
    compute: () => {
      if (!ready) {
        setReady(true);
      }
      return 'label';
    },
  };
  const label = model.label;
  return (
    <div title={title} aria-label={label}>
      {ready ? 'yes' : 'no'}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{getTitle: () => 'title'}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import { useState, useMemo } from "react";

const proto = {
  get label() {
    return this.compute();
  },
};

function Component(t0) {
  const { getTitle } = t0;
  const [ready, setReady] = useState(false);
  const title = useMemo(getTitle, []);

  const model = {
    __proto__: proto,
    compute: () => {
      if (!ready) {
        setReady(true);
      }

      return "label";
    },
  };
  const label = model.label;
  return (
    <div title={title} aria-label={label}>
      {ready ? "yes" : "no"}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [
    {
      getTitle: () => {
        return "title";
      },
    },
  ],
};

```
      
### Eval output
(kind: ok) <div title="title" aria-label="label">yes</div>