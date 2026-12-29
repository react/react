import {useState} from 'react';

class Provider {
  static create() {
    return 'initial';
  }

  static createCounter() {
    return {count: 0};
  }

  static increment(obj, amount) {
    obj.count += amount;
    return obj.count;
  }
}

// The class binding is constant but the method is not. Reusing the object
// across state changes would accumulate mutations from previous renders.
Provider.create = Provider.createCounter;

function Component() {
  const obj = Provider.create();
  const [amount] = useState(1);
  return <div>{Provider.increment(obj, amount)}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
