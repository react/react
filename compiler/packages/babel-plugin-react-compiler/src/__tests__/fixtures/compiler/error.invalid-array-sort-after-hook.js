import {useIdentity} from 'shared-runtime';

function Component(props) {
  const items = [props.a, props.b, props.c];
  useIdentity(items);
  items.sort((a, b) => a - b);
  return items;
}
