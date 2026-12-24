// @outputMode:"ssr"
import {useReducer, useState} from 'react';

function reducer(state) {
  return state;
}

function Component() {
  const [flag, setFlag] = useState(false);
  // React calls the initializer during render, so it is kept
  const init = x => {
    if (!flag) {
      setFlag(true);
    }
    return x + 1;
  };
  const [val] = useReducer(reducer, 0, init);
  return (
    <div>
      {String(flag)}:{val}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
