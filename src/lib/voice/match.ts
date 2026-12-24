/**
 * Turns what a person said into dishes of the menu on screen. Pure functions, no browser needed.
 * The rule everywhere: when unsure, ask. A dish is chosen only if one dish fits clearly better than all
 * others. There is no spoken command to place an order or take a payment.
 */
export type VoiceDish = { id: string; name: string };
export type VoiceMatch<T extends VoiceDish> =
  | { kind: "match"; dish: T; quantity: number; remove: boolean; score: number }
  | { kind: "ask"; options: T[]; quantity: number; remove: boolean; score: number }
  | { kind: "checkout" }
  | { kind: "none"; heard: string };

const MAX_QUANTITY = 50;

// The Indian scripts share one layout: the same sound sits at the same place in each block of 128
const CONSONANTS: Record<number, string> = {
  0x15: "k", 0x16: "kh", 0x17: "g", 0x18: "gh", 0x19: "ng", 0x1a: "ch", 0x1b: "ch", 0x1c: "j", 0x1d: "jh", 0x1e: "ny",
  0x1f: "t", 0x20: "th", 0x21: "d", 0x22: "dh", 0x23: "n", 0x24: "t", 0x25: "th", 0x26: "d", 0x27: "dh", 0x28: "n",
  0x29: "n", 0x2a: "p", 0x2b: "ph", 0x2c: "b", 0x2d: "bh", 0x2e: "m", 0x2f: "y", 0x30: "r", 0x31: "r", 0x32: "l",
  0x33: "l", 0x34: "l", 0x35: "v", 0x36: "sh", 0x37: "sh", 0x38: "s", 0x39: "h",
};
const VOWELS: Record<number, string> = {
  0x05: "a", 0x06: "aa", 0x07: "i", 0x08: "ii", 0x09: "u", 0x0a: "uu", 0x0b: "ri", 0x0d: "e", 0x0e: "e", 0x0f: "e",
  0x10: "ai", 0x11: "o", 0x12: "o", 0x13: "o", 0x14: "au",
};
const SIGNS: Record<number, string> = {
  0x3e: "aa", 0x3f: "i", 0x40: "ii", 0x41: "u", 0x42: "uu", 0x43: "ri", 0x45: "e", 0x46: "e", 0x47: "e", 0x48: "ai",
  0x49: "o", 0x4a: "o", 0x4b: "o", 0x4c: "au",
};

/** Writes Tamil, Hindi, Telugu, Kannada or Malayalam text in Latin letters, roughly as it sounds. */
export function toLatin(text: string): string {
  let out = "";
  let bare = false; // a consonant whose built-in "a" is still open
  const close = () => {
    if (bare) out += "a";
    bare = false;
  };
  for (const ch of text.normalize("NFC").replace(/ஃப/g, "f")) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x900 || cp > 0xd7f) {
      // A word in Hindi ends without the built-in "a"; elsewhere it hardly matters for matching
      bare = false;
      out += ch;
      continue;
    }
    const at = cp % 0x80;
    if (CONSONANTS[at]) {
      close();
      out += CONSONANTS[at];
      bare = true;
    } else if (SIGNS[at]) {
      bare = false;
      out += SIGNS[at];
    } else if (at === 0x4d) bare = false;
    else if (VOWELS[at]) {
      close();
      out += VOWELS[at];
    } else if (at === 0x02 || at === 0x01) {
      close();
      out += "n";
    } else if (at >= 0x66 && at <= 0x6f) out += String(at - 0x66);
  }
  return out;
}

const NUMBERS: Record<string, number> = {};
const number = (value: number, words: string) => words.split(" ").forEach((w) => (NUMBERS[w] = value));
number(1, "one a an single oru onnu onru ek");
number(2, "two double couple irantu irandu rendu rentu do");
number(3, "three muunru munru moonu muunu teen tiin");
number(4, "four naanku nanku naalu nalu char chaar chaara");
number(5, "five aintu ainthu anju anchu paanch panch paancha");
number(6, "six aaru aru chhah chah cheh");
number(7, "seven eezhu eelu elu ezhu saat sat");
number(8, "eight ettu ettaa aath aathh ath");
number(9, "nine onpatu onbathu ombathu nau");
number(10, "ten pattu paththu das dasa");
number(11, "eleven");
number(12, "twelve dozen");
number(15, "fifteen");
number(20, "twenty");

const words = (s: string) => new Set(s.split(" "));
const FILLER = words(
  "add please give me i we want need would like select choose put take the some of also more plate plates piece pieces quantity qty number to for my our cart bill " +
    // Tamil and Hindi, as toLatin writes them, and as people type them
    "venum veenum veentum vendum kotunka kudunga kodunga podu pootu poodu poodunga serkavum cheerkkavum cheer inum aur bhi chahie chaahie chahiye chaahiye dena denaa do dijie diijie jodo jodie plet pileet pilet"
);
const REMOVE = words("remove delete cancel minus without niikku neekku nikku niikkavum etu edu hataao hatao hataa hatado nikaalo nikalo");
const CHECKOUT = words("pay payment checkout settle upi cash kot kitchen order place print submit confirm finish");
const JOIN = /\s*(?:,|;|&|\band\b|\bplus\b|\bthen\b|மற்றும்|और)\s*/iu;

/** Lower case, Latin letters, single spaces, no punctuation. */
export function normalize(text: string): string {
  return toLatin(text.toLowerCase().normalize("NFKC"))
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
const tokens = (text: string) => normalize(text).split(" ").filter(Boolean);
const digitForm = (t: string) => (t.length > 2 && NUMBERS[t] && !["double", "single", "couple", "dozen"].includes(t) ? String(NUMBERS[t]) : t);

/** The consonants a word is built on, so spellings that sound alike look alike. */
function skeleton(word: string): string {
  return word
    .replace(/ph/g, "f")
    .replace(/(tch|sh|ch|jh|zh|tz|zz)/g, "s")
    .replace(/[td]h/g, "t")
    .replace(/[kgb]h/g, (m) => m[0])
    .replace(/ng/g, "n")
    .replace(/x/g, "ks")
    .replace(/[cqkg]/g, "k")
    .replace(/[td]/g, "t")
    .replace(/[pbf]/g, "p")
    .replace(/[szj]/g, "s")
    .replace(/[vw]/g, "v")
    .replace(/[mn]/g, "n")
    .replace(/[aeiouyh]/g, "")
    .replace(/(.)\1+/g, "$1");
}

/** Long and short vowels written the many ways people write them: "tea", "tii" and "tee". */
const sound = (word: string) =>
  word.replace(/(ea|ee|ii|ie)/g, "i").replace(/(oo|uu)/g, "u").replace(/aa/g, "a").replace(/y$/, "i").replace(/(.)\1/g, "$1");

function similarity(a: string, b: string): number {
  if (a === b) return 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return 1 - row[b.length] / Math.max(a.length, b.length);
}

function wordScore(said: string, written: string, foreign: boolean): number {
  if (said === written) return 1;
  // Numbers and short words are either right or wrong: "65" is not "66", "veg" is not "egg"
  if (/\d/.test(said + written)) return 0;
  if (said + "s" === written || said === written + "s") return 0.98;
  if (sound(said) === sound(written)) return 0.95;
  const a = skeleton(said);
  const b = skeleton(written);
  if (a === b && a.length >= 2) return foreign ? 0.95 : Math.max(0.8, similarity(said, written));
  if (Math.min(said.length, written.length) <= 3) return 0;
  const plain = similarity(said, written);
  if (plain >= 0.75) return plain * 0.95;
  // Tamil writes p/b, t/d, k/g and s/j alike and adds vowels, so one consonant may differ
  if (foreign && Math.min(a.length, b.length) >= 3 && similarity(a, b) >= 0.75) return 0.8;
  return 0;
}

function dishScore(said: string[], name: string[], foreign: boolean): { score: number; covered: number } {
  if (!said.length || !name.length) return { score: 0, covered: 0 };
  const best = (from: string[], to: string[], flip: boolean) =>
    from.reduce((sum, a) => sum + Math.max(...to.map((b) => (flip ? wordScore(b, a, foreign) : wordScore(a, b, foreign)))), 0) / from.length;
  const covered = best(said, name, false);
  // "coca cola" and "cocacola"
  const joined = wordScore(said.join(""), name.join(""), foreign);
  if (joined > 0.9) return { score: joined, covered: 1 };
  return { score: 0.7 * covered + 0.3 * best(name, said, true), covered };
}

const MIN_COVERED = 0.75;
const CLEAR_GAP = 0.08;

function matchPhrase<T extends VoiceDish>(phrase: string, menu: T[], names: string[][], known: Set<string>): VoiceMatch<T> {
  const foreign = /[\u0900-\u0d7f]/.test(phrase);
  let said = tokens(phrase);
  const isFiller = (t: string) => FILLER.has(t) && !known.has(t);
  const remove = said.some((t) => REMOVE.has(t) && !known.has(t));
  said = said.filter((t) => !(REMOVE.has(t) && !known.has(t)));
  // A number can be the amount or part of the name ("chicken 65"), so every reading is tried
  const plain = said.filter((t) => !isFiller(t) || NUMBERS[t]);
  const readings: { said: string[]; quantity: number }[] = [{ said: plain.filter((t) => !isFiller(t)), quantity: 1 }];
  const amount = (t?: string) => (t === undefined ? 0 : /^\d{1,2}$/.test(t) ? Number(t) : NUMBERS[t] ?? 0);
  for (const [value, rest] of [
    [amount(plain[0]), plain.slice(1)],
    // "do" at the end is Hindi for "give", not two
    [plain.at(-1) === "do" ? 0 : amount(plain.at(-1)), plain.slice(0, -1)],
  ] as const) {
    if (value >= 1 && value <= MAX_QUANTITY && rest.length) readings.push({ said: rest.filter((t) => !isFiller(t)), quantity: value });
  }

  let best: { ranked: { dish: T; score: number; covered: number }[]; quantity: number } | null = null;
  for (const reading of readings) {
    if (!reading.said.length) continue;
    const digits = reading.said.map(digitForm);
    const ranked = menu
      .map((dish, i) => ({ dish, ...dishScore(digits, names[i], foreign) }))
      .filter((r) => r.covered >= MIN_COVERED)
      .sort((a, b) => b.score - a.score);
    if (ranked.length && (!best || ranked[0].score >= best.ranked[0].score)) best = { ranked, quantity: reading.quantity };
  }
  if (!best) return said.some((t) => CHECKOUT.has(t)) ? { kind: "checkout" } : { kind: "none", heard: phrase.trim() };

  const top = best.ranked[0];
  const close = best.ranked.filter((r) => top.score - r.score < CLEAR_GAP);
  const base = { quantity: best.quantity, remove, score: top.score };
  return close.length === 1 ? { kind: "match", dish: top.dish, ...base } : { kind: "ask", options: close.slice(0, 6).map((r) => r.dish), ...base };
}

const rank = (m: VoiceMatch<VoiceDish>) => (m.kind === "match" ? 2 + m.score : m.kind === "ask" ? 1 + m.score : m.kind === "checkout" ? 0.5 : 0);

/**
 * `heard` holds the recogniser's readings of one sentence, most likely first. Several dishes in one
 * sentence ("two dosa and a coffee") give several results.
 */
export function matchSpeech<T extends VoiceDish>(heard: string[], menu: T[]): VoiceMatch<T>[] {
  const names = menu.map((d) => tokens(d.name).map(digitForm));
  const known = new Set(menu.flatMap((d) => tokens(d.name)));
  let best: VoiceMatch<T>[] = [{ kind: "none", heard: heard[0]?.trim() ?? "" }];
  let bestRank = 0;
  for (const phrase of heard) {
    if (!phrase.trim()) continue;
    const whole = matchPhrase(phrase, menu, names, known);
    let result = [whole];
    const parts = phrase.split(JOIN).filter((p) => p.trim());
    if (parts.length > 1 && !(whole.kind === "match" && whole.score > 0.9)) {
      const each = parts.map((p) => matchPhrase(p, menu, names, known));
      if (each.some((m) => m.kind === "match" || m.kind === "ask")) {
        // "remove tea and coffee" removes both
        const removing = "remove" in each[0] && each[0].remove;
        result = each.map((m) => (removing && "remove" in m ? { ...m, remove: true } : m));
      }
    }
    // The least certain part decides, so a clean reading beats a half-understood one
    const score = Math.min(...result.map(rank)) - 0.001 * heard.indexOf(phrase);
    if (score > bestRank) {
      best = result;
      bestRank = score;
    }
  }
  return best;
}
