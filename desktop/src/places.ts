import type { Where } from "./folders";
import { keep, kept } from "./models";

/** `branches.rs`'s Place: what goes with a chat's first message. */
export interface Place {
  /** Absent: the one the folder is on. */
  readonly branch?: string;
  readonly copy: boolean;
}
/** `branches.rs`'s Named. */
export interface Branch {
  readonly name: string;
  /** Open in another folder: git doesn't open it twice. */
  readonly elsewhere: boolean;
}

/** Why a first message wasn't sent, when it is about where it would work. */
export const PLACE_CODES: ReadonlySet<string> = new Set(["noGit", "notChosen", "branchGone", "branchElsewhere", "branchBusy", "looseCommits", "changesInTheWay", "notSwitched", "folderNotThere", "copiesElsewhere", "notCopied"]);

/** The folders where the last new chat was put in a copy. */
const COPIES = "len:copies";
const MOST = 100;
/** By chat, whoever answers it: given to another agent before it begins, it takes it along. */
const chosen = new Map<string, { readonly folder: string; readonly branch?: string; readonly copy?: boolean }>();
const copied = () => kept<string[]>(COPIES, Array.isArray) ?? [];

/** What that chat will begin with. Null: there is nothing to choose. What was chosen for a folder doesn't go to another. */
export function placeOf(chat: string, where: Where | undefined): Place | null {
  if (!where?.choosable || where.begun) return null;
  const its = chosen.get(chat);
  const { branch, copy } = its?.folder === where.folder ? its : {};
  return { copy: copy ?? copied().includes(where.folder), ...(branch === undefined ? {} : { branch }) };
}

export function choosePlace(chat: string, where: Where, { branch, copy }: Place) {
  chosen.set(chat, { folder: where.folder, copy, ...(branch === undefined || branch === where.branch ? {} : { branch }) });
  const others = copied().filter((f) => f !== where.folder);
  keep(COPIES, copy ? [where.folder, ...others].slice(0, MOST) : others);
}

/** To be kept while the app is closed. */
export const chosenOf = (chat: string) => chosen.get(chat);
export const putPlace = (chat: string, place: NonNullable<ReturnType<typeof chosenOf>>) => void chosen.set(chat, place);

export const forgetPlace = (chat: string) => void chosen.delete(chat);
