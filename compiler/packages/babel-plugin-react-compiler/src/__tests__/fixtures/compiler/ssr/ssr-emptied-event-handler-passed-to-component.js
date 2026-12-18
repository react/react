// @outputMode:"ssr"
import {useState} from 'react';

function Button({onClick, children}) {
  return <button disabled={!onClick}>{children}</button>;
}

function Component() {
  // The handler is emptied rather than removed, so Button renders as it would on the client
  const [saved, setSaved] = useState(false);
  return (
    <Button onClick={() => setSaved(true)}>{saved ? 'Saved' : 'Save'}</Button>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
