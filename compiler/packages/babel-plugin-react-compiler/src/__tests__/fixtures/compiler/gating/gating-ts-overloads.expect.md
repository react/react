
## Input

```javascript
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

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
import { isForgetEnabled_Fixtures } from "ReactForgetFeatureFlag"; // @gating
import { Stringify } from "shared-runtime";

export function Foo(props: { value: string }): React.ReactElement;
export function Foo(props: { value: number }): React.ReactElement;
export const Foo = isForgetEnabled_Fixtures()
  ? function Foo(props) {
      const $ = _c(2);
      let t0;
      if ($[0] !== props.value) {
        t0 = <Stringify value={props.value} />;
        $[0] = props.value;
        $[1] = t0;
      } else {
        t0 = $[1];
      }
      return t0;
    }
  : function Foo(props: { value: string | number }) {
      return <Stringify value={props.value} />;
    };

export const FIXTURE_ENTRYPOINT = {
  fn: Foo,
  params: [{ value: "foo" }],
};

```
      
### Eval output
(kind: ok) <div>{"value":"foo"}</div>