// @validateNoImpureFunctionsInRender @enableNewMutationAliasingModel

import {useMemo} from 'react';

function Component() {
  const id = crypto.randomUUID();
  const memoizedId = useMemo(() => crypto.randomUUID(), []);
  return <div id={id}>{memoizedId}</div>;
}
