/** The languages a person can pick for speaking and listening. One more entry adds one more language. */
export type VoiceLanguage = "en-IN" | "en-US" | "ta-IN" | "hi-IN";

type Phrases = {
  label: string;
  numbers: string[];
  selected: (name: string) => string;
  quantity: (name: string, n: string) => string;
  removed: (name: string) => string;
  soldOut: (name: string) => string;
  options: (name: string) => string;
  notInCart: (name: string) => string;
  which: (names: string[]) => string;
  notFound: string;
  checkout: string;
};

const english: Omit<Phrases, "label"> = {
  numbers: "zero one two three four five six seven eight nine ten eleven twelve".split(" "),
  selected: (name) => `${name} selected.`,
  quantity: (name, n) => `${name}, quantity ${n}.`,
  removed: (name) => `${name} removed.`,
  soldOut: (name) => `${name} is sold out.`,
  options: (name) => `Choose the options for ${name}.`,
  notInCart: (name) => `${name} is not on this bill.`,
  which: (names) => `Which one? ${names.join(", or ")}.`,
  notFound: "I did not find that on the menu.",
  checkout: "Voice only chooses dishes. Please use the buttons to finish the bill.",
};

export const VOICE_LANGUAGES: Record<VoiceLanguage, Phrases> = {
  "en-IN": { label: "English (India)", ...english },
  "en-US": { label: "English (US)", ...english },
  "ta-IN": {
    label: "தமிழ்",
    numbers: "பூஜ்யம் ஒன்று இரண்டு மூன்று நான்கு ஐந்து ஆறு ஏழு எட்டு ஒன்பது பத்து".split(" "),
    selected: (name) => `${name} தேர்வு செய்யப்பட்டது.`,
    quantity: (name, n) => `${name}, எண்ணிக்கை ${n}.`,
    removed: (name) => `${name} நீக்கப்பட்டது.`,
    soldOut: (name) => `${name} தீர்ந்துவிட்டது.`,
    options: (name) => `${name} விருப்பங்களைத் தேர்வு செய்யவும்.`,
    notInCart: (name) => `${name} இந்த பில்லில் இல்லை.`,
    which: (names) => `எது வேண்டும்? ${names.join(", அல்லது ")}.`,
    notFound: "அது மெனுவில் கிடைக்கவில்லை.",
    checkout: "குரல் உணவுகளை மட்டும் தேர்வு செய்யும். பில்லை முடிக்க பொத்தான்களைப் பயன்படுத்தவும்.",
  },
  "hi-IN": {
    label: "हिन्दी",
    numbers: "शून्य एक दो तीन चार पाँच छह सात आठ नौ दस".split(" "),
    selected: (name) => `${name} चुना गया।`,
    quantity: (name, n) => `${name}, मात्रा ${n}।`,
    removed: (name) => `${name} हटाया गया।`,
    soldOut: (name) => `${name} खत्म हो गया है।`,
    options: (name) => `${name} के विकल्प चुनें।`,
    notInCart: (name) => `${name} इस बिल में नहीं है।`,
    which: (names) => `कौन सा? ${names.join(", या ")}।`,
    notFound: "यह मेनू में नहीं मिला।",
    checkout: "आवाज़ से केवल व्यंजन चुने जाते हैं। बिल पूरा करने के लिए बटन दबाएँ।",
  },
};

type Line = { cartItemId: string; name: string; quantity: number };

/** What to say about a change of the bill, read from the bill itself, so it can never differ from it. */
export function describeCartChange(before: Line[], after: Line[], language: VoiceLanguage): string | null {
  const p = VOICE_LANGUAGES[language];
  const said: string[] = [];
  const old = new Map(before.map((l) => [l.cartItemId, l]));
  for (const line of after) {
    const was = old.get(line.cartItemId);
    old.delete(line.cartItemId);
    if (was?.quantity === line.quantity) continue;
    said.push(!was && line.quantity === 1 ? p.selected(line.name) : p.quantity(line.name, p.numbers[line.quantity] ?? String(line.quantity)));
  }
  for (const gone of old.values()) said.push(p.removed(gone.name));
  return said.length ? said.join(" ") : null;
}
