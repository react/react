/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Data} from './TraceUpdates/index';
import type {Rect} from './utils';
import type {HostInstance} from '../types';
import type Agent from '../agent';

import {isReactNativeEnvironment} from 'react-devtools-shared/src/backend/utils';
import {getElementDimensions, getNestedBoundingClientRect} from './utils';

// This canvas is shared by the two web overlays:
// - TraceUpdates, which outlines components that rendered.
// - Highlighter, which shows the box model of the inspected element.
// Each keeps its own state here, and every change repaints both, so one
// overlay never clears or removes what the other one drew.

// Note these colors are in sync with DevTools Profiler chart colors.
const COLORS = [
  '#37afa9',
  '#63b19e',
  '#80b393',
  '#97b488',
  '#abb67d',
  '#beb771',
  '#cfb965',
  '#dfba57',
  '#efbb49',
  '#febc38',
];

// The highlight is not affected by the active Theme, because it is drawn
// in the page (outside of DevTools).
// The colors below were chosen to roughly match those used by Chrome DevTools.
const HIGHLIGHT_COLORS = {
  margin: 'rgba(255, 155, 0, 0.3)',
  border: 'rgba(255, 200, 50, 0.3)',
  padding: 'rgba(77, 200, 0, 0.3)',
  content: 'rgba(120, 170, 210, 0.7)',
};

const TIP_FONT =
  'bold 12px "SFMono-Regular", Consolas, "Liberation Mono", Menlo, Courier, monospace';
const TIP_PADDING_X = 5;
const TIP_HEIGHT = 20;
const TIP_SEPARATOR_GAP = 8;

type Box = {top: number, left: number, width: number, height: number};

type BoxModel = {
  margin: Box,
  border: Box,
  padding: Box,
  content: Box,
};

type Highlight = {
  boxModels: Array<BoxModel>,
  name: string,
  outerBox: Box,
};

type GroupItem = {
  rect: Rect,
  color: string,
  displayName: string | null,
  count: number,
};

export type {GroupItem};

let canvas: HTMLCanvasElement | null = null;
let traceUpdateGroups: Array<Array<GroupItem>> = [];
let highlight: Highlight | null = null;

function getTargetWindow(): any {
  // Rects are measured relative to this window, so the canvas lives in it too.
  return window.__REACT_DEVTOOLS_TARGET_WINDOW__ || window;
}

function drawNative(nodeToData: Map<HostInstance, Data>, agent: Agent) {
  const nodesToDraw = [];
  iterateNodes(nodeToData, ({color, node}) => {
    nodesToDraw.push({node, color});
  });

  agent.emit('drawTraceUpdates', nodesToDraw);

  const mergedNodes = groupAndSortNodes(nodeToData);
  agent.emit('drawGroupedTraceUpdatesWithNames', mergedNodes);
}

function drawWeb(nodeToData: Map<HostInstance, Data>) {
  traceUpdateGroups = groupAndSortNodes(nodeToData);
  render();
}

function render(): void {
  if (traceUpdateGroups.length === 0 && highlight === null) {
    if (canvas !== null && canvas.matches(':popover-open')) {
      // $FlowFixMe[prop-missing]: Flow doesn't recognize Popover API
      // $FlowFixMe[incompatible-use]: Flow doesn't recognize Popover API
      canvas.hidePopover();
    }
    return;
  }

  if (canvas === null) {
    initialize();
  }
  const canvasFlow: HTMLCanvasElement = canvas as any as HTMLCanvasElement;

  const targetWindow = getTargetWindow();
  const dpr = targetWindow.devicePixelRatio || 1;
  const viewportWidth = targetWindow.innerWidth;
  const viewportHeight = targetWindow.innerHeight;
  canvasFlow.width = viewportWidth * dpr;
  canvasFlow.height = viewportHeight * dpr;
  canvasFlow.style.width = `${viewportWidth}px`;
  canvasFlow.style.height = `${viewportHeight}px`;

  const context = canvasFlow.getContext('2d');
  context.scale(dpr, dpr);

  context.clearRect(0, 0, viewportWidth, viewportHeight);

  // Draw the highlight's box model below the trace update outlines,
  // and its tooltip above everything else.
  if (highlight !== null) {
    highlight.boxModels.forEach(boxModel => drawBoxModel(context, boxModel));
  }

  traceUpdateGroups.forEach(group => {
    drawGroupBorders(context, group);
    drawGroupLabel(context, group);
  });

  if (highlight !== null) {
    drawHighlightTip(context, highlight, {
      top: 0,
      left: 0,
      width: viewportWidth,
      height: viewportHeight,
    });
  }

  // $FlowFixMe[incompatible-use]: Flow doesn't recognize Popover API
  if (canvasFlow.matches(':popover-open')) {
    // Hide and show again, so the canvas moves to the top of the top layer.
    // $FlowFixMe[prop-missing]: Flow doesn't recognize Popover API
    // $FlowFixMe[incompatible-use]: Flow doesn't recognize Popover API
    canvasFlow.hidePopover();
  }
  // $FlowFixMe[prop-missing]: Flow doesn't recognize Popover API
  // $FlowFixMe[incompatible-use]: Flow doesn't recognize Popover API
  canvasFlow.showPopover();
}

export function groupAndSortNodes(
  nodeToData: Map<HostInstance, Data>,
): Array<Array<GroupItem>> {
  const positionGroups: Map<string, Array<GroupItem>> = new Map();

  iterateNodes(nodeToData, ({rect, color, displayName, count}) => {
    if (!rect) return;
    const key = `${rect.left},${rect.top}`;
    if (!positionGroups.has(key)) positionGroups.set(key, []);
    positionGroups.get(key)?.push({rect, color, displayName, count});
  });

  return Array.from(positionGroups.values()).sort((groupA, groupB) => {
    const maxCountA = Math.max(...groupA.map(item => item.count));
    const maxCountB = Math.max(...groupB.map(item => item.count));
    return maxCountA - maxCountB;
  });
}

function drawGroupBorders(
  context: CanvasRenderingContext2D,
  group: Array<GroupItem>,
) {
  group.forEach(({color, rect}) => {
    context.beginPath();
    context.strokeStyle = color;
    context.rect(rect.left, rect.top, rect.width - 1, rect.height - 1);
    context.stroke();
  });
}

function drawGroupLabel(
  context: CanvasRenderingContext2D,
  group: Array<GroupItem>,
) {
  const mergedName = group
    .map(({displayName, count}) =>
      displayName ? `${displayName}${count > 1 ? ` x${count}` : ''}` : '',
    )
    .filter(Boolean)
    .join(', ');

  if (mergedName) {
    drawLabel(context, group[0].rect, mergedName, group[0].color);
  }
}

export function draw(nodeToData: Map<HostInstance, Data>, agent: Agent): void {
  return isReactNativeEnvironment()
    ? drawNative(nodeToData, agent)
    : drawWeb(nodeToData);
}

type DataWithColorAndNode = {
  ...Data,
  color: string,
  node: HostInstance,
};

function iterateNodes(
  nodeToData: Map<HostInstance, Data>,
  execute: (data: DataWithColorAndNode) => void,
) {
  nodeToData.forEach((data, node) => {
    const colorIndex = Math.min(COLORS.length - 1, data.count - 1);
    const color = COLORS[colorIndex];
    execute({
      color,
      node,
      count: data.count,
      displayName: data.displayName,
      expirationTime: data.expirationTime,
      lastMeasuredAt: data.lastMeasuredAt,
      rect: data.rect,
    });
  });
}

function drawLabel(
  context: CanvasRenderingContext2D,
  rect: Rect,
  text: string,
  color: string,
): void {
  const {left, top} = rect;
  context.font = '10px monospace';
  context.textBaseline = 'middle';
  context.textAlign = 'center';

  const padding = 2;
  const textHeight = 14;

  const metrics = context.measureText(text);
  const backgroundWidth = metrics.width + padding * 2;
  const backgroundHeight = textHeight;
  const labelX = left;
  const labelY = top - backgroundHeight;

  context.fillStyle = color;
  context.fillRect(labelX, labelY, backgroundWidth, backgroundHeight);

  context.fillStyle = '#000000';
  context.fillText(
    text,
    labelX + backgroundWidth / 2,
    labelY + backgroundHeight / 2,
  );
}

function destroyNative(agent: Agent) {
  agent.emit('disableTraceUpdates');
}

function destroyWeb() {
  traceUpdateGroups = [];
  if (highlight !== null) {
    // The highlight is still shown, so keep the canvas and repaint without
    // the trace updates.
    render();
    return;
  }
  removeCanvas();
}

export function destroy(agent: Agent): void {
  return isReactNativeEnvironment() ? destroyNative(agent) : destroyWeb();
}

export function showHighlight(
  elements: $ReadOnlyArray<HTMLElement>,
  name: string,
): void {
  const targetWindow = getTargetWindow();

  const boxModels: Array<BoxModel> = [];
  const outer = {
    top: Number.POSITIVE_INFINITY,
    right: Number.NEGATIVE_INFINITY,
    bottom: Number.NEGATIVE_INFINITY,
    left: Number.POSITIVE_INFINITY,
  };

  elements.forEach(element => {
    const box = getNestedBoundingClientRect(element, targetWindow);
    const dims = getElementDimensions(element);

    outer.top = Math.min(outer.top, box.top - dims.marginTop);
    outer.right = Math.max(
      outer.right,
      box.left + box.width + dims.marginRight,
    );
    outer.bottom = Math.max(
      outer.bottom,
      box.top + box.height + dims.marginBottom,
    );
    outer.left = Math.min(outer.left, box.left - dims.marginLeft);

    boxModels.push(measureBoxModel(box, dims));
  });

  if (boxModels.length === 0) {
    hideHighlight();
    return;
  }

  highlight = {
    boxModels,
    name,
    outerBox: {
      top: outer.top,
      left: outer.left,
      width: outer.right - outer.left,
      height: outer.bottom - outer.top,
    },
  };
  render();
}

export function hideHighlight(): void {
  if (highlight === null) {
    return;
  }
  highlight = null;
  if (traceUpdateGroups.length === 0) {
    removeCanvas();
  } else {
    render();
  }
}

function measureBoxModel(
  box: Rect,
  dims: ReturnType<typeof getElementDimensions>,
): BoxModel {
  // Negative margins are not drawn, like the CSS border widths they used to be.
  const marginTop = Math.max(dims.marginTop, 0);
  const marginRight = Math.max(dims.marginRight, 0);
  const marginBottom = Math.max(dims.marginBottom, 0);
  const marginLeft = Math.max(dims.marginLeft, 0);

  const border = {
    top: box.top,
    left: box.left,
    width: box.width,
    height: box.height,
  };
  const margin = {
    top: border.top - marginTop,
    left: border.left - marginLeft,
    width: border.width + marginLeft + marginRight,
    height: border.height + marginTop + marginBottom,
  };
  const padding = shrinkBox(
    border,
    dims.borderTop,
    dims.borderRight,
    dims.borderBottom,
    dims.borderLeft,
  );
  const content = shrinkBox(
    padding,
    dims.paddingTop,
    dims.paddingRight,
    dims.paddingBottom,
    dims.paddingLeft,
  );

  return {margin, border, padding, content};
}

function shrinkBox(
  box: Box,
  top: number,
  right: number,
  bottom: number,
  left: number,
): Box {
  return {
    top: box.top + top,
    left: box.left + left,
    width: Math.max(box.width - left - right, 0),
    height: Math.max(box.height - top - bottom, 0),
  };
}

function drawBoxModel(context: CanvasRenderingContext2D, boxModel: BoxModel) {
  // Each band is a ring between its box and the next box inside it,
  // so the translucent colors don't stack on top of each other.
  fillRing(context, boxModel.margin, boxModel.border, HIGHLIGHT_COLORS.margin);
  fillRing(context, boxModel.border, boxModel.padding, HIGHLIGHT_COLORS.border);
  fillRing(
    context,
    boxModel.padding,
    boxModel.content,
    HIGHLIGHT_COLORS.padding,
  );

  const {content} = boxModel;
  context.fillStyle = HIGHLIGHT_COLORS.content;
  context.fillRect(content.left, content.top, content.width, content.height);
}

function fillRing(
  context: CanvasRenderingContext2D,
  outer: Box,
  inner: Box,
  color: string,
) {
  context.beginPath();
  context.rect(outer.left, outer.top, outer.width, outer.height);
  context.rect(inner.left, inner.top, inner.width, inner.height);
  context.fillStyle = color;
  context.fill('evenodd');
}

function drawHighlightTip(
  context: CanvasRenderingContext2D,
  {name, outerBox}: Highlight,
  bounds: Box,
) {
  const sizeText =
    Math.round(outerBox.width) + 'px × ' + Math.round(outerBox.height) + 'px';

  context.font = TIP_FONT;
  context.textBaseline = 'middle';
  context.textAlign = 'left';

  const nameWidth = context.measureText(name).width;
  const sizeWidth = context.measureText(sizeText).width;
  const tipWidth =
    TIP_PADDING_X +
    nameWidth +
    TIP_SEPARATOR_GAP * 2 +
    sizeWidth +
    TIP_PADDING_X;

  const {top, left} = findTipPos(outerBox, bounds, {
    width: tipWidth,
    height: TIP_HEIGHT,
  });
  const textY = top + TIP_HEIGHT / 2;

  context.fillStyle = '#333740';
  context.beginPath();
  // $FlowFixMe[method-unbinding]
  if (typeof context.roundRect === 'function') {
    context.roundRect(left, top, tipWidth, TIP_HEIGHT, 2);
  } else {
    context.rect(left, top, tipWidth, TIP_HEIGHT);
  }
  context.fill();

  const nameX = left + TIP_PADDING_X;
  context.fillStyle = '#ee78e6';
  context.fillText(name, nameX, textY);

  const separatorX = nameX + nameWidth + TIP_SEPARATOR_GAP;
  context.strokeStyle = '#aaaaaa';
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(separatorX + 0.5, top + 3);
  context.lineTo(separatorX + 0.5, top + TIP_HEIGHT - 3);
  context.stroke();

  context.fillStyle = '#d7d7d7';
  context.fillText(sizeText, separatorX + TIP_SEPARATOR_GAP, textY);
}

// Keeps the tooltip next to the highlighted box and inside the viewport.
function findTipPos(
  dims: Box,
  bounds: Box,
  tipSize: {height: number, width: number},
): {top: number, left: number} {
  const tipHeight = Math.max(tipSize.height, 20);
  const tipWidth = Math.max(tipSize.width, 60);
  const margin = 5;

  let top: number;
  if (dims.top + dims.height + tipHeight <= bounds.top + bounds.height) {
    if (dims.top + dims.height < bounds.top + 0) {
      top = bounds.top + margin;
    } else {
      top = dims.top + dims.height + margin;
    }
  } else if (dims.top - tipHeight <= bounds.top + bounds.height) {
    if (dims.top - tipHeight - margin < bounds.top + margin) {
      top = bounds.top + margin;
    } else {
      top = dims.top - tipHeight - margin;
    }
  } else {
    top = bounds.top + bounds.height - tipHeight - margin;
  }

  let left = dims.left + margin;
  if (dims.left < bounds.left) {
    left = bounds.left + margin;
  }
  if (dims.left + tipWidth > bounds.left + bounds.width) {
    left = bounds.left + bounds.width - tipWidth - margin;
  }

  return {top, left};
}

function initialize(): void {
  const doc = getTargetWindow().document;
  canvas = doc.createElement('canvas');
  canvas.setAttribute('popover', 'manual');

  // Popovers get a default border, margin and padding from the browser.
  // Reset them, or the drawing is offset from the page.
  // $FlowFixMe[incompatible-use]: Flow doesn't recognize Popover API
  canvas.style.cssText = `
    xx-background-color: red;
    xx-opacity: 0.5;
    bottom: 0;
    left: 0;
    pointer-events: none;
    position: fixed;
    right: 0;
    top: 0;
    background-color: transparent;
    outline: none;
    box-shadow: none;
    border: none;
    margin: 0;
    padding: 0;
  `;

  const root = doc.documentElement;
  root.insertBefore(canvas, root.firstChild);
}

function removeCanvas() {
  if (canvas !== null) {
    if (canvas.matches(':popover-open')) {
      // $FlowFixMe[prop-missing]: Flow doesn't recognize Popover API
      // $FlowFixMe[incompatible-use]: Flow doesn't recognize Popover API
      canvas.hidePopover();
    }

    // $FlowFixMe[incompatible-use]: Flow doesn't recognize Popover API and loses canvas nullability tracking
    if (canvas.parentNode != null) {
      // $FlowFixMe[incompatible-type]: Flow doesn't track that canvas is non-null here
      canvas.parentNode.removeChild(canvas);
    }
    canvas = null;
  }
}
