import { useState } from "react";
import App from "./App";
import { IntroSplash } from "./components/IntroSplash";
import { shouldPlayIntro } from "./utils/intro";

const playIntro = shouldPlayIntro();
if (playIntro) {
  document.documentElement.dataset.intro = "1";
}

export function Root() {
  const [intro, setIntro] = useState(playIntro);
  return (
    <>
      <App />
      {intro ? (
        <IntroSplash
          onDone={() => {
            delete document.documentElement.dataset.intro;
            setIntro(false);
          }}
        />
      ) : null}
    </>
  );
}
