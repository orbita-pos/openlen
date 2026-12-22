import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@/app/globals.css";
import "@/app/[locale]/new/tokens.css";
import "./desktop.css";
import { personPrefersDark } from "@/lib/use-dark-mode";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import { loadText } from "./text";

const theme = () => document.documentElement.classList.toggle("dark", personPrefersDark());
theme();
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", theme);

const text = await loadText(navigator.language);
document.documentElement.lang = text.locale;
createRoot(document.getElementById("root")!).render(<DesktopApp agent={createClaude(text)} text={text} />);
