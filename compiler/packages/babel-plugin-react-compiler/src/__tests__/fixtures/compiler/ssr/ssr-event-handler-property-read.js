// @outputMode:"ssr"
import {useState} from 'react';

function Component() {
  const [count, setCount] = useState(0);
  // Reading a property of a handler during render needs the handler itself
  function handleClick(a, b) {
    setCount(a + b);
  }
  return (
    <button data-arity={handleClick.length} onClick={handleClick}>
      {count}
    </button>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
