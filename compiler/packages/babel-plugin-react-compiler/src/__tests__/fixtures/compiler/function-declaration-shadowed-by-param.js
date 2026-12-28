function Component({name}) {
  function greeting(greeting) {
    return 'Hello ' + greeting;
  }
  return <div>{greeting(name)}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{name: 'a'}],
  sequentialRenders: [{name: 'a'}, {name: 'a'}, {name: 'b'}],
};
