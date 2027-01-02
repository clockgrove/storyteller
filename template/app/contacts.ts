import { parsePhoneNumberFromString } from "libphonenumber-js";
import { find } from "linkifyjs";

interface Contact {
  start: number;
  end: number;
  href: string;
}

// Match complete candidates only. In particular, a sentence break, a second
// number or opening hours in parentheses must never extend a dial target.
const phone = /(?<![\p{L}\d+.-])(?:(?:\+?1[- ]?)?\d{3}[- ]\d{3}-[a-z]{4}(?: \(\d{4}\))?|116 ?\d{3}|\d{3}(?=\s+1[- (])|(?:\+?\d{1,3}[-. ]?)?\((?:0|\d{2,4})\)[- ]?\d+(?:[-. ]\d+)*|\+?\d+(?:[-. ]\d+)*)(?![\p{L}\d]|[-.]\w)/giu;

const date = /^(?:\d{4}[-. ](?:0?[1-9]|1[0-2])[-. ](?:0?[1-9]|[12]\d|3[01])|\d{1,2}[-. ]\d{1,2}[-. ](?:19|20)\d{2})$/;
const hours = /^(?:[01]\d|2[0-3])[0-5]\d-(?:[01]\d|2[0-3])[0-5]\d$/;

function dialString(value: string) {
  const vanity = value.match(/([a-z]{4})(?: \((\d{4})\))?$/i);
  if (!vanity) return value.replace(/[^+\d]/g, "");
  const suffix = [...vanity[1]!.toLowerCase()].map(letter =>
    "22233344455566677778889999"[letter.charCodeAt(0) - 97]).join("");
  if (vanity[2] && vanity[2] !== suffix) return "";
  return value.slice(0, vanity.index).replace(/[^+\d]/g, "") + suffix;
}

function* numbers(words: string, offset: number): Generator<Contact> {
  for (const match of words.matchAll(phone)) {
    const value = match[0];
    const before = words.slice(0, match.index);
    // Never link the parenthetical expansion alone.
    if (before.endsWith("(") && words[match.index + value.length] === ")") continue;
    if (date.test(value) || hours.test(value)) continue;
    let digits = dialString(value);
    const sms = /\b(?:text|sms)(?:\s+(?:\S+\s+)?(?:to|on|at))?\s*$/i.test(before) && !/call or text\s*$/i.test(before);
    const short = /^(?:\d{3}|116\d{3}|13\d{4})$/.test(digits) || (sms && /^\d{4,6}$/.test(digits));
    if (!short) {
      if (!/^\+?\d{7,15}$/.test(digits)) continue;
      // Without a country code, preserve the local dial string, including its trunk prefix.
      if (digits.startsWith("+")) {
        // Country metadata determines whether a parenthesized zero is part of the number.
        const number = parsePhoneNumberFromString(digits, { extract: false });
        if (!number?.isPossible()) continue;
        digits = number.number;
      }
    }
    const start = offset + match.index;
    yield { start, end: start + value.length, href: (sms ? "sms:" : "tel:") + digits };
  }
}

// Reserve whole URLs first so a numeric domain or path cannot become a phone link.
export function* contacts(words: string): Generator<Contact> {
  let cursor = 0;
  for (const link of find(words, { defaultProtocol: "https" })) {
    yield* numbers(words.slice(cursor, link.start), cursor);
    if (link.type === "url" && /^https?:\/\//i.test(link.href)) yield link;
    cursor = link.end;
  }
  yield* numbers(words.slice(cursor), cursor);
}
