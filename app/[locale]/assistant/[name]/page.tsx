// THE ASSISTANT'S PLACE (spec local 2026-11-06-asistente-propio, §4.6.2): /<locale>/assistant/<name>. The word is
// English in every locale, like /projects; the name is the assistant's slug. Private: the session decides whose — two
// people with their own «Lucía» share the address and each sees theirs. Someone else's, or none, is a 404.
import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { AssistantHome } from "@/components/workspace-v2/assistant/assistant-home";
import { permanentRedirect, redirect } from "@/i18n/navigation";
import { firstMessageOf } from "@/lib/assistants/agent-file";
import { findFallbackChat, getChat } from "@/lib/agent-chats/store";
import { assistantsEnabled } from "@/lib/assistants/enabled";
import { slugFromParam } from "@/lib/assistants/names";
import { assistantByOldSlug, assistantBySlug } from "@/lib/assistants/store";
import { assistantView } from "@/lib/assistants/view";
import { onPageState } from "@/lib/assistants/visitor/on-page";
import { assistantOnPage } from "@/lib/assistants/visitor/store";
import { getProject } from "@/lib/projects";
import { getChatMessages } from "@/lib/projects/chat";
import { publishedHost } from "@/lib/publish/base-host";
import { agentsEnabled } from "@/lib/space/enabled";
import { isSpaceData } from "@/lib/space/types";
import "@/app/[locale]/new/tokens.css";

export const dynamic = "force-dynamic";

/** Her place's browser tab: her name (delivery 1's walk: it read the site's generic English title). Only for her person;
 *  otherwise nothing, and the page itself answers the 404 or the sign-in. */
export async function generateMetadata({ params }: { params: Promise<{ locale: string; name: string }> }) {
  if (!assistantsEnabled()) return {};
  const { name } = await params;
  const personId = (await auth())?.user?.id;
  if (!personId) return {};
  const assistant = await assistantBySlug(personId, slugFromParam(name)).catch(() => null);
  return assistant ? { title: assistant.name } : {};
}

export default async function AssistantPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; name: string }>;
  searchParams?: Promise<{ conversation?: string | string[] }>;
}) {
  if (!assistantsEnabled()) notFound();
  const { locale, name } = await params;
  const session = await auth();
  const personId = session?.user?.id;
  if (!personId) return redirect({ href: "/login", locale });
  const slug = slugFromParam(name);
  const assistant = await assistantBySlug(personId, slug);
  if (!assistant) {
    // Renamed (phase 4D, spec §6.8): her old address redirects for good to the new one. A live name wins: asked only
    // when no assistant of the person has this one now.
    const moved = await assistantByOldSlug(personId, slug);
    // Encoded: a slug of another script raw in the Location header is refused by Node (a 500); `slugFromParam` decodes
    // it on arrival.
    if (moved) return permanentRedirect({ href: `/assistant/${encodeURIComponent(moved.slug)}`, locale });
    notFound();
  }
  const project = await getProject(assistant.homeProjectId, personId);
  if (!project) notFound();
  // Her chat a person wrote in last (spec local 2026-11-28-varios-chats-como-claude-code); none yet → empty, the first
  // turn makes it.
  // A link to one of her chats (`?conversation=`, a scheduled run's email) opens that one when it is hers.
  const asked = (await searchParams)?.conversation;
  const named = typeof asked === "string" && asked ? await getChat(asked.slice(0, 100)) : null;
  const herChat =
    named && named.projectId === assistant.homeProjectId && named.assistantId === assistant.id
      ? named
      : await findFallbackChat({ projectId: assistant.homeProjectId, assistantId: assistant.id });
  const [chat, found] = await Promise.all([
    herChat ? getChatMessages(assistant.homeProjectId, { conversationId: herChat.id }) : Promise.resolve([]),
    assistantOnPage(assistant.homeProjectId).catch(() => null),
  ]);
  const state = onPageState(found, Boolean(project.data?.app));
  // An agent's first message (spec local 2026-11-19-agentes-para-todos, §6.4): its file's initialPrompt, while the
  // conversation is empty. A file that can't be read leaves the box waiting, as for any assistant.
  const startsWith = await firstMessageOf(personId, assistant.agentType ?? null, chat.length, assistant.openedAt ?? null).catch(() => null);
  return (
    <AssistantHome
      assistant={assistantView(assistant)}
      projectHtml={project.data?.html ?? ""}
      address={project.subdomain ? publishedHost(project.subdomain) : null}
      projectTitle={project.title ?? null}
      initialChat={chat}
      chatId={herChat?.id ?? null}
      onPage={state.onPage}
      needsPublish={state.needsPublish}
      nothingToKnow={state.nothingToKnow}
      startsWith={startsWith}
      inSpace={isSpaceData(project.data)}
      agents={agentsEnabled()}
      personName={session?.user?.name ?? ""}
    />
  );
}
