// @outputMode:"ssr"
import {useState} from 'react';

function Button({onClick, children}) {
  return <button disabled={!onClick}>{children}</button>;
}

function Component() {
  const [count, setCount] = useState(0);
  // The emptied handler drops its rest parameter
  const onClick = (...args) => {
    setCount(args.length);
  };
  return <Button onClick={onClick}>{count}</Button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
