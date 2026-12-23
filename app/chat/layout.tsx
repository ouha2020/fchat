import type { ReactNode } from "react";

// Keep the same public frame through route loading, validation and the thread.
export default function ChatLayout({ children }: { children: ReactNode }) {
  return (
    <div
      className="chat-scene chat-paper-bg flex flex-col overflow-hidden"
      style={{ height: "var(--chat-viewport-height, 100dvh)" }}
    >
      {children}
    </div>
  );
}
