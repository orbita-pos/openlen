import { setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { auth } from "@/auth";
import { esDuenoDelProyecto } from "@/lib/voz/dueno";
import { PantallaDeLlamada } from "@/components/llamada/pantalla-de-llamada";
// Las tarjetas del chat (borrador y publicar) pintan con los tokens del
// workspace; /new los carga igual, desde su page.tsx.
import "../new/tokens.css";

// Hablar con Len por voz. Protegida en el middleware; esto es la segunda puerta,
// la que además comprueba que el proyecto es tuyo.
export default async function LlamadaPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ project?: string | string[]; chat?: string | string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { project, chat } = await searchParams;
  const projectId = typeof project === "string" ? project : "";
  // The chat the call was opened from (spec local 2026-11-28-varios-chats-como-claude-code); the turn checks it's yours.
  const conversationId = typeof chat === "string" && chat ? chat.slice(0, 100) : null;
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) redirect({ href: `/login?next=${encodeURIComponent(`/llamada?project=${projectId}`)}`, locale });
  if (!projectId || !(await esDuenoDelProyecto(projectId, userId!))) redirect({ href: "/new?view=projects", locale });
  return <PantallaDeLlamada projectId={projectId} idioma={locale} conversationId={conversationId} />;
}
