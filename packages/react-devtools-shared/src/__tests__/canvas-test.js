/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

describe('views/canvas', () => {
  let canvasModule;
  let Highlighter;
  let context;
  let agent;

  function createContext() {
    return {
      scale: jest.fn(),
      clearRect: jest.fn(),
      beginPath: jest.fn(),
      rect: jest.fn(),
      roundRect: jest.fn(),
      fill: jest.fn(),
      fillRect: jest.fn(),
      stroke: jest.fn(),
      moveTo: jest.fn(),
      lineTo: jest.fn(),
      fillText: jest.fn(),
      measureText: jest.fn((text: string) => ({width: text.length * 7})),
    };
  }

  function drawnText(): Array<string> {
    return context.fillText.mock.calls.map(call => call[0]);
  }

  function getCanvas(): HTMLCanvasElement | null {
    return document.querySelector('canvas');
  }

  function createElement(style: string, rect: Object): HTMLElement {
    const element = document.createElement('div');
    element.setAttribute(
      'style',
      'margin: 0px; border: 0px solid black; padding: 0px; ' + style,
    );
    element.getBoundingClientRect = () => ({
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
    });
    document.body.appendChild(element);
    return element;
  }

  function traceUpdate(displayName: string) {
    return new Map([
      [
        {},
        {
          count: 1,
          expirationTime: 0,
          lastMeasuredAt: 0,
          rect: {left: 0, top: 20, width: 50, height: 50},
          displayName,
        },
      ],
    ]);
  }

  beforeEach(() => {
    jest.resetModules();

    context = createContext();
    jest
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(() => context);

    // jsdom doesn't implement the Popover API.
    const matches = Element.prototype.matches;
    jest
      .spyOn(Element.prototype, 'matches')
      .mockImplementation(function (selector) {
        return selector === ':popover-open'
          ? this.__popoverOpen === true
          : matches.call(this, selector);
      });
    (HTMLElement.prototype: any).showPopover = function () {
      this.__popoverOpen = true;
    };
    (HTMLElement.prototype: any).hidePopover = function () {
      this.__popoverOpen = false;
    };

    agent = {
      emit: jest.fn(),
      getComponentNameForHostInstance: jest.fn(() => 'App'),
    };

    canvasModule = require('react-devtools-shared/src/backend/views/canvas');
    Highlighter = require('react-devtools-shared/src/backend/views/Highlighter/Highlighter');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete (HTMLElement.prototype: any).showPopover;
    delete (HTMLElement.prototype: any).hidePopover;
    document.documentElement.querySelectorAll('canvas').forEach(canvas => {
      canvas.remove();
    });
    document.body.innerHTML = '';
  });

  it('keeps the trace updates when the highlight is hidden', () => {
    const element = createElement('', {top: 0, left: 0, width: 10, height: 10});

    canvasModule.draw(traceUpdate('Counter'), agent);
    canvasModule.showHighlight([element], 'div');
    expect(drawnText()).toEqual(
      expect.arrayContaining(['Counter', 'div', '10px × 10px']),
    );

    context.fillText.mockClear();
    canvasModule.hideHighlight();

    expect(getCanvas()).not.toBe(null);
    expect(drawnText()).toEqual(['Counter']);
  });

  it('keeps the highlight when trace updates are turned off', () => {
    const element = createElement('', {top: 0, left: 0, width: 10, height: 10});

    canvasModule.showHighlight([element], 'div');
    canvasModule.draw(traceUpdate('Counter'), agent);

    context.fillText.mockClear();
    canvasModule.destroy(agent);

    expect(getCanvas()).not.toBe(null);
    expect(drawnText()).toEqual(['div', '10px × 10px']);
  });

  it('removes the canvas once nothing is shown', () => {
    const element = createElement('', {top: 0, left: 0, width: 10, height: 10});

    canvasModule.showHighlight([element], 'div');
    canvasModule.draw(traceUpdate('Counter'), agent);
    expect(getCanvas()).not.toBe(null);

    canvasModule.destroy(agent);
    canvasModule.hideHighlight();
    expect(getCanvas()).toBe(null);
  });

  it('resets the default popover margin and padding on the canvas', () => {
    const element = createElement('', {top: 0, left: 0, width: 10, height: 10});

    canvasModule.showHighlight([element], 'div');

    // Browsers give popovers padding and margin, which would offset the
    // drawing from the page. jsdom doesn't, so check the inline reset.
    const canvas = getCanvas();
    expect(canvas).not.toBe(null);
    expect(canvas?.style.padding).toMatch(/^0(px)?$/);
    expect(canvas?.style.margin).toMatch(/^0(px)?$/);
  });

  it('draws margin, border and padding as rings around the content', () => {
    const element = createElement(
      'margin: 10px; border: 2px solid black; padding: 5px;',
      {top: 100, left: 100, width: 50, height: 40},
    );

    canvasModule.showHighlight([element], 'div');

    expect(
      context.fill.mock.calls.filter(call => call[0] === 'evenodd'),
    ).toHaveLength(3);
    // Margin ring: the margin box, minus the border box.
    expect(context.rect.mock.calls.slice(0, 2)).toEqual([
      [90, 90, 70, 60],
      [100, 100, 50, 40],
    ]);
    // Content: the border box, minus the border and the padding.
    expect(context.fillRect).toHaveBeenCalledWith(107, 107, 36, 26);
    expect(drawnText()).toEqual(['div', '70px × 60px']);
  });

  it('names the owner of the highlighted element in the tooltip', () => {
    const text = document.createTextNode('text');
    const element = createElement('', {top: 0, left: 0, width: 10, height: 10});

    Highlighter.showOverlay([text, element], null, agent, false);

    expect(agent.getComponentNameForHostInstance).toHaveBeenCalledWith(element);
    expect(drawnText()).toEqual(['div (in App)', '10px × 10px']);
  });

  it('uses the component name when one is given', () => {
    const element = createElement('', {top: 0, left: 0, width: 10, height: 10});

    Highlighter.showOverlay([element], 'Button', agent, false);

    expect(drawnText()).toEqual(['Button', '10px × 10px']);
  });
});
