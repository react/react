// @outputMode:"ssr"
import {useState} from 'react';

function Component({type, value}) {
  // Storing a function on an object during render keeps it: render may call it later
  const [error, setError] = useState('');
  const checks = {fallback: () => setError('unknown field')};
  checks.email = text => {
    if (!text) {
      setError('required');
    }
  };
  const validate = checks[type] ?? checks.fallback;
  if (!error) {
    validate(value);
  }
  return <b>{error || 'ok'}</b>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{type: 'email', value: 'x@y'}],
};
