/** The model that turns a voice note into text: the chat's notes and the ones sent on Telegram. */
export const modeloDeNotas = () => process.env.OPENLEN_VOZ_NOTA_MODELO?.trim() || "gpt-4o-mini-transcribe";
/** ~2 min of opus at 32 kbps are ~0.5 MB. */
export const MAX_BYTES_DE_NOTA = 3 * 1024 * 1024;
