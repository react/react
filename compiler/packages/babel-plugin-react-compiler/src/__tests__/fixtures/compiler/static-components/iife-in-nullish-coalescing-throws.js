// @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText1, StaticText2} from 'shared-runtime';

const COMPONENTS = {
  first: StaticText1,
  second: StaticText2,
};

function Example({type}) {
  const Component =
    COMPONENTS[type] ??
    (() => {
      throw new Error(`Unknown type: ${type}`);
    })();
  return <Component />;
}
