// @outputMode:"ssr"
import {useMemo, useState} from 'react';

function Component() {
  const [ready, setReady] = useState(() => false);
  // A new function on every render, so useMemo recomputes during the render-phase update
  const format = () => ({text: 'ok'});
  const label = useMemo(format, [format]);
  const [initial] = useState(() => label);
  if (!ready) {
    setReady(true);
  }
  return <p>{String(label === initial)}</p>;
}

export const FIXTURE_ENTRYPOINT = {fn: Component, params: [{}]};
