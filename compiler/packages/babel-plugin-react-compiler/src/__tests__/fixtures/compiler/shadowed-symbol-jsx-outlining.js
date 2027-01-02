// @enableJsxOutlining
function Component({arr}) {
  return (
    <div>
      {arr.map(i => (
        <Item key={i} Symbol={i}>
          <Child />
        </Item>
      ))}
    </div>
  );
}

function Item(props) {
  return (
    <b>
      {props.Symbol}
      {props.children}
    </b>
  );
}

function Child() {
  return <i>child</i>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{arr: [1, 2]}],
};
