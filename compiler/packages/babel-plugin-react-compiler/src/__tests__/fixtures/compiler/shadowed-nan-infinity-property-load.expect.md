
## Input

```javascript
function Component({obj, NaN, Infinity}) {
  const values = [obj[0 / 0], obj[1 / 0], obj[-1 / 0]];
  return [values, NaN, Infinity];
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [
    {
      obj: {
        NaN: 'nan',
        Infinity: 'inf',
        '-Infinity': 'neginf',
        123: 'wrong-nan',
        456: 'wrong-inf',
      },
      NaN: 123,
      Infinity: 456,
    },
  ],
  sequentialRenders: [
    {
      obj: {
        NaN: 'nan',
        Infinity: 'inf',
        '-Infinity': 'neginf',
        123: 'wrong-nan',
        456: 'wrong-inf',
      },
      NaN: 123,
      Infinity: 456,
    },
    {
      obj: {
        NaN: 'nan-2',
        Infinity: 'inf-2',
        '-Infinity': 'neginf-2',
        123: 'wrong-nan',
        456: 'wrong-inf',
      },
      NaN: 123,
      Infinity: 456,
    },
  ],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime";
function Component(t0) {
  const $ = _c(8);
  const { obj, NaN, Infinity } = t0;
  let t1;
  if ($[0] !== obj[-1 / 0] || $[1] !== obj[1 / 0] || $[2] !== obj[0 / 0]) {
    t1 = [obj[0 / 0], obj[1 / 0], obj[-1 / 0]];
    $[0] = obj[-1 / 0];
    $[1] = obj[1 / 0];
    $[2] = obj[0 / 0];
    $[3] = t1;
  } else {
    t1 = $[3];
  }
  const values = t1;
  let t2;
  if ($[4] !== Infinity || $[5] !== NaN || $[6] !== values) {
    t2 = [values, NaN, Infinity];
    $[4] = Infinity;
    $[5] = NaN;
    $[6] = values;
    $[7] = t2;
  } else {
    t2 = $[7];
  }
  return t2;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [
    {
      obj: {
        NaN: "nan",
        Infinity: "inf",
        "-Infinity": "neginf",
        123: "wrong-nan",
        456: "wrong-inf",
      },
      NaN: 123,
      Infinity: 456,
    },
  ],

  sequentialRenders: [
    {
      obj: {
        NaN: "nan",
        Infinity: "inf",
        "-Infinity": "neginf",
        123: "wrong-nan",
        456: "wrong-inf",
      },
      NaN: 123,
      Infinity: 456,
    },
    {
      obj: {
        NaN: "nan-2",
        Infinity: "inf-2",
        "-Infinity": "neginf-2",
        123: "wrong-nan",
        456: "wrong-inf",
      },
      NaN: 123,
      Infinity: 456,
    },
  ],
};

```
      
### Eval output
(kind: ok) [["nan","inf","neginf"],123,456]
[["nan-2","inf-2","neginf-2"],123,456]