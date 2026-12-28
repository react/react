
## Input

```javascript
// @enableJsxOutlining
function Component({arr}) {
  const x = useX();
  return (
    <>
      {arr.map(i => {
        return (
          <Bar key={i}>
            <Baz aria-label={`Item ${i}`} data-count={x} _ariaLabel={x}></Baz>
          </Bar>
        );
      })}
    </>
  );
}

function Bar({children}) {
  return <div>{children}</div>;
}

function Baz(props) {
  return (
    <span>
      {props['aria-label']} {props['data-count']} {props._ariaLabel}
    </span>
  );
}

function useX() {
  return 'x';
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{arr: ['foo', 'bar']}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // @enableJsxOutlining
function Component(t0) {
  const $ = _c(7);
  const { arr } = t0;
  const x = useX();
  let t1;
  if ($[0] !== arr || $[1] !== x) {
    let t2;
    if ($[3] !== x) {
      t2 = (i) => {
        const T0 = _temp;
        return (
          <T0 aria-label={`Item ${i}`} data-count={x} _ariaLabel={x} key={i} />
        );
      };
      $[3] = x;
      $[4] = t2;
    } else {
      t2 = $[4];
    }
    t1 = arr.map(t2);
    $[0] = arr;
    $[1] = x;
    $[2] = t1;
  } else {
    t1 = $[2];
  }
  let t2;
  if ($[5] !== t1) {
    t2 = <>{t1}</>;
    $[5] = t1;
    $[6] = t2;
  } else {
    t2 = $[6];
  }
  return t2;
}
function _temp(t0) {
  const $ = _c(4);
  const {
    "aria-label": _ariaLabel2,
    "data-count": _dataCount,
    _ariaLabel: _ariaLabel,
  } = t0;
  let t1;
  if ($[0] !== _ariaLabel || $[1] !== _ariaLabel2 || $[2] !== _dataCount) {
    t1 = (
      <Bar>
        <Baz
          aria-label={_ariaLabel2}
          data-count={_dataCount}
          _ariaLabel={_ariaLabel}
        />
      </Bar>
    );
    $[0] = _ariaLabel;
    $[1] = _ariaLabel2;
    $[2] = _dataCount;
    $[3] = t1;
  } else {
    t1 = $[3];
  }
  return t1;
}

function Bar(t0) {
  const $ = _c(2);
  const { children } = t0;
  let t1;
  if ($[0] !== children) {
    t1 = <div>{children}</div>;
    $[0] = children;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  return t1;
}

function Baz(props) {
  const $ = _c(4);

  const t0 = props["aria-label"];
  const t1 = props["data-count"];
  let t2;
  if ($[0] !== props._ariaLabel || $[1] !== t0 || $[2] !== t1) {
    t2 = (
      <span>
        {t0} {t1} {props._ariaLabel}
      </span>
    );
    $[0] = props._ariaLabel;
    $[1] = t0;
    $[2] = t1;
    $[3] = t2;
  } else {
    t2 = $[3];
  }
  return t2;
}

function useX() {
  return "x";
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ arr: ["foo", "bar"] }],
};

```
      
### Eval output
(kind: ok) <div><span>Item foo x x</span></div><div><span>Item bar x x</span></div>