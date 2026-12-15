// @gating
import {Stringify} from 'shared-runtime';

export function Foo(props: {value: string}): React.ReactElement;
export function Foo(props: {value: number}): React.ReactElement;
export function Foo(props: {value: string | number}) {
  return <Stringify value={props.value} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Foo,
  params: [{value: 'foo'}],
};
