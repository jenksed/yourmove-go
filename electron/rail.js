const api = window.yourmoveBrowser;
const toggle = document.querySelector("#toggle");
document.querySelectorAll("[data-section]").forEach((button) => {
  button.setAttribute("aria-label", button.querySelector("b").textContent.trim());
  button.title = button.getAttribute("aria-label");
  button.addEventListener("click", () => api.command("section", button.dataset.section));
});
document.querySelector("#browse").setAttribute("aria-label", "Browse");
document.querySelector("#browse").title = "Browse";
document.querySelector("#browse").addEventListener("click", () => api.command("address", true));
toggle.addEventListener("click", () => api.command("rail-toggle"));
api.onState((state) => {
  document.body.classList.toggle("compact", state.railCompact);
  toggle.disabled = state.browserVisible;
  toggle.textContent = state.railCompact ? "›" : "‹";
  toggle.setAttribute("aria-label", state.railCompact ? "Expand navigation" : "Collapse navigation");
  toggle.title = state.browserVisible ? "Navigation is compact while browsing" : toggle.getAttribute("aria-label");
  document.querySelectorAll("[data-section]").forEach((button) => {
    const active = !state.browserVisible && !state.addressOpen && button.dataset.section === state.currentSection;
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  document.querySelector("#browse").classList.toggle("active", state.browserVisible || state.addressOpen);
});
api.ready();
