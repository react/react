// @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText1} from 'shared-runtime';

function Example(props) {
  const Component = props.show
    ? StaticText1
    : (function* () {
        throw new Error('Unexpected');
      })();
  return <Component />;
}
