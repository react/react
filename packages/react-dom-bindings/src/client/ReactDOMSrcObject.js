/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

export function setMediaElementSrcObject(
  domElement: Element,
  tag: string,
  value: any,
): boolean {
  if (tag !== 'video' && tag !== 'audio') {
    return false;
  }

  const mediaElement = domElement as any as HTMLMediaElement;
  if (!('srcObject' in mediaElement)) {
    return false;
  }

  try {
    mediaElement.srcObject = value;
    domElement.removeAttribute('src');
    return true;
  } catch (x) {
    return false;
  }
}

export function setSrcObject(domElement: Element, tag: string, value: any) {
  // We optimistically create the URL regardless of object type. This lets us
  // support cross-realms and any type that the browser supports like new types.
  let url: string;
  try {
    url = URL.createObjectURL(value as any);
  } catch (x) {
    // Modern browsers don't create object URLs for MediaStreams. Try the native
    // media element source property before falling back to string coercion.
    if (setMediaElementSrcObject(domElement, tag, value)) {
      return;
    }
    throw x;
  }
  const loadEvent = tag === 'img' ? 'load' : 'loadstart';
  const cleanUp = () => {
    // Once the object has started loading, then it's already collected by the
    // browser and it won't refer to it by the URL anymore so we can now revoke it.
    URL.revokeObjectURL(url);
    domElement.removeEventListener(loadEvent, cleanUp);
    domElement.removeEventListener('error', cleanUp);
  };
  domElement.addEventListener(loadEvent, cleanUp);
  domElement.addEventListener('error', cleanUp);
  domElement.setAttribute('src', url);
}
