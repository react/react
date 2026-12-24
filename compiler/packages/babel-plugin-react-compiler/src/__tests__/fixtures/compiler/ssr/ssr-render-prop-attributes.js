// @outputMode:"ssr"
import {useState} from 'react';

function List({items, renderItem}) {
  return <ul>{items.map(renderItem)}</ul>;
}

function Slot({children}) {
  return <div>{children(false)}</div>;
}

function Component({items}) {
  // A component may call any prop that is not an event handler during render
  const [count, setCount] = useState(0);
  const renderItem = item => {
    if (item === 'never') {
      setCount(1);
    }
    return <li key={item}>{item}</li>;
  };
  const draw = flag => {
    if (flag) {
      setCount(1);
    }
    return count;
  };
  return (
    <>
      <List items={items} renderItem={renderItem} />
      <Slot children={draw} />
    </>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: ['a', 'b']}],
};
