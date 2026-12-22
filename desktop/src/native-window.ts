import { getCurrentWindow, UserAttentionType } from "@tauri-apps/api/window";
import type { NativeWindow } from "./title-bar";

export const nativeWindow: NativeWindow = {
  minimize: () => getCurrentWindow().minimize(),
  toggleMaximize: () => getCurrentWindow().toggleMaximize(),
  isMaximized: () => getCurrentWindow().isMaximized(),
  close: () => getCurrentWindow().close(),
};

/** In the taskbar, when the person is somewhere else. */
export function wantPerson() {
  if (!document.hasFocus()) void getCurrentWindow().requestUserAttention(UserAttentionType.Informational).catch(() => {});
}
