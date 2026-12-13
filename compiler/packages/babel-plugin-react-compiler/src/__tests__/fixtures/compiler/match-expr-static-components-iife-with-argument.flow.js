// @flow @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText1, StaticText2} from 'shared-runtime';

/**
 * This `match` on an array is lowered to an IIFE that takes the array as an
 * argument and returns an arm's value. That IIFE returns, so `Icon` is still
 * treated as a component created during render.
 */
component Picker(isFirst: boolean, isSecond: boolean) {
  const Icon = match ([isFirst, isSecond]) {
    [true, _] => StaticText1,
    _ => StaticText2,
  };
  return <Icon />;
}
