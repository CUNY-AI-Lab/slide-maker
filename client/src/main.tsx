import "./stale";
import { lazy, StrictMode, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { SessionInfo } from "../../shared/types";
import { api, messageOf, onSignInRequired } from "./api";
import { Home } from "./pages/Home";
import { usePath } from "./route";
import "./styles.css";
import { Problem, Working } from "./ui/bits";

const Editor = lazy(() => import("./editor/Editor"));
const Speaker = lazy(() => import("./view/Speaker"));

function App() {
  const path = usePath();
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [error, setError] = useState("");
  const [signIn, setSignIn] = useState("");
  const load = () => api.get<SessionInfo>("/session").then(setSession, (e: unknown) => setError(messageOf(e)));
  useEffect(() => { void load(); return onSignInRequired(setSignIn); }, []);
  const deck = /^\/d\/([0-9a-f-]{36})(\/speaker)?$/u.exec(path);
  const s = session ?? { models: [], quota: null };
  return (
    <>
      {signIn && <div className="banner" role="alert">Your CUNY sign-in has ended. <a href={signIn} target="_blank" rel="noopener">Sign in again in a new tab</a>, then come back: this page keeps your work. <button type="button" className="link" onClick={() => setSignIn("")}>Dismiss</button></div>}
      {error && !session && <Problem>{error}</Problem>}
      <Suspense fallback={<Working>Opening…</Working>}>
        {deck ? deck[2] ? <Speaker id={deck[1] as string} /> : !session && !error ? <Working>Opening the presentation…</Working> : <Editor key={deck[1]} id={deck[1] as string} session={s} refresh={load} /> : <Home session={session} />}
      </Suspense>
    </>
  );
}
createRoot(document.getElementById("root") as HTMLElement).render(<StrictMode><App /></StrictMode>);
