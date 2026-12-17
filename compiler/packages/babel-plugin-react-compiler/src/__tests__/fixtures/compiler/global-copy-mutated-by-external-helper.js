import {useEffect} from 'react';

let i = 0;

function bump() {
  'use no memo';
  i += 1;
}

export function App() {
  useEffect(() => {
    const runNumber = i;
    console.log('effect run', runNumber);
    bump();
    return () => {
      console.log('cleanup run', runNumber);
    };
  }, []);
  return <div>OK</div>;
}

export function useSnapshot() {
  const runNumber = i;
  bump();
  return [runNumber, i];
}

export const FIXTURE_ENTRYPOINT = {
  fn: useSnapshot,
  params: [],
};
