import type { LenLink, SignedIn } from "./len";
import { keep, kept } from "./models";

const [OFF, TOLD] = ["len:folder-off", "len:folder-told"];

/** Len in a folder: what it needs of the person's OpenLen, besides what every agent does. */
export interface FolderLen {
  /** Hears whether there are no credits left. */
  onBroke(listener: (broke: boolean) => void): () => void;
  /** OpenLen's plans, in the browser. */
  plans(): Promise<void>;
  /** Whether the person hasn't been told where what it reads goes. */
  untold(): boolean;
  understood(): void;
}

/** OpenLen said, the last time, that this person can't use it. */
export const wasOff = () => kept<boolean>(OFF, (v) => v === true) !== null;
export const keepOff = (off: boolean) => keep(OFF, off);
export const untold = () => kept<boolean>(TOLD, (v) => v === true) === null;
export const understood = () => keep(TOLD, true);

/** Comes back once they have signed in to OpenLen in their browser. Rejects with a code. */
export function signInToOpenLen(link: LenLink, locale: string): Promise<void> {
  return new Promise((yes, no) => {
    let [begun, over] = [false, false];
    let leave = () => {};
    const end = (then: () => void) => {
      if (over) return;
      over = true;
      leave();
      then();
    };
    const stop = link.onState((state: SignedIn) => {
      if (state === "in") end(yes);
      else if (state === "waiting") begun = true;
      // Before that it is what there was.
      else if (begun) end(() => no(state === "out" ? "cancelled" : "signInFailed"));
    });
    leave = stop;
    if (over) return stop();
    link.signIn(locale).catch((code: unknown) => end(() => no(code)));
  });
}
