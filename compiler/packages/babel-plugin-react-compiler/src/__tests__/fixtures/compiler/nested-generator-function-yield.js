function Component({onCreated, label}) {
  const handleSubmit = () =>
    run(function* () {
      const id = yield createClient(label);
      onCreated(id);
      return id;
    });
  return <button onClick={handleSubmit}>{label}</button>;
}

function run(gen) {
  return gen;
}

function createClient(label) {
  return label;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{onCreated: () => {}, label: 'Create'}],
};
