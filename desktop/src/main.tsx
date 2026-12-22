import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@/app/globals.css";
import "@/app/[locale]/new/tokens.css";
import "./desktop.css";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import { bridgeFetch, createLen } from "./len";
import { createFiles } from "./files";
import { aboutChatGPT, loadText } from "./text";
import { followTheme } from "./themes";
import { nativeWindow } from "./native-window";

followTheme();
window.fetch = bridgeFetch(window.fetch.bind(window));

const text = await loadText(navigator.language);
document.documentElement.lang = text.locale;
const files = createFiles();
const [claude, chatgpt] = [createClaude(text, files), createClaude(aboutChatGPT(text), files, "codex")];
createRoot(document.getElementById("root")!).render(<DesktopApp agent={claude} chatgpt={chatgpt} text={text} native={nativeWindow} len={createLen()} />);
