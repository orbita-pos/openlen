// WHETHER THE OWNER GAVE THIS ADDRESS in what they wrote earlier in the conversation. A long conversation holds many
// words, so only whole words in a row make a name: «Café Luna», «cafe-luna» and «cafe-luna.openlen.app» all give
// `cafe-luna`; «cafetería» doesn't give `cafe`.

function wordsOf(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** `texts`: one per message, so a name is never put together from two of them. */
export function ownerSaidAddress(address: string, texts: readonly string[]): boolean {
  const wanted = wordsOf(address).join("");
  if (!wanted) return false;
  return texts.some((text) => {
    const words = wordsOf(text);
    return words.some((_, start) => {
      let joined = "";
      for (let i = start; i < words.length && joined.length < wanted.length; i++) joined += words[i];
      return joined === wanted;
    });
  });
}
