// Apply the user's mode before the first paint, including offline launches.
try {
  const mode = globalThis.localStorage.getItem("krikbuzz.theme");
  if (mode === "dark" || mode === "light")
    globalThis.document.documentElement.dataset.theme = mode;
} catch {
  // CSS follows the system preference when storage is unavailable.
}
