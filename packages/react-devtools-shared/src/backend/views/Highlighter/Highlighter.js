/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type Agent from 'react-devtools-shared/src/backend/agent';
import type {HostInstance} from '../../types';

import {isReactNativeEnvironment} from 'react-devtools-shared/src/backend/utils';

import {hideHighlight, showHighlight} from '../canvas';

const SHOW_DURATION = 2000;

let timeoutID: TimeoutID | null = null;

function hideOverlayNative(agent: Agent): void {
  agent.emit('hideNativeHighlight');
}

function hideOverlayWeb(): void {
  timeoutID = null;

  hideHighlight();
}

export function hideOverlay(agent: Agent): void {
  return isReactNativeEnvironment()
    ? hideOverlayNative(agent)
    : hideOverlayWeb();
}

function showOverlayNative(
  elements: $ReadOnlyArray<HostInstance>,
  agent: Agent,
): void {
  agent.emit('showNativeHighlight', elements);
}

function showOverlayWeb(
  nodes: $ReadOnlyArray<HTMLElement | Text>,
  componentName: string | null,
  agent: Agent,
  hideAfterTimeout: boolean,
): void {
  if (timeoutID !== null) {
    clearTimeout(timeoutID);
  }

  // We can't get the size of text nodes or comment nodes. React as of v15
  // heavily uses comment nodes to delimit text.
  // TODO: We actually can measure text nodes. We should.
  const elements: $ReadOnlyArray<HTMLElement> = nodes.filter(
    node => node.nodeType === Node.ELEMENT_NODE,
  ) as any;

  if (elements.length === 0) {
    hideHighlight();
  } else {
    let name = componentName;
    if (!name) {
      const element = elements[0];
      name = element.nodeName.toLowerCase();

      const ownerName = agent.getComponentNameForHostInstance(element);
      if (ownerName) {
        name += ' (in ' + ownerName + ')';
      }
    }

    showHighlight(elements, name);
  }

  if (hideAfterTimeout) {
    timeoutID = setTimeout(() => hideOverlay(agent), SHOW_DURATION);
  }
}

export function showOverlay(
  elements: $ReadOnlyArray<HostInstance>,
  componentName: string | null,
  agent: Agent,
  hideAfterTimeout: boolean,
): void {
  return isReactNativeEnvironment()
    ? showOverlayNative(elements, agent)
    : showOverlayWeb(
        elements as $ReadOnlyArray<any>,
        componentName,
        agent,
        hideAfterTimeout,
      );
}
