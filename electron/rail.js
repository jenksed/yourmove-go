const api = window.yourmoveBrowser;
const hintLabel = document.querySelector("#rail-hint-label");
if (hintLabel) {
  api.onRailHint(({ label, appearance }) => {
    hintLabel.textContent = label;
    setAppearance(appearance);
  });
  document.body.addEventListener("pointerenter", () => api.command("rail-hint", null));
} else {
  initializeRail();
}

function setAppearance(appearance) {
  if (appearance === "light" || appearance === "dark") {
    document.documentElement.dataset.theme = appearance;
  } else {
    document.documentElement.removeAttribute("data-theme");
  }
}

function initializeRail() {
  const toggle = document.querySelector("#toggle");
  const navButtons = [...document.querySelectorAll(".group button")];
  document.querySelectorAll("[data-section]").forEach((button) => {
    button.setAttribute("aria-label", button.querySelector("b").textContent.trim());
    button.addEventListener("click", () => api.command("section", button.dataset.section));
  });
  const browse = document.querySelector("#browse");
  browse.setAttribute("aria-label", browse.querySelector("b").textContent.trim());
  browse.addEventListener("click", () => api.command("address", true));
  const hideHint = () => api.command("rail-hint", null);
  for (const button of navButtons) {
    const showHint = () => {
      if (!document.body.classList.contains("compact")) return;
      const { y, height } = button.getBoundingClientRect();
      api.command("rail-hint", { label: button.getAttribute("aria-label"), center: y + height / 2 });
    };
    button.addEventListener("pointerenter", showHint);
    button.addEventListener("pointerleave", hideHint);
    button.addEventListener("focus", () => { if (button.matches(":focus-visible")) showHint(); });
    button.addEventListener("blur", hideHint);
    button.addEventListener("click", hideHint);
    button.addEventListener("keydown", (event) => { if (event.key === "Escape") hideHint(); });
  }
  toggle.addEventListener("click", () => api.command("rail-toggle"));
  api.onState((state) => {
    document.body.classList.toggle("compact", state.railCompact);
    browse.setAttribute("aria-expanded", String(state.browserVisible || state.addressOpen));
    setAppearance(state.appearance);
    toggle.disabled = state.browserVisible;
    toggle.textContent = state.railCompact ? "›" : "‹";
    toggle.setAttribute("aria-label", state.railCompact ? "Expand navigation" : "Collapse navigation");
    document.querySelectorAll("[data-section]").forEach((button) => {
      const active = !state.browserVisible && !state.addressOpen && button.dataset.section === state.currentSection;
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    document.querySelector("#browse").classList.toggle("active", state.browserVisible || state.addressOpen);
  });
  api.ready();
}
