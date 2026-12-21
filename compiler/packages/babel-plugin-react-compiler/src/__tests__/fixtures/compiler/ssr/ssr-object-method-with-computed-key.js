// @outputMode:"ssr"
import {useState} from 'react';

function Component({keyName}) {
  const [ready, setReady] = useState(false);
  // The method keeps its computed key
  const actions = {
    [keyName]() {
      setReady(true);
    },
  };
  if (!ready) {
    actions[keyName]();
  }
  return <div>{ready ? 'yes' : 'no'}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{keyName: 'initialize'}],
};
