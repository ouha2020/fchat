"use client";

import { useState } from "react";
import { useResolvedMedia } from "@/lib/mediaClient";
import AudioBubble from "./AudioBubble";
import type { BubbleProps } from "./ChatMessage";

export default function ChatVoicePlayer({ message, session, mediaActive, isMine, highlighted }:
  Pick<BubbleProps, "message" | "session" | "mediaActive" | "isMine" | "highlighted">) {
  const [audioRefreshKey, setAudioRefreshKey] = useState(0);
  const audioMedia = useResolvedMedia(session, message.audio_url, {
    messageId: message.id,
    refreshKey: audioRefreshKey,
    forceRefresh: audioRefreshKey > 0,
    enabled: mediaActive,
  });
  return (
    <AudioBubble
      messageId={message.id}
      nearViewport={mediaActive}
      url={audioMedia.url}
      durationMs={message.audio_duration_ms}
      isMine={isMine}
      highlighted={highlighted}
      loadFailed={audioMedia.status === "error"}
      onPlaybackError={() => setAudioRefreshKey((key) => key + 1)}
    />
  );
}
