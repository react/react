
## Input

```javascript
// @outputMode:"ssr"
import {useEffect, useReducer} from 'react';

function reducer(state, action) {
  return action;
}

function Component({json}) {
  // Throws the same message on every JavaScript engine, unlike JSON.parse.
  // Defined here so that the pass knows `parseConfig` is a function.
  function parseConfig(text) {
    if (!text.endsWith('}')) {
      throw new Error('Malformed config');
    }
    return JSON.parse(text);
  }
  // The state is only read by an effect, which SSR removes. The initializer
  // still runs during render, and throws for a malformed config.
  const [config] = useReducer(reducer, json, parseConfig);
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
import { useEffect, useReducer } from "react";

function reducer(state, action) {
  return action;
}

function Component(t0) {
  const { json } = t0;

  const parseConfig = function parseConfig(text) {
    if (!text.endsWith("}")) {
      throw new Error("Malformed config");
    }

    return JSON.parse(text);
  };

  parseConfig(json);

  return <div>ok</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ json: "{" }],
};

```
      
### Eval output
(kind: exception) Malformed config