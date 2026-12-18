// @outputMode:"ssr"
import {useMemo, useState} from 'react';

function Component({choose}) {
  const [count, setCount] = useState(0);
  const updateDuringRender = () => {
    if (count === 0) {
      setCount(1);
    }
    return count;
  };
  const fallback = () => count;
  // A closure captures `callback`, so the pass can't tell which function it
  // holds, and keeps both
  let callback = updateDuringRender;
  const read = () => callback;
  if (!choose) {
    callback = fallback;
  }
  const value = useMemo(callback, [callback]);
  return (
    <div>
      {value}
      {typeof read}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{choose: true}],
};
