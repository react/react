/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

jest.mock('react-devtools-shared/src/constants', () => ({
  __PERFORMANCE_PROFILE__: true,
}));

const {
  withAsyncPerfMeasurements,
  withSyncPerfMeasurements,
} = require('react-devtools-shared/src/PerformanceLoggingUtils');

describe('PerformanceLoggingUtils', () => {
  let markSpy;
  let measureSpy;
  let clearMarksSpy;

  beforeEach(() => {
    markSpy = jest.spyOn(performance, 'mark').mockImplementation(() => {});
    measureSpy = jest
      .spyOn(performance, 'measure')
      .mockImplementation(() => {});
    clearMarksSpy = jest
      .spyOn(performance, 'clearMarks')
      .mockImplementation(() => {});
  });

  afterEach(() => {
    markSpy.mockRestore();
    measureSpy.mockRestore();
    clearMarksSpy.mockRestore();
  });

  it('cleans up performance marks when a sync callback throws', () => {
    const onComplete = jest.fn();
    expect(() =>
      withSyncPerfMeasurements(
        'syncTask',
        () => {
          throw new Error('boom');
        },
        onComplete,
      ),
    ).toThrow('boom');

    expect(markSpy).toHaveBeenCalledWith('syncTask-start');
    expect(markSpy).toHaveBeenCalledWith('syncTask-end');
    expect(measureSpy).toHaveBeenCalledWith(
      'syncTask',
      'syncTask-start',
      'syncTask-end',
    );
    expect(clearMarksSpy).toHaveBeenCalledWith('syncTask-start');
    expect(clearMarksSpy).toHaveBeenCalledWith('syncTask-end');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('cleans up performance marks when an async callback rejects', async () => {
    const onComplete = jest.fn();
    await expect(
      withAsyncPerfMeasurements(
        'asyncTask',
        async () => {
          throw new Error('boom');
        },
        onComplete,
      ),
    ).rejects.toThrow('boom');

    expect(markSpy).toHaveBeenCalledWith('asyncTask-start');
    expect(markSpy).toHaveBeenCalledWith('asyncTask-end');
    expect(measureSpy).toHaveBeenCalledWith(
      'asyncTask',
      'asyncTask-start',
      'asyncTask-end',
    );
    expect(clearMarksSpy).toHaveBeenCalledWith('asyncTask-start');
    expect(clearMarksSpy).toHaveBeenCalledWith('asyncTask-end');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});
