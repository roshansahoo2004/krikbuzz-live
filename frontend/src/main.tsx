import { useState, useEffect, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

function App() {
  const [status, setStatus] = useState("Checking API…");
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function check(attempt: number) {
      try {
        const response = await fetch("/api/health", {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(2000),
          ]),
        });
        if (!response.ok || (await response.json()).status !== "ok")
          throw new Error();
        setStatus("API connected");
      } catch {
        if (controller.signal.aborted) return;
        if (attempt < 5) {
          setStatus("Waiting for API…");
          timer = window.setTimeout(
            () => void check(attempt + 1),
            attempt * 400,
          );
          return;
        }
        setStatus("API unavailable. Check the backend and reload.");
      }
    }
    void check(1);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, []);
  return (
    <main className="mx-auto max-w-3xl px-6 py-20">
      <p className="text-sm font-semibold uppercase tracking-widest text-emerald-300">
        Simulated cricket match centre
      </p>
      <h1 className="my-4 text-5xl font-bold tracking-tight sm:text-7xl">
        Krikbuzz Live
      </h1>
      <p role="status" className="text-slate-300">
        {status}
      </p>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
