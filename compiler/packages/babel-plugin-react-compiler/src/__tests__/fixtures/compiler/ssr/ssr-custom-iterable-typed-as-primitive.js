// @outputMode:"ssr"
import {useEffect, useState} from 'react';

function Component({asText}) {
  const [count, setCount] = useState(0);
  const custom = {
    [Symbol.iterator]: () => {
      if (count === 0) {
        setCount(1);
      }
      return ['item'][Symbol.iterator]();
    },
  };
  let box = custom;
  if (asText) {
    box = 'hello';
  }
  // `source` is typed as a primitive because the effect adds to it, but it may
  // be `custom`, whose iterator runs during render
  const source = box;
  useEffect(() => {
    if (asText) {
      console.log(box, source + '!');
    }
  }, [asText, box, source]);
  return <div data-first={[...source][0]}>{count}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{asText: false}],
};
