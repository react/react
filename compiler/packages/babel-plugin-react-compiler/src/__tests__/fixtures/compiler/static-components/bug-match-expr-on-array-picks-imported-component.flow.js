// @flow @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText1, StaticText2} from 'shared-runtime';

/**
 * Records a known false positive. This `match` on an array is lowered to an
 * IIFE that takes the array as an argument and returns an imported component,
 * but the call's result is still marked as created during render, and the
 * "created here" location is the generated 1:0.
 */
component Picker(isFirst: boolean, isSecond: boolean) {
  const Icon = match ([isFirst, isSecond]) {
    [true, _] => StaticText1,
    _ => StaticText2,
  };
  return <Icon />;
}
