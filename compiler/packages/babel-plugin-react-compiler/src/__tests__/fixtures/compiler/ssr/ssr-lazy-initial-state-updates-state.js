// @outputMode:"ssr"
import {useState} from 'react';

function Component() {
  const [flag, setFlag] = useState(false);
  // React calls the initializer during render, so it is kept
  const [val] = useState(() => {
    if (!flag) {
      setFlag(true);
    }
    return 42;
  });
  return (
    <div>
      {String(flag)}:{String(val)}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
