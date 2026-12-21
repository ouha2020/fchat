"use client";

import { clearMessageCacheForSession } from "@/lib/messageCache";
import {
  forceRefreshMessages,
  loadCachedMessagesForSession,
  mergeRealtimeMessage,
  mergeRealtimeMessages,
  noteMessageCacheOpen,
  syncMessages,
} from "@/lib/messageSync";
import {
  deleteMessage,
  getMessageById,
  getMessagesByIds,
  getUnreadCount,
  listMessagesBefore,
  markMessagesDelivered,
  markMessagesRead,
  sendMessage,
  uploadChatAudio,
  uploadChatImage,
} from "@/lib/messageService";

export {
  clearMessageCacheForSession,
  deleteMessage,
  forceRefreshMessages,
  getMessageById,
  getMessagesByIds,
  getUnreadCount,
  listMessagesBefore,
  loadCachedMessagesForSession,
  markMessagesDelivered,
  markMessagesRead,
  mergeRealtimeMessage,
  mergeRealtimeMessages,
  noteMessageCacheOpen,
  sendMessage,
  syncMessages,
  uploadChatAudio,
  uploadChatImage,
};
