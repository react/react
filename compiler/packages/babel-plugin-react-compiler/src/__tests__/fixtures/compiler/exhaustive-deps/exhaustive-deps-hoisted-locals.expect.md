
## Input

```javascript
// @validateExhaustiveMemoizationDependencies
import {useCallback, useMemo} from 'react';
import {Stringify} from 'shared-runtime';

function useRecursiveFunction(n) {
  return useMemo(() => {
    function fib(k) {
      return k <= 2 ? 1 : fib(k - 1) + fib(k - 2);
    }
    return fib(n);
  }, [n]);
}

function useMutuallyRecursiveFunctions(n) {
  return useCallback(() => {
    const isEven = k => (k === 0 ? true : isOdd(k - 1));
    const isOdd = k => (k === 0 ? false : isEven(k - 1));
    return isEven(n);
  }, [n]);
}

function useFunctionDeclaredAfterUse(n) {
  return useMemo(() => {
    const result = addOne(n);
    function addOne(k) {
      return k + 1;
    }
    return result;
  }, [n]);
}

function useValueDeclaredAfterCapture(n) {
  return useMemo(() => {
    const getDoubled = () => doubled;
    const doubled = n * 2;
    return getDoubled();
  }, [n]);
}

function useValueCapturedByItsInitializer(n) {
  return useCallback(() => {
    const id = setInterval(() => clearInterval(id), n);
  }, [n]);
}

function Component({n}) {
  const fib = useRecursiveFunction(n);
  const isEven = useMutuallyRecursiveFunctions(n);
  const plusOne = useFunctionDeclaredAfterUse(n);
  const doubled = useValueDeclaredAfterCapture(n);
  const startTimer = useValueCapturedByItsInitializer(n);
  return (
    <Stringify
      fib={fib}
      isEven={isEven()}
      plusOne={plusOne}
      doubled={doubled}
      startTimer={startTimer}
    />
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{n: 6}],
  sequentialRenders: [{n: 6}, {n: 6}, {n: 7}],
};

```

## Code

```javascript
import { c as _c } from "react/compiler-runtime"; // @validateExhaustiveMemoizationDependencies
import { useCallback, useMemo } from "react";
import { Stringify } from "shared-runtime";

function useRecursiveFunction(n) {
  const $ = _c(2);
  let t0;
  if ($[0] !== n) {
    function fib(k) {
      return k <= 2 ? 1 : fib(k - 1) + fib(k - 2);
    }
    t0 = fib(n);
    $[0] = n;
    $[1] = t0;
  } else {
    t0 = $[1];
  }
  return t0;
}

function useMutuallyRecursiveFunctions(n) {
  const $ = _c(2);
  let t0;
  if ($[0] !== n) {
    t0 = () => {
      const isEven = (k) => (k === 0 ? true : isOdd(k - 1));
      const isOdd = (k_0) => (k_0 === 0 ? false : isEven(k_0 - 1));
      return isEven(n);
    };
    $[0] = n;
    $[1] = t0;
  } else {
    t0 = $[1];
  }
  return t0;
}

function useFunctionDeclaredAfterUse(n) {
  const $ = _c(2);
  let result;
  if ($[0] !== n) {
    result = addOne(n);
    function addOne(k) {
      return k + 1;
    }
    $[0] = n;
    $[1] = result;
  } else {
    result = $[1];
  }
  return result;
}

function useValueDeclaredAfterCapture(n) {
  const $ = _c(2);
  let t0;
  if ($[0] !== n) {
    const getDoubled = () => doubled;
    const doubled = n * 2;
    t0 = getDoubled();
    $[0] = n;
    $[1] = t0;
  } else {
    t0 = $[1];
  }
  return t0;
}

function useValueCapturedByItsInitializer(n) {
  const $ = _c(2);
  let t0;
  if ($[0] !== n) {
    t0 = () => {
      const id = setInterval(() => clearInterval(id), n);
    };
    $[0] = n;
    $[1] = t0;
  } else {
    t0 = $[1];
  }
  return t0;
}

function Component(t0) {
  const $ = _c(8);
  const { n } = t0;
  const fib = useRecursiveFunction(n);
  const isEven = useMutuallyRecursiveFunctions(n);
  const plusOne = useFunctionDeclaredAfterUse(n);
  const doubled = useValueDeclaredAfterCapture(n);
  const startTimer = useValueCapturedByItsInitializer(n);
  let t1;
  if ($[0] !== isEven) {
    t1 = isEven();
    $[0] = isEven;
    $[1] = t1;
  } else {
    t1 = $[1];
  }
  let t2;
  if (
    $[2] !== doubled ||
    $[3] !== fib ||
    $[4] !== plusOne ||
    $[5] !== startTimer ||
    $[6] !== t1
  ) {
    t2 = (
      <Stringify
        fib={fib}
        isEven={t1}
        plusOne={plusOne}
        doubled={doubled}
        startTimer={startTimer}
      />
    );
    $[2] = doubled;
    $[3] = fib;
    $[4] = plusOne;
    $[5] = startTimer;
    $[6] = t1;
    $[7] = t2;
  } else {
    t2 = $[7];
  }
  return t2;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ n: 6 }],
  sequentialRenders: [{ n: 6 }, { n: 6 }, { n: 7 }],
};

```
      
### Eval output
(kind: ok) <div>{"fib":8,"isEven":true,"plusOne":7,"doubled":12,"startTimer":"[[ function params=0 ]]"}</div>
<div>{"fib":8,"isEven":true,"plusOne":7,"doubled":12,"startTimer":"[[ function params=0 ]]"}</div>
<div>{"fib":13,"isEven":false,"plusOne":8,"doubled":14,"startTimer":"[[ function params=0 ]]"}</div>