let count = 0;

export function increment() {
  'use no memo';
  count = count + 1;
}

function Component() {
  const snapshot = count;
  const onClick = () => {
    console.log(snapshot);
  };
  return <button onClick={onClick} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [],
  isComponent: true,
};
