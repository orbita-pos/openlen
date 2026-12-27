import type { Call } from "./folders";

/** One that the person has with an agent out of this app. By its name there, and Rust knows where it is. */
export interface OutsideChat {
  readonly session: string;
  readonly folder: string;
  readonly title: string;
  readonly updated: number;
  /** Its folder isn't there any more. */
  readonly gone: boolean;
  /** There is already a copy of it here. */
  readonly brought: boolean;
}

/** The chats of the last days that aren't of this app: `runs/bring.rs`. Nothing is sent. */
export interface Outside {
  /** Rejects with a code. */
  list(): Promise<readonly OutsideChat[]>;
  /** Makes a copy here and gives its name. Rejects with a code. */
  bring(session: string): Promise<string>;
}

export const createOutside = (call: Call): Outside => ({
  list: () => call("list_outside"),
  async bring(session) {
    const id = crypto.randomUUID();
    await call("bring_chat", { session, id });
    return id;
  },
});
