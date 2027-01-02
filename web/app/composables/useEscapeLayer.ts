/** True while a modal layer above the carrier record owns the Escape key.
 *
 *  The record panel and the page both close the record on Escape. Native
 *  dialogs, the side list, DeskDex and the filing, shipper, history, bulk,
 *  shared-group, load-budget and QCMobile sheets are drawn above that record.
 *  Escape must dismiss the top layer only, so each handler asks this first and
 *  leaves the record open underneath.
 *
 *  The record panel carries aria-modal itself, so it is excluded. The mobile
 *  navigation drawer stays in the DOM while closed and marks itself with
 *  aria-hidden, so it counts only while it is actually open.
 */
const OVERLAY_SELECTOR = [
  'dialog[open]',
  '.side-list-root',
  '[role="dialog"][aria-modal="true"]:not(.record-panel):not([aria-hidden="true"])'
].join(', ')

export function topLayerOwnsEscape(doc: Document | undefined = typeof document === 'undefined' ? undefined : document): boolean {
  return Boolean(doc?.querySelector(OVERLAY_SELECTOR))
}
