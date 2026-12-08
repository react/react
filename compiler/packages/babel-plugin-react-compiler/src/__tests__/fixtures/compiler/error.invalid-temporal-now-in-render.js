// @validateNoImpureFunctionsInRender

import {useMemo} from 'react';

function Component() {
  const instant = Temporal.Now.instant();
  const zoned = Temporal.Now.zonedDateTimeISO();
  const plainDateTime = Temporal.Now.plainDateTimeISO();
  const plainDate = Temporal.Now.plainDateISO();
  const plainTime = Temporal.Now.plainTimeISO();
  const tz = Temporal.Now.timeZoneId();
  const memoized = useMemo(() => Temporal.Now.instant(), []);
  return (
    <Foo
      instant={instant}
      zoned={zoned}
      plainDateTime={plainDateTime}
      plainDate={plainDate}
      plainTime={plainTime}
      tz={tz}
      memoized={memoized}
    />
  );
}
