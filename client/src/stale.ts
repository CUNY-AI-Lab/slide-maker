// A tab left open while a new version goes out asks for files that are gone. Reload, once a minute at most.
addEventListener("vite:preloadError", (event) => {
  const last = Number(sessionStorage.getItem("slides-reload") ?? 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem("slides-reload", String(Date.now()));
  event.preventDefault();
  location.reload();
});
