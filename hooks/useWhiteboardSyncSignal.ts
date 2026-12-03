"use client";

import { useEffect } from "react";
import { withBrowserSupabase } from "@/lib/supabase/browser";
import { WHITEBOARD_SYNC_TOPIC } from "@/lib/whiteboard/sync-signal-shared";
import { bindWhiteboardSyncSignal } from "@/lib/whiteboard/sync-signal-client";
import { requestWhiteboardRefresh, type WhiteboardPageId } from "@/lib/whiteboard-refresh";

/** One sanitized listener per open whiteboard page. No interval of its own. */
export function useWhiteboardSyncSignal(page: WhiteboardPageId) {
  useEffect(() => {
    return withBrowserSupabase((supabase) => {
      if (!supabase) return;
      const channel = supabase.channel(WHITEBOARD_SYNC_TOPIC);
      bindWhiteboardSyncSignal(
        {
          on(event, filter, callback) {
            channel.on(event, filter, callback);
          }
        },
        () => {
          requestWhiteboardRefresh(page);
        }
      );
      channel.subscribe();
      return () => {
        void supabase.removeChannel(channel);
      };
    });
  }, [page]);
}
