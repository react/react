// These globals have the names that the compiler would choose for the cache import
// and for the first outlined function.
globalThis._c = value => `user ${value}`;
globalThis._temp = ({children}) => <i>{children}</i>;

const title = _c('title');

function Label({text}) {
  return <b onClick={() => {}}>{text}</b>;
}

function Component({text}) {
  return (
    <div title={title}>
      <Label text={text} />
      <_temp>{_c(text)}</_temp>
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{text: 'hi'}],
};
