/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

export type TypeOfMode = number;

export const NoMode = /*                         */ 0b0000000;
// TODO: Remove ConcurrentMode by reading from the root tag instead
export const ConcurrentMode = /*                 */ 0b0000001;
export const ProfileMode = /*                    */ 0b0000010;
//export const DebugTracingMode = /*             */ 0b0000100; // Removed
export const StrictLegacyMode = /*               */ 0b0001000;
export const StrictEffectsMode = /*              */ 0b0010000;
// Keep track of if we're in a SuspenseyImages eligible subtree.
// TODO: Remove this when enableSuspenseyImages ship where it's always on.
export const SuspenseyImagesMode = /*            */ 0b0100000;

// Unlike the ones above, these aren't passed on to the children.
//
// This fiber only has the children that have work. The others are in the
// permanent fiber. See ReactFiberPermanentTree.
export const PartialChildrenMode = /*            */ 0b1000000;
// There's a ViewTransition somewhere below. It's not reset if that unmounts.
export const HasViewTransitionMode = /*         */ 0b10000000;
// It's an element that can't be updated without a fiber, because of something in
// it. See ReactFiberDirectUpdates.
export const NeedsFiberMode = /*               */ 0b100000000;
// The same, but only for the next time it's compared. Either an element around it
// was compared already, so what's in it doesn't have to be compared again, or
// something in it was added, removed or moved the last time.
export const NeedsFiberOnceMode = /*          */ 0b1000000000;
// It's only in the list because another child was added, removed or moved. There's
// nothing to do for this one, so it isn't visited.
export const UnchangedMode = /*               */ 0b10000000000;
export const ModesOfOneFiber: TypeOfMode =
  PartialChildrenMode |
  HasViewTransitionMode |
  NeedsFiberMode |
  NeedsFiberOnceMode |
  UnchangedMode;
