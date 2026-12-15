// @flow @loggerTestOnly @validateStaticComponents @outputMode:"lint"
import {StaticText1, StaticText2} from 'shared-runtime';

/**
 * Without a wildcard arm, this `match` is lowered to
 * `kind === 'a' ? StaticText1 : kind === 'b' ? StaticText2 : (() => { throw ... })()`.
 * The IIFE never returns, so `Icon` is always an imported component.
 */
component Picker(kind: 'a' | 'b') {
  const Icon = match (kind) {
    'a' => StaticText1,
    'b' => StaticText2,
  };
  return <Icon />;
}
