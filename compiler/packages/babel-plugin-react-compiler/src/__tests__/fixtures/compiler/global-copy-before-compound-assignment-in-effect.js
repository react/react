import {useEffect} from 'react';

let i = 0;

export function App() {
  useEffect(() => {
    const runNumber = i;
    console.log('effect run', runNumber);
    i += 1;
    return () => {
      console.log('cleanup run', runNumber);
    };
  }, []);
  return <div>OK</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: App,
  params: [{}],
};
