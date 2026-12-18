// @outputMode:"ssr"
import {useState} from 'react';

function Component() {
  const [n, setN] = useState(0);
  const counter = {
    next() {
      return n + 1;
    },
  };
  const item = {label: 'Next', onClick: () => setN(counter.next())};
  return <button onClick={item.onClick}>{item.label}</button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
