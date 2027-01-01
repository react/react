// @flow @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText2} from 'shared-runtime';

component Picker(kind: 'a' | 'b') {
  const Icon = match (kind) {
    'a' => (() => <div />),
    'b' => StaticText2,
  };
  return <Icon />;
}
