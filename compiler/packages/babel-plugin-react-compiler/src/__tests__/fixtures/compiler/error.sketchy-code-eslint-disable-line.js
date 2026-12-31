// @validateExhaustiveMemoizationDependencies:false
function Component(props) {
  if (props.cond) {
    const x = useFoo(); /* eslint-disable-line react-hooks/rules-of-hooks */
    return <div>{x}</div>;
  }
  return null;
}
