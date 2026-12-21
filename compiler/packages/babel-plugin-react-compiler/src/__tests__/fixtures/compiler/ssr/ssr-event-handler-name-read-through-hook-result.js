// @outputMode:"ssr"
import {useReducer, useState} from 'react';

function reducer(state) {
  return state;
}

function Component() {
  const [count, setCount] = useState(0);
  const handleClick = () => {
    setCount(count + 1);
  };
  // Reading the name of the state, which is `handleClick`, keeps the function
  const pair = useReducer(reducer, handleClick);
  return <div data-name={pair[0].name}>{count}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
