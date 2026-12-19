// @validateRefAccessDuringRender
import * as React from 'react';

const PolymorphicComponent = React.forwardRef(function PolymorphicComponent(
  {as, render, ...rest},
  ref
) {
  if (render) {
    const rendered = render({ref, ...rest});
    if (rendered) {
      return rendered;
    }
  }
  const Element = as || 'div';
  return <Element ref={ref} {...rest} />;
});
