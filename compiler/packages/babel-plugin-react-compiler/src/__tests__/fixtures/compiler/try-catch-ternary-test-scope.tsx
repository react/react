import {useState} from 'react';

export function Repro() {
  const [raw] = useState<string | undefined>(undefined);
  const v = (() => {
    try {
      return {raw} ? raw : undefined;
    } catch {}
    return undefined;
  })();
  return <div>{v}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Repro,
  params: [],
};
