;(() => {
  let preference = "system"
  try {
    preference =
      JSON.parse(localStorage.getItem("setting") || "{}").theme || preference
  } catch {
    // Fall back to the system preference when stored settings are invalid.
  }
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches
  document.documentElement.dataset.theme =
    preference === "dark" || (preference !== "light" && prefersDark)
      ? "dark"
      : "light"
})()
