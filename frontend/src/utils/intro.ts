export const INTRO_SESSION_KEY = "dry-run-lab:intro-seen";

/** True when the intro should play: once per browser session, never with reduced motion. */
export function shouldPlayIntro(): boolean {
  try {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return false;
    }
    if (window.sessionStorage.getItem(INTRO_SESSION_KEY)) {
      return false;
    }
  } catch {
    /* storage can throw in private windows; fall through and play */
  }
  return true;
}

