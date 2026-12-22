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
import { aboutChatGPT, aboutGemini, loadText } from "./text";
import { followTheme } from "./themes";
import { nativeWindow } from "./native-window";

followTheme();
window.fetch = bridgeFetch(window.fetch.bind(window));

const text = await loadText(navigator.language);
document.documentElement.lang = text.locale;
const files = createFiles();
const claude = createClaude(text, files);
const chatgpt = createClaude(aboutChatGPT(text), files, "codex");
const gemini = createClaude(aboutGemini(text), files, "gemini");
createRoot(document.getElementById("root")!).render(<DesktopApp agent={claude} chatgpt={chatgpt} gemini={gemini} text={text} native={nativeWindow} len={createLen()} />);
