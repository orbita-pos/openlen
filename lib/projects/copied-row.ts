// THE TURNS A CHAT TAKES WITH IT. A chat that goes on from another begins with copies of its rows, and a row's id is
// also what its changes are kept under (`projectTurnChanges.turnId`). So a copy carries the id it came from,
// `<8 hex>.<id>`: its «Deshacer», and going back to before it, find the same changes from either chat.
import { randomBytes } from "node:crypto";

const COPY = /^[0-9a-f]{8}\.(?=.)/;

export const newCopyMark = (): string => randomBytes(4).toString("hex");
export const copiedRowId = (mark: string, id: string): string => `${mark}.${originalRowId(id)}`;
/** The id its changes are kept under: a row that isn't a copy has its own. */
export const originalRowId = (id: string): string => id.replace(COPY, "");
/** The same, inside Postgres. */
export const ORIGINAL_ROW_ID_SQL = "^[0-9a-f]{8}[.]";
