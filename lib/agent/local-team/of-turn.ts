// Which agents of the person's computer a turn of Len has: the ones its window sent with the owner's own message, or —
// in the turn that tells Len a result — the launching turn's, from the server's own row. No other turn has any: nobody
// is in front of that computer.
//
// Pure.
import { localTeamEnabled, teamFrom, type TurnTeam } from "./enabled";

export function teamOfTurn(o: {
  readonly body: unknown;
  readonly userId: string;
  /** The turn's chat row. */
  readonly rowId: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly isMember: boolean;
  readonly assistant: boolean;
  /** The row goes to this project's own chat (not a Len Watch copy's parent). */
  readonly ownChat: boolean;
  readonly subagentsOn: boolean;
  /** A person sent it: not a round, a thread, an email nor a turn the server started. */
  readonly byPerson: boolean;
  readonly fromServer?: TurnTeam;
}): TurnTeam | null {
  if (o.isMember || o.assistant || !o.ownChat || !o.subagentsOn || !localTeamEnabled(o.userId, o.env)) return null;
  if (!o.byPerson) return o.fromServer ?? null;
  return teamFrom((o.body as { team?: unknown } | null)?.team, o.rowId);
}
