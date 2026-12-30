import { flushNotePush as deliverNotes } from "@/supabase/functions/_shared/note-push";
import { getSupabaseAdmin } from "../supabaseAdmin";
import { getWebPush, isGonePushError, toWebPushSubscription, WEB_PUSH_DELIVERY_OPTIONS } from "../webPushServer";

export { notePayload } from "@/supabase/functions/_shared/note-push";
export { supportedPushURL } from "@/supabase/functions/_shared/push-endpoint.js";

export async function flushNotePush(trigger?: { noteId: string; actorId: string }) {
  return deliverNotes(getSupabaseAdmin(), {
    isGonePushError,
    send: (sub, payload) => getWebPush().sendNotification(
      toWebPushSubscription(sub), payload, WEB_PUSH_DELIVERY_OPTIONS,
    ),
  }, trigger);
}
