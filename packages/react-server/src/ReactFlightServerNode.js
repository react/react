/** @flow */

import type {Request} from './ReactFlightServer';
import {startWork as startWorkImpl} from './ReactFlightServer';
import events from 'events';

export function startWork(request: Request): void {
  try {
    (events as any).setMaxListeners(0, request.cacheController.signal);
  } catch {}
  startWorkImpl(request);
}
