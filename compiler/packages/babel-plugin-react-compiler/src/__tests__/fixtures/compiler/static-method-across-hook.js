import {useState} from 'react';

class DataProvider {
  static getConstantValue() {
    return 'something';
  }

  static createResult(value, first, second) {
    return {value, first, second};
  }
}

// The primitive cannot be mutated by createResult. The two calls can be
// memoized separately without making either hook conditional.
function Component() {
  const [first] = useState(1);
  const constant = DataProvider.getConstantValue();
  const [second] = useState(2);
  const result = DataProvider.createResult(constant, first, second);
  return <div>{result.value + result.first + result.second}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
