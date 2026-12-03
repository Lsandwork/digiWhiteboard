/**
 * Stable entry point for display refresh.
 *
 * `oakley/whiteboard-sync` should call `requestWhiteboardRefresh` when a
 * sanitized change signal arrives. That runs the one poller already mounted
 * for the open staff or lobby page (status fetch + display sync). This module
 * does not subscribe to Realtime and does not add a second timer.
 */
export { requestWhiteboardRefresh, type WhiteboardPageId } from "@/lib/page-poller";
