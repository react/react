// @outputMode:"ssr"
import {useState} from 'react';

function Component() {
  const [ready, setReady] = useState(false);
  // The method keeps its computed key, and destructuring runs it
  const iterable = {
    [Symbol.iterator]() {
      if (!ready) {
        setReady(true);
      }
      return [42][Symbol.iterator]();
    },
  };
  const [value] = iterable;
  return <div>{ready ? value : 'no'}</div>;
}

export const FIXTURE_ENTRYPOINT = {fn: Component, params: [{}]};
