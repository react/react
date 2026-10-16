
## Input

```javascript
// @outputMode:"ssr"
import * as ReactNS from 'react';
import {useState} from 'react';

function Component() {
  const [count, setCount] = useState(0);
  // `ReactNS.useMemo` is a custom hook to the compiler, which may call its
  // arguments during render, so the callback is kept
  const value = ReactNS.useMemo(() => {
    if (count === 0) {
      setCount(1);
    }
    return count;
  }, [count]);
  return <div>{value}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```

## Code

```javascript
// @outputMode:"ssr"
import * as ReactNS from "react";
import { useState } from "react";

function Component() {
  const [count, setCount] = useState(0);

  const value = ReactNS.useMemo(() => {
    if (count === 0) {
      setCount(1);
    }

    return count;
  }, [count]);
  return <div>{value}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};

```
      
### Eval output
(kind: ok) <div>1</div>