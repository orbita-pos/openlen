"use client";

// WHAT IS WRITTEN AND NOT SENT, in Len's and the assistants' chats: kept in this browser, one entry per chat, and back in
// its box when the chat opens again (another chat, another page of the site, a reload). Nothing sends it. It goes when
// it is sent or emptied, when the person signs out, and by itself after a month. A text with a key in it is never
// written down. A local host keeps its own (`desktop/src/boxes.ts`).
import { useEffect, useRef } from "react";

import { findSecretsInText } from "@/lib/apps/env/secret-patterns";
import type { MentionRef } from "@/lib/mentions/types";
import type { AttachedFile } from "@/lib/projects/chat-files";

import type { AttachedImage } from "./use-agent-chat";

export interface Unsent {
  readonly draft: string;
  readonly files: readonly AttachedFile[];
  readonly images: readonly AttachedImage[];
  readonly mentions: readonly MentionRef[];
}

const PREFIX = "openlen:unsent:";
const MONTH = 30 * 24 * 60 * 60 * 1000;
export const MAX_KEPT = 40;
const MAX_SIZE = 100_000;

/** `owner`: the project, or the assistant. A chat that hasn't begun has no id: there is one per owner. */
const keyOf = (owner: string, chat: string | null) => `${PREFIX}${owner}:${chat ?? "new"}`;
/** Only what the server already has: a picture still in memory can't come back. */
const kept = (f: { readonly url: string }) => !/^(data|blob):/i.test(f.url);
const isList = (v: unknown): v is readonly { readonly url: string }[] => Array.isArray(v) && v.every((x) => typeof (x as { url?: unknown } | null)?.url === "string");

function keys(): string[] {
  return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k): k is string => k?.startsWith(PREFIX) ?? false);
}
const atOf = (key: string): number => {
  try {
    return Number((JSON.parse(localStorage.getItem(key) ?? "") as { at?: unknown }).at) || 0;
  } catch {
    return 0;
  }
};

export function readUnsent(owner: string, chat: string | null): Unsent | null {
  try {
    const its = JSON.parse(localStorage.getItem(keyOf(owner, chat)) ?? "null") as (Partial<Unsent> & { at?: number }) | null;
    if (!its || typeof its.draft !== "string" || !isList(its.files) || !isList(its.images) || Date.now() - (its.at ?? 0) > MONTH) return null;
    return { draft: its.draft, files: its.files, images: its.images, mentions: Array.isArray(its.mentions) ? its.mentions : [] };
  } catch {
    return null;
  }
}

/** What the panel itself puts in the box of a chat it is about to open, whatever the browser keeps. */
const handed = new Map<string, Unsent>();
export const handOver = (owner: string, chat: string, its: Unsent): void => void handed.set(keyOf(owner, chat), its);

/** Null: it was sent, or it was emptied. */
export function keepUnsent(owner: string, chat: string | null, its: Unsent | null): void {
  try {
    const key = keyOf(owner, chat);
    const what = its && { ...its, files: its.files.filter(kept), images: its.images.filter(kept) };
    const said = what && (what.draft.trim() || what.files.length > 0 || what.images.length > 0) && findSecretsInText(what.draft).length === 0 ? JSON.stringify({ ...what, at: Date.now() }) : null;
    if (said === null || said.length > MAX_SIZE) return localStorage.removeItem(key);
    if (localStorage.getItem(key) === null) {
      const byAge = keys().map((k) => ({ k, at: atOf(k) })).sort((a, b) => b.at - a.at);
      for (const [i, { k, at }] of byAge.entries()) if (i >= MAX_KEPT - 1 || Date.now() - at > MONTH) localStorage.removeItem(k);
    }
    localStorage.setItem(key, said);
  } catch {
    /* a browser that keeps nothing: it is as it was */
  }
}

/** The person signed out: what they were writing isn't for whoever comes next. */
export function forgetUnsent(): void {
  try {
    for (const k of keys()) localStorage.removeItem(k);
  } catch {
    /* there is nothing to forget */
  }
}

/** Puts back what this chat had and keeps what its box holds from then on. `owner` null: not kept here. */
export function useUnsent(owner: string | null, chat: string | null, box: Unsent, putBack: (its: Unsent) => void): void {
  const put = useRef(putBack);
  put.current = putBack;
  const mounted = useRef(chat);
  const ready = useRef(false);
  useEffect(() => {
    if (owner === null) return;
    const its = handed.get(keyOf(owner, mounted.current)) ?? readUnsent(owner, mounted.current);
    if (its) put.current(its);
  }, [owner]);
  const { draft, files, images, mentions } = box;
  useEffect(() => {
    if (owner === null) return;
    // The first time, the box is empty because what was left isn't in it yet.
    if (!ready.current) {
      ready.current = true;
      return;
    }
    // The chat that hadn't begun has its id now: what it kept without one goes with it.
    if (mounted.current !== chat) {
      keepUnsent(owner, mounted.current, null);
      mounted.current = chat;
    }
    if (draft.trim() || files.length > 0 || images.length > 0) handed.delete(keyOf(owner, chat));
    keepUnsent(owner, chat, { draft, files, images, mentions });
  }, [owner, chat, draft, files, images, mentions]);
}
