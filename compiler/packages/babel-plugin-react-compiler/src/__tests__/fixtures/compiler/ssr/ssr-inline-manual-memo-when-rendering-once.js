// @outputMode:"ssr"
import {useCallback, useMemo, useState} from 'react';

function Component({items}) {
  // The component renders once, so useMemo/useCallback are inlined and the handler is removed
  const [count, setCount] = useState(0);
  const total = useMemo(
    () => items.reduce((sum, item) => sum + item, count),
    [items, count]
  );
  const onClick = useCallback(() => setCount(c => c + 1), []);
  return <button onClick={onClick}>{total}</button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: [1, 2, 3]}],
};
