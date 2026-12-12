import { describe, expect, it } from "vitest";
import {
  CHAT_WIDTH_DEFAULT,
  CHAT_WIDTH_MAX,
  CHAT_WIDTH_TIGHT_MIN,
  MIN_CANVAS_FOR_DOCKED_CHATS,
  MIN_CANVAS_WIDTH,
  WORKSPACE_RAIL_WIDTH,
  computeWorkspaceChatLayout,
} from "./use-chat-version";
import { CHATS_SIDEBAR_WIDTH } from "./chat-sessions-list";

describe("computeWorkspaceChatLayout", () => {
  it("docks Chats beside Chat on wide monitors while keeping >= 640px for the canvas", () => {
    for (const vw of [1440, 1920]) {
      const m = computeWorkspaceChatLayout({
        viewportWidth: vw,
        preferredChatWidth: CHAT_WIDTH_DEFAULT,
        chatsOpen: true,
        chatsSidebarWidth: CHATS_SIDEBAR_WIDTH,
        fillWidth: false,
        isMobile: false,
      });
      expect(m.chatsOverlay).toBe(false);
      expect(m.chatWidth).toBe(CHAT_WIDTH_DEFAULT);
      expect(m.panelWidth).toBe(CHAT_WIDTH_DEFAULT + CHATS_SIDEBAR_WIDTH);
      expect(vw - WORKSPACE_RAIL_WIDTH - m.panelWidth).toBeGreaterThanOrEqual(MIN_CANVAS_FOR_DOCKED_CHATS);
    }
  });

  it("switches Chats to overlay drawer on standard 1280px laptops so the canvas stays wide", () => {
    const m = computeWorkspaceChatLayout({
      viewportWidth: 1280,
      preferredChatWidth: CHAT_WIDTH_DEFAULT,
      chatsOpen: true,
      chatsSidebarWidth: CHATS_SIDEBAR_WIDTH,
      fillWidth: false,
      isMobile: false,
    });
    expect(m.chatsOverlay).toBe(true);
    expect(m.chatWidth).toBe(CHAT_WIDTH_DEFAULT);
    // Overlay never adds 240px to the docked panel width
    expect(m.panelWidth).toBe(CHAT_WIDTH_DEFAULT);
    expect(1280 - WORKSPACE_RAIL_WIDTH - m.panelWidth).toBe(832);
  });

  it("switches Chats to overlay when the user stretches the chat wide on a 1440px screen", () => {
    const m = computeWorkspaceChatLayout({
      viewportWidth: 1440,
      preferredChatWidth: 600,
      chatsOpen: true,
      chatsSidebarWidth: CHATS_SIDEBAR_WIDTH,
      fillWidth: false,
      isMobile: false,
    });
    expect(m.chatsOverlay).toBe(true);
    expect(m.panelWidth).toBe(600);
    expect(1440 - WORKSPACE_RAIL_WIDTH - m.panelWidth).toBe(792);
  });

  it("caps chat width on narrow split-screen desktop windows to protect MIN_CANVAS_WIDTH", () => {
    const m900 = computeWorkspaceChatLayout({
      viewportWidth: 900,
      preferredChatWidth: CHAT_WIDTH_MAX,
      chatsOpen: true,
      chatsSidebarWidth: CHATS_SIDEBAR_WIDTH,
      fillWidth: false,
      isMobile: false,
    });
    expect(m900.chatsOverlay).toBe(true);
    expect(m900.chatWidth).toBe(m900.maxChatWidth);
    expect(900 - WORKSPACE_RAIL_WIDTH - m900.panelWidth).toBeGreaterThanOrEqual(MIN_CANVAS_WIDTH);

    // Very narrow desktop window (780px) floors chat cleanly at CHAT_WIDTH_TIGHT_MIN
    const m780 = computeWorkspaceChatLayout({
      viewportWidth: 780,
      preferredChatWidth: 500,
      chatsOpen: true,
      chatsSidebarWidth: CHATS_SIDEBAR_WIDTH,
      fillWidth: false,
      isMobile: false,
    });
    expect(m780.chatsOverlay).toBe(true);
    expect(m780.chatWidth).toBe(CHAT_WIDTH_TIGHT_MIN);
    expect(780 - WORKSPACE_RAIL_WIDTH - m780.panelWidth).toBe(452);
  });

  it("keeps Chats docked when fillWidth is true (no canvas beside the chat)", () => {
    const m = computeWorkspaceChatLayout({
      viewportWidth: 1100,
      preferredChatWidth: CHAT_WIDTH_DEFAULT,
      chatsOpen: true,
      chatsSidebarWidth: CHATS_SIDEBAR_WIDTH,
      fillWidth: true,
      isMobile: false,
    });
    expect(m.chatsOverlay).toBe(false);
    expect(m.panelWidth).toBe(CHAT_WIDTH_DEFAULT + CHATS_SIDEBAR_WIDTH);
  });

  it("always overlays Chats on mobile", () => {
    const m = computeWorkspaceChatLayout({
      viewportWidth: 390,
      preferredChatWidth: CHAT_WIDTH_DEFAULT,
      chatsOpen: true,
      chatsSidebarWidth: CHATS_SIDEBAR_WIDTH,
      fillWidth: true,
      isMobile: true,
    });
    expect(m.chatsOverlay).toBe(true);
  });
});
