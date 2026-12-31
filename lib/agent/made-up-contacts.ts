// lib/agent/made-up-contacts.ts — the phone or the email nobody gave.
//
// Seen in the customers' exam (20–31/12): «salon website» came back with hello@<their name>.com, an address that may be
// somebody else's. The visitor writes there and the owner never knows. `datos-inventados` watches prices, claims and
// reviews; `enlaces-inventados`, social accounts and WhatsApp; this one, what a visitor dials or writes to.
//
// Like its sisters it warns and never refuses, and it asks where the value comes from, not whether it exists. When in
// doubt it says nothing: a digit run only counts as a phone when it is written as one.

import { textoLeible } from "@/lib/agent/datos-inventados";

export interface MadeUpContact {
  readonly kind: "phone" | "email";
  /** As the page has it. */
  readonly text: string;
  /** Nobody can take it for real (name@example.com, 555 000 0000). Fine in a draft, not on a published page. */
  readonly example: boolean;
}

interface Args {
  readonly antes: string;
  readonly despues: string;
  readonly fuentes: readonly (string | null | undefined)[];
  /** A source file and not a page: only its `tel:` and `mailto:` links count. The rest is demo data, tests and fonts. */
  readonly linksOnly?: boolean;
}

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/giu;
/** «+52 33 1234 5678», «(33) 1234-5678». */
const WRITTEN_AS_PHONE = /(?:\+\s?\d|\(\d{2,4}\)\s?\d)(?:[\s().-]{0,2}\d){6,13}/g;
/** «Tel. 33 1234 5678»: without a + or an area code in brackets, the word before it says what it is. */
const AFTER_ITS_WORD =
  /(?:\btel(?:[eé]fono|efone|efon|ephone|\b)|\bphone|\bcall(?:\s+us)?|\bll[aá]m\p{L}*|\bm[oó]vil|\bcelular|\bwhats\s?app|тел\p{L}*|☎|📞)[\s:.·-]{0,4}(\d(?:[\s().-]{0,2}\d){6,13})/giu;
const TEL_LINK = /\bhref\s*=\s*["']tel:([^"']+)["']/gi;
const MAIL_LINK = /\bhref\s*=\s*["']mailto:([^"'?]+)/gi;

const digitsOf = (s: string) => s.replace(/\D/g, "");

/** A number nobody has: a run of one digit, 1234567 or 9876543, the 555-01xx kept for fiction, the 555 area code. */
const examplePhone = (digits: string) => /(\d)\1{5}|1234567|9876543|55501\d\d$|^1?555\d{7}$/.test(digits);
/** The names kept for examples (RFC 2606), and the ones people write to mean «yours goes here». */
const exampleEmail = (email: string) =>
  /(?:@|\.)(?:example|ejemplo|exemplo|esempio|exemple|beispiel|voorbeeld)\.[a-z.]+$|\.(?:example|test|invalid|localhost|local|demo)$|@(?:correo|email|mail|domain|dominio|company|empresa|azienda|yourdomain|tudominio|yourcompany|tuempresa|tunegocio)\.[a-z.]+$/i.test(email);

function phonesOf(html: string, readable: string): string[] {
  return [
    ...[...html.matchAll(TEL_LINK)].map((m) => m[1]!),
    ...[...readable.matchAll(WRITTEN_AS_PHONE)].map((m) => m[0]),
    ...[...readable.matchAll(AFTER_ITS_WORD)].map((m) => m[1]!),
  ]
    .map((s) => s.trim())
    .filter((s) => digitsOf(s).length >= 7 && digitsOf(s).length <= 15);
}

const emailsOf = (html: string, readable: string): string[] => [
  ...[...html.matchAll(MAIL_LINK)].flatMap((m) => m[1]!.match(EMAIL) ?? []),
  ...(readable.match(EMAIL) ?? []),
];

/** Every number in a source, whole. */
const numbersIn = (text: string): string[] =>
  [...text.matchAll(/\+?\(?\d(?:[\s().-]{0,2}\d){6,}/g)].map((m) => digitsOf(m[0]));

export function madeUpContacts({ antes, despues, fuentes, linksOnly }: Args): MadeUpContact[] {
  const readable = linksOnly ? "" : textoLeible(despues);
  const given = [antes, ...fuentes].filter((t): t is string => typeof t === "string" && t.length > 0);
  const text = given.join("\n").toLowerCase();
  const numbers = given.flatMap(numbersIn);
  const out = new Map<string, MadeUpContact>();

  for (const phone of phonesOf(despues, readable)) {
    const digits = digitsOf(phone);
    // With or without the country in front it is the same number: a guessed prefix is `prefijo-inventado`'s.
    if (numbers.some((n) => n.endsWith(digits) || digits.endsWith(n))) continue;
    // The link and its text are one phone, also when only one of them has the country.
    const seen = [...out.keys()].some((k) => k.startsWith("p:") && (k.endsWith(digits) || digits.endsWith(k.slice(2))));
    if (!seen) out.set(`p:${digits}`, { kind: "phone", text: phone, example: examplePhone(digits) });
  }
  for (const email of emailsOf(despues, readable)) {
    const key = email.toLowerCase();
    if (text.includes(key) || out.has(`e:${key}`)) continue;
    out.set(`e:${key}`, { kind: "email", text: email, example: exampleEmail(email) });
  }
  return [...out.values()];
}
