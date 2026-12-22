"use client";

import type { LocalSession } from "./authLocal";
import { getSupabase } from "./supabaseClient";
import type { AssistantActionCard } from "@/types/assistant";

export async function listAssistantActionCards(
  session: LocalSession,
): Promise<AssistantActionCard[]> {
  const sb = getSupabase();
  const { data, error } = await sb.rpc("list_assistant_action_cards_for_member", {
    p_member_id: session.member_id,
    p_member_token: session.member_token,
  });
  if (error) throw error;
  return ((data ?? []) as AssistantActionCard[]).map(normalizeAssistantCard);
}

function normalizeAssistantCard(card: AssistantActionCard): AssistantActionCard {
  return {
    ...card,
    card_message_id: card.card_message_id ?? null,
    source_message_id: card.source_message_id ?? null,
    target_message_id: card.target_message_id ?? null,
    summary: card.summary ?? null,
    payload: card.payload ?? {},
    result_schedule_item_id: card.result_schedule_item_id ?? null,
    result_important_notification_id:
      card.result_important_notification_id ?? null,
    result_message_id: card.result_message_id ?? null,
    confirmed_at: card.confirmed_at ?? null,
    confirmed_by_member_id: card.confirmed_by_member_id ?? null,
    cancelled_at: card.cancelled_at ?? null,
    cancelled_by_member_id: card.cancelled_by_member_id ?? null,
  };
}
