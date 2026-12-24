"use client";

import { Mic, MicOff, Volume2, VolumeX, X } from "lucide-react";
import { VOICE_LANGUAGES, type VoiceLanguage } from "@/lib/voice/phrases";
import { cn } from "@/lib/utils";
import type { usePosVoice } from "./usePosVoice";

const button =
  "rounded-xl border border-border bg-surface-elevated hover:bg-surface-hover text-foreground px-3 py-1.5 max-md:min-h-11 text-xs font-bold shadow-2xs transition flex items-center gap-1.5 cursor-pointer";

export function VoicePanel({ voice, onClose }: { voice: ReturnType<typeof usePosVoice<any>>; onClose: () => void }) {
  const { settings, listening } = voice;
  return (
    <section aria-label="Voice" className="rounded-2xl border border-border bg-surface p-3.5 shadow-2xs text-xs text-foreground space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {voice.supported && settings.consent && (
          <button
            type="button"
            aria-pressed={listening}
            onClick={() => (listening ? voice.stop() : voice.start())}
            className={cn(button, listening && "border-primary/30 bg-primary/12 text-primary hover:bg-primary/12")}
          >
            {listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5 text-primary" />}
            {listening ? "Stop listening" : "Start listening"}
          </button>
        )}
        <button type="button" aria-pressed={settings.speak} onClick={() => voice.change({ speak: !settings.speak })} className={button}>
          {settings.speak ? <Volume2 className="h-3.5 w-3.5 text-primary" /> : <VolumeX className="h-3.5 w-3.5 text-muted-foreground" />}
          {settings.speak ? "Spoken confirmation on" : "Spoken confirmation off"}
        </button>
        <label className="flex items-center gap-2 font-semibold text-muted-foreground max-md:min-h-11">
          Volume
          <input
            type="range"
            min={0}
            max={1}
            step={0.1}
            value={settings.volume}
            disabled={!settings.speak}
            onChange={(e) => voice.change({ volume: Number(e.target.value) })}
            className="w-24 accent-primary"
          />
        </label>
        <select
          aria-label="Voice language"
          value={settings.language}
          onChange={(e) => voice.setLanguage(e.target.value as VoiceLanguage)}
          className="bg-surface-secondary border border-border rounded-xl px-2.5 py-1.5 max-md:min-h-11 text-xs font-bold text-foreground focus:outline-none focus:border-primary"
        >
          {Object.entries(VOICE_LANGUAGES).map(([code, l]) => (
            <option key={code} value={code}>
              {l.label}
            </option>
          ))}
        </select>
        <button type="button" aria-label="Close voice" onClick={onClose} className="ml-auto p-1.5 max-md:p-3 text-muted-foreground hover:text-foreground">
          <X className="h-4 w-4" />
        </button>
      </div>

      {!voice.supported && (
        <p className="text-muted-foreground">This browser cannot listen. Use Chrome or Edge to choose dishes by voice. Everything else works as usual.</p>
      )}
      {voice.supported && !settings.consent && (
        <div className="space-y-2">
          <p className="text-muted-foreground">
            To choose dishes by voice, your browser turns speech into text. Many browsers send the sound to their maker, such as Google, to do this.
            RestroNex does not receive or keep any recording. Listening starts only when you press the button.
          </p>
          <button
            type="button"
            className={button}
            onClick={() => {
              voice.change({ consent: true });
              voice.start();
            }}
          >
            <Mic className="h-3.5 w-3.5 text-primary" />
            Agree and start listening
          </button>
        </div>
      )}
      <div role="status" className="space-y-1">
        {listening && !voice.heard && <p className="text-muted-foreground">Listening. Say a dish, for example &ldquo;two masala dosa&rdquo;.</p>}
        {voice.heard && <p className="text-muted-foreground">Heard: &ldquo;{voice.heard}&rdquo;</p>}
        {voice.notice && <p className="font-semibold">{voice.notice}</p>}
      </div>
      {voice.choices && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">Which one?</span>
          {voice.choices.options.map((o: { id: string; name: string }) => (
            <button key={o.id} type="button" className={button} onClick={() => voice.choose(o)}>
              {o.name}
            </button>
          ))}
          <button type="button" className={cn(button, "text-muted-foreground")} onClick={voice.dismissChoices}>
            None
          </button>
        </div>
      )}
    </section>
  );
}
