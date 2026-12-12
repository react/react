
## Input

```javascript
enum Symbol {
  Rupee = '₹',
  Dollar = '$',
}

function Price({amount}) {
  return (
    <div>
      <span>{Symbol.Rupee}</span>
      {amount}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Price,
  params: [{amount: 100}],
  sequentialRenders: [{amount: 100}, {amount: 100}, {amount: 200}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
enum Symbol {
  Rupee = "₹",
  Dollar = "$",
}

function Price(t0) {
  const $ = _c(3);
  const { amount } = t0;
  let t1;
  if ($[0] === globalThis.Symbol.for("react.memo_cache_sentinel")) {
    t1 = <span>{Symbol.Rupee}</span>;
    $[0] = t1;
  } else {
    t1 = $[0];
  }
  let t2;
  if ($[1] !== amount) {
    t2 = (
      <div>
        {t1}
        {amount}
      </div>
    );
    $[1] = amount;
    $[2] = t2;
  } else {
    t2 = $[2];
  }
  return t2;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Price,
  params: [{ amount: 100 }],
  sequentialRenders: [{ amount: 100 }, { amount: 100 }, { amount: 200 }],
};

```
      
### Eval output
(kind: ok) <div><span>₹</span>100</div>
<div><span>₹</span>100</div>
<div><span>₹</span>200</div>