"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { matchSpeech } from "@/lib/voice/match";
import { VOICE_LANGUAGES, type VoiceLanguage } from "@/lib/voice/phrases";

/** Nothing said for this long: the microphone is switched off. */
const IDLE_STOP_MS = 60_000;
const SETTINGS_KEY = "restronex_pos_voice";

type Settings = { language: VoiceLanguage; speak: boolean; volume: number; consent: boolean };
const DEFAULTS: Settings = { language: "en-IN", speak: true, volume: 1, consent: false };

type Dish = { id: string; name: string; isSoldOut?: boolean; addonLinks?: unknown[] };
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start: () => void;
  abort: () => void;
  onresult: ((e: any) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

const PROBLEMS: Record<string, string> = {
  "not-allowed": "The microphone is blocked. Allow it for this site in the browser settings, then try again.",
  "service-not-allowed": "This browser does not allow speech recognition here.",
  "audio-capture": "No microphone was found on this device.",
  network: "Voice needs the internet, and the connection is down. You can go on by hand.",
  "language-not-supported": "This device cannot listen in that language. Pick another one.",
};

/**
 * Voice for the POS: listens for dishes and says what changed on the bill. It uses what the browser
 * offers, keeps no recording, and only ever calls `onPick` and `onRemove`: it can neither place an
 * order nor take a payment. If anything here fails, the POS goes on without it.
 */
export function usePosVoice<T extends Dish>(opts: {
  items: T[];
  /** Adds the dish. "options" means the options window opened, so nothing is on the bill yet. */
  onPick: (dish: T, quantity: number) => "added" | "options";
  /** Takes the dish off the bill; false when it was not there. */
  onRemove: (dish: T) => boolean;
  /** A payment or another window is open: the bill must not change behind it. */
  blocked: boolean;
}) {
  const latest = useRef(opts);
  useEffect(() => {
    latest.current = opts;
  });

  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const settingsRef = useRef(settings);
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [choices, setChoices] = useState<{ options: T[]; quantity: number; remove: boolean } | null>(null);
  const choicesRef = useRef(choices);
  const recognition = useRef<Recognition | null>(null);
  const wanted = useRef(false);
  const speaking = useRef(false);
  const sentence = useRef(0);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const w = window as any;
    setSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
      const next = { ...DEFAULTS, ...saved };
      if (!(next.language in VOICE_LANGUAGES)) next.language = DEFAULTS.language;
      settingsRef.current = next;
      setSettings(next);
    } catch {
      // No storage on this device: the defaults apply
    }
  }, []);

  const change = useCallback((patch: Partial<Settings>) => {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettings(next);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // Kept for this visit only
    }
    if (patch.speak === false) window.speechSynthesis?.cancel();
  }, []);

  const ask = useCallback((next: { options: T[]; quantity: number; remove: boolean } | null) => {
    choicesRef.current = next;
    setChoices(next);
  }, []);

  const resume = useCallback(() => {
    if (!wanted.current || speaking.current) return;
    try {
      recognition.current?.start();
    } catch {
      // Already listening
    }
  }, []);

  /** Says it once. A newer sentence replaces an older one, so quick taps do not pile up. */
  const speak = useCallback(
    (text: string) => {
      const synth = window.speechSynthesis;
      const { speak: on, volume, language, consent } = settingsRef.current;
      if (!synth || !on || volume <= 0) return;
      if (pending.current) clearTimeout(pending.current);
      pending.current = setTimeout(() => {
        try {
          const all = synth.getVoices();
          const fits = (v: SpeechSynthesisVoice) => v.lang.replace("_", "-").toLowerCase().startsWith(language.slice(0, 2));
          // A voice on the device itself; one that sends the text away only after the person agreed
          const voice = all.find((v) => fits(v) && v.localService) ?? (consent ? all.find(fits) : undefined);
          if (!voice && all.length > 0 && !consent) return;
          const say = new SpeechSynthesisUtterance(text);
          say.lang = language;
          say.volume = volume;
          if (voice) say.voice = voice;
          // The microphone rests meanwhile, or the POS would hear itself
          speaking.current = true;
          const mine = ++sentence.current;
          if (wanted.current) recognition.current?.abort();
          let finished = false;
          const done = () => {
            if (finished) return;
            finished = true;
            setTimeout(() => {
              if (mine !== sentence.current) return; // a newer sentence is being said
              speaking.current = false;
              resume();
            }, 150);
          };
          say.onend = done;
          say.onerror = done;
          setTimeout(done, 2000 + text.length * 120); // some browsers never report the end
          synth.cancel();
          synth.speak(say);
        } catch {
          speaking.current = false;
        }
      }, 120);
    },
    [resume]
  );

  const stop = useCallback(() => {
    wanted.current = false;
    if (idle.current) clearTimeout(idle.current);
    recognition.current?.abort();
    recognition.current = null;
    setListening(false);
  }, []);

  const keepAwake = useCallback(() => {
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(() => {
      stop();
      setNotice("Stopped listening after a minute of silence.");
    }, IDLE_STOP_MS);
  }, [stop]);

  const apply = useCallback(
    (dish: T, quantity: number, remove: boolean) => {
      const p = VOICE_LANGUAGES[settingsRef.current.language];
      const tell = (text: string) => {
        setNotice(text);
        speak(text);
      };
      setNotice(null);
      // What was added or removed is announced by the bill itself, not here
      if (remove) {
        if (!latest.current.onRemove(dish)) tell(p.notInCart(dish.name));
      } else if (dish.isSoldOut) tell(p.soldOut(dish.name));
      else if (latest.current.onPick(dish, quantity) === "options") tell(p.options(dish.name));
    },
    [speak]
  );

  const choose = useCallback(
    (dish: T) => {
      const open = choicesRef.current;
      ask(null);
      if (open) apply(dish, open.quantity, open.remove);
    },
    [apply, ask]
  );

  const understand = useCallback(
    (said: string[]) => {
      setHeard(said[0] ?? "");
      const p = VOICE_LANGUAGES[settingsRef.current.language];
      if (latest.current.blocked) return setNotice("Finish or close the open window first.");
      const open = choicesRef.current;
      if (open) {
        const [answer] = matchSpeech(said, open.options);
        if (answer.kind === "match") {
          ask(null);
          return apply(answer.dish, answer.quantity > 1 ? answer.quantity : open.quantity, open.remove);
        }
      }
      ask(null);
      const results = matchSpeech(said, latest.current.items);
      // One options window or one question at a time
      let waiting = false;
      for (const result of results) {
        if (result.kind === "match" && !(waiting && result.dish.addonLinks?.length)) {
          if (!result.remove && result.dish.addonLinks?.length) waiting = true;
          apply(result.dish, result.quantity, result.remove);
        } else if (result.kind === "ask" && !waiting) {
          waiting = true;
          ask({ options: result.options, quantity: result.quantity, remove: result.remove });
          setNotice(null);
          speak(p.which(result.options.slice(0, 3).map((o) => o.name)));
        } else {
          // A second dish with options waits until the first one is chosen
          const text = result.kind === "checkout" ? p.checkout : result.kind === "match" ? p.options(result.dish.name) : p.notFound;
          setNotice(text);
          if (results.length === 1) speak(text);
        }
      }
    },
    [apply, ask, speak]
  );

  const start = useCallback(() => {
    const w = window as any;
    const Recogniser = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Recogniser || !settingsRef.current.consent) return;
    recognition.current?.abort();
    const r: Recognition = new Recogniser();
    r.lang = settingsRef.current.language;
    r.interimResults = false;
    r.continuous = false;
    r.maxAlternatives = 4;
    r.onresult = (e) => {
      if (recognition.current !== r || speaking.current) return;
      const last = e.results[e.results.length - 1];
      keepAwake();
      understand(Array.from(last as ArrayLike<{ transcript: string }>, (a) => a.transcript));
    };
    r.onerror = (e) => {
      if (recognition.current !== r || e.error === "no-speech" || e.error === "aborted") return;
      stop();
      setNotice(PROBLEMS[e.error] ?? "Voice stopped. Try again, or go on by hand.");
    };
    // The browser ends after each sentence; go on until the person stops it
    r.onend = () => {
      if (recognition.current === r) setTimeout(resume, 200);
    };
    recognition.current = r;
    wanted.current = true;
    setNotice(null);
    setHeard("");
    try {
      // While something is being said the microphone waits; `resume` starts it right after
      if (!speaking.current) r.start();
      setListening(true);
      keepAwake();
    } catch {
      stop();
      setNotice("Voice could not start. Try again, or go on by hand.");
    }
  }, [keepAwake, resume, stop, understand]);

  // The microphone is never on in a tab nobody looks at
  useEffect(() => {
    const onHide = () => document.hidden && wanted.current && stop();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      if (pending.current) clearTimeout(pending.current);
      stop();
      window.speechSynthesis?.cancel();
    };
  }, [stop]);

  const setLanguage = (language: VoiceLanguage) => {
    const on = wanted.current;
    stop();
    change({ language });
    if (on) start();
  };

  return { supported, listening, heard, notice, choices, settings, change, setLanguage, start, stop, speak, choose, dismissChoices: () => ask(null) };
}
