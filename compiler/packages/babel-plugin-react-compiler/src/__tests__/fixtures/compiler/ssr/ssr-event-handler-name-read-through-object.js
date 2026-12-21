// @outputMode:"ssr"
import {useState} from 'react';

function Component() {
  const [count, setCount] = useState(0);
  const handlers = {
    onClick: (a, b) => {
      setCount(a + b);
    },
  };
  // Reading the name of a function loaded out of an object keeps the function
  const fn = handlers.onClick;
  return (
    <button data-name={fn.name} onClick={fn}>
      {count}
    </button>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
