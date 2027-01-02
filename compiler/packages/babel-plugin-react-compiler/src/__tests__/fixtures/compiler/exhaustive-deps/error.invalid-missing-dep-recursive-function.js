// @validateExhaustiveMemoizationDependencies
import {useMemo} from 'react';

function Component({n, base}) {
  // `base` is missing. `sum` is local to the callback and must not be reported.
  const total = useMemo(() => {
    function sum(k) {
      return k === 0 ? base : k + sum(k - 1);
    }
    return sum(n);
  }, [n]);
  return <div>{total}</div>;
}
