// @validateExhaustiveEffectDependencies:"all"
import {useEffect} from 'react';

function useTimer(n) {
  // ok - id is captured by its own initializer, but is local to the effect
  useEffect(() => {
    const id = setInterval(() => clearInterval(id), n);
    return () => clearInterval(id);
  }, [n]);
}

function useRecursiveFunction(n) {
  // ok - countDown calls itself, but is local to the effect
  useEffect(() => {
    function countDown(k) {
      if (k > 0) {
        log(k);
        countDown(k - 1);
      }
    }
    countDown(n);
  }, [n]);
}
