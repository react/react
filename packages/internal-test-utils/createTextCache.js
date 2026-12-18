/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as Scheduler from 'scheduler/unstable_mock';

// Simple async text cache for Suspense tests. Call resolveText or rejectText
// before rendering to resolve an entry without suspending.
export function createTextCache(
  format = (event, text) => `${event}! [${text}]`,
) {
  const records = new Map();

  function readText(text) {
    let record = records.get(text);
    if (record === undefined) {
      const pings = [];
      record = {
        status: 'pending',
        pings,
        value: {
          then(resolve) {
            if (record.status === 'pending') {
              pings.push(resolve);
            } else {
              Promise.resolve().then(() => resolve(record.value));
            }
          },
        },
      };
      records.set(text, record);
    }
    if (record.status === 'resolved') {
      return text;
    }
    Scheduler.log(
      format(record.status === 'pending' ? 'Suspend' : 'Error', text),
    );
    throw record.value;
  }

  function settle(text, status, value) {
    const record = records.get(text);
    if (record === undefined) {
      records.set(text, {status, value});
    } else if (record.status === 'pending') {
      record.status = status;
      record.value = value;
      record.pings.forEach(ping => ping());
    }
  }

  return {
    readText,
    resolveText(text) {
      settle(text, 'resolved', text);
    },
    rejectText(text, error) {
      settle(text, 'rejected', error);
    },
  };
}
