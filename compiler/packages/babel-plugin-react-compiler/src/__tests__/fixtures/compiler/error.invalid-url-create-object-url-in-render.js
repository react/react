// @validateNoImpureFunctionsInRender
import {useMemo} from 'react';

function Component({file}) {
  const url = URL.createObjectURL(file);
  const memoUrl = useMemo(() => URL.createObjectURL(file), [file]);
  return <Foo url={url} memoUrl={memoUrl} />;
}
