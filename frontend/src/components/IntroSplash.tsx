import { useEffect, useState } from "react";
import { LogoMark } from "./LogoMark";
import { INTRO_SESSION_KEY } from "../utils/intro";

const SPLASH_MS = 2300;

export function IntroSplash({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(INTRO_SESSION_KEY, "1");
    } catch {
      /* ignore */
    }
    const leaveTimer = window.setTimeout(() => setLeaving(true), SPLASH_MS - 600);
    const doneTimer = window.setTimeout(onDone, SPLASH_MS);
    return () => {
      window.clearTimeout(leaveTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onDone]);

  return (
    <div
      aria-hidden="true"
      data-testid="intro-splash"
      className={`intro-splash ${leaving ? "intro-leaving" : ""}`}
    >
      <div className="intro-rings">
        <span />
        <span />
        <span />
      </div>
      <div className="intro-center">
        <LogoMark size={96} animated />
        <p className="intro-word">
          {"Flagsmith Dry-Run Lab".split("").map((ch, i) => (
            <span key={i} style={{ animationDelay: `${0.9 + i * 0.03}s` }}>
              {ch === " " ? " " : ch}
            </span>
          ))}
        </p>
        <p className="intro-tag">Simulate the blast radius before you ship</p>
        <div className="intro-bar">
          <span />
        </div>
      </div>
    </div>
  );
}
