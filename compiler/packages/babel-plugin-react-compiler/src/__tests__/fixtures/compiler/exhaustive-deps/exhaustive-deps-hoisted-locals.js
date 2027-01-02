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
