import { useEffect, useRef, useState } from "react";

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onerror: (event: { error: string }) => void;
  onresult: (event: { results: SpeechRecognitionResultList }) => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type Constructor = new () => Recognition;
export function speechEngine(
  browser: Window & {
    SpeechRecognition?: Constructor;
    webkitSpeechRecognition?: Constructor;
  },
) {
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}
const problems: Record<string, string> = {
  "not-allowed":
    "Microphone permission denied. Check site settings or type your question.",
  "service-not-allowed":
    "Speech recognition is blocked. Type your question instead.",
  "audio-capture": "Microphone unavailable. Check your input device.",
  "no-speech": "No speech detected. Try again or type a question.",
  network: "Voice service unavailable. Check your connection.",
};
export function useVoice(
  active: boolean,
  edit: (v: string) => void,
  answer?: string,
) {
  const engine = speechEngine(window);
  const synth = window.speechSynthesis;
  const [listening, listen] = useState(false);
  const [speaking, speak] = useState(false);
  const [message, report] = useState("");
  const current = useRef<Recognition | null>(null);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const timer = useRef<number>(undefined);
  function silence() {
    if (utterance.current) {
      utterance.current = null;
      synth?.cancel();
    }
    speak(false);
  }
  function finish(note = "", abort = false) {
    const instance = current.current;
    current.current = null;
    window.clearTimeout(timer.current);
    if (abort) instance?.abort();
    listen(false);
    report(note);
  }
  useEffect(
    () => () => {
      finish("", true);
      silence();
    },
    [active, answer],
  );
  function toggle() {
    if (!active || !engine) return;
    if (current.current) {
      try {
        current.current.stop();
      } catch {
        finish("Recognition stopped.");
      }
      return;
    }
    silence();
    try {
      const mic = new engine();
      current.current = mic;
      mic.lang = "en-IN";
      mic.continuous = false;
      mic.interimResults = true;
      let heard = false;
      mic.onresult = ({ results }) => {
        if (current.current !== mic) return;
        const words = Array.from(results)
          .map((r) => r[0]?.transcript ?? "")
          .join(" ")
          .trim();
        if (words) {
          heard = true;
          edit(words.slice(0, 300));
        }
      };
      mic.onend = () => {
        if (current.current === mic)
          finish(
            heard
              ? "Review your question, then press Ask."
              : problems["no-speech"],
          );
      };
      mic.onerror = ({ error }) => {
        if (current.current === mic)
          finish(
            problems[error] ??
              "Recognition stopped. Type your question or retry.",
          );
      };
      listen(true);
      report("Listening…");
      timer.current = window.setTimeout(
        () => finish("Listening timed out. Review or retry.", true),
        15000,
      );
      mic.start();
    } catch {
      finish(
        "Could not start the microphone. Type your question instead.",
        true,
      );
    }
  }
  function read() {
    if (utterance.current) {
      silence();
      return;
    }
    if (!active || !answer || !synth) return;
    finish("", true);
    try {
      synth.cancel();
      const line = new SpeechSynthesisUtterance(answer);
      line.lang = "en-IN";
      const voices = synth.getVoices();
      line.voice =
        voices.find((v) => v.lang === "en-IN") ??
        voices.find((v) => v.lang.startsWith("en")) ??
        null;
      line.onend = () => {
        if (utterance.current === line) {
          utterance.current = null;
          speak(false);
        }
      };
      line.onerror = () => {
        if (utterance.current === line) {
          utterance.current = null;
          speak(false);
          report("Playback unavailable.");
        }
      };
      utterance.current = line;
      speak(true);
      synth.speak(line);
    } catch {
      silence();
      report("Playback unavailable.");
    }
  }
  return {
    supported: !!engine,
    playable: !!synth && !!window.SpeechSynthesisUtterance,
    listening,
    speaking,
    toggle,
    read,
    message,
  };
}
