import * as React from 'react';

export const A = ({label, flag}) => {
  const ref = React.useRef(null);
  if (flag) {
    return <div ref={ref}>{renderLabel()}</div>;
  } else {
    return <p>{renderLabel()}</p>;
  }
  function renderLabel() {
    return <span>{label}</span>;
  }
};
