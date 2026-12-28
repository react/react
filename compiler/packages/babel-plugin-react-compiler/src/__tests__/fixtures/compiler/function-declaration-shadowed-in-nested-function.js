function Component({name}) {
  function format(value) {
    function format() {
      const format = value + '!';
      return format;
    }
    return format();
  }
  return <div>{format(name)}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{name: 'a'}],
  sequentialRenders: [{name: 'a'}, {name: 'a'}, {name: 'b'}],
};
