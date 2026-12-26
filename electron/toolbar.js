const api = window.yourmoveBrowser;
const address = document.querySelector("#address");
const status = document.querySelector("#status");
const companion = document.querySelector("#companion");
const browse = document.querySelector("#browse");
const form = document.querySelector("#address-form");
const navigation = document.querySelector(".navigation");
const opportunity = document.querySelector("#opportunity");
let browserVisible = false;
let addressOpen = false;

function updateAddress() {
  form.hidden = !browserVisible && !addressOpen;
  navigation.hidden = !browserVisible;
  browse.hidden = browserVisible;
  opportunity.hidden = !opportunity.textContent || browserVisible || addressOpen;
  browse.setAttribute("aria-expanded", String(addressOpen));
  browse.textContent = addressOpen ? "Cancel" : "Open website…";
}

browse.addEventListener("click", () => {
  addressOpen = !addressOpen;
  updateAddress();
  if (addressOpen) address.focus();
});
address.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || browserVisible) return;
  addressOpen = false;
  updateAddress();
  browse.focus();
});
companion.addEventListener("click", () => api.command("companion"));
const back = document.querySelector("#back");
const forward = document.querySelector("#forward");

address.addEventListener("focus", () => address.select());

document.querySelector("#address-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const destination = address.value;
  address.blur();
  api.command("navigate", destination);
});
document.querySelector("#fielddesk").addEventListener("click", () => api.command("fielddesk"));
back.addEventListener("click", () => api.command("back"));
forward.addEventListener("click", () => api.command("forward"));
document.querySelector("#reload").addEventListener("click", () => api.command("reload"));

api.onState((state) => {
  browserVisible = state.browserVisible;
  if (browserVisible) addressOpen = false;
  opportunity.textContent = state.opportunityTitle;
  opportunity.title = state.opportunityTitle;
  updateAddress();
  if (document.activeElement !== address && (browserVisible || !addressOpen)) {
    address.value = browserVisible ? state.url || "" : "";
  }
  companion.hidden = !state.browserVisible;
  companion.textContent = state.companionVisible ? "Hide workspace" : "Show workspace";
  companion.setAttribute("aria-pressed", String(state.companionVisible));
  document.documentElement.dataset.theme = state.appearance;
  back.disabled = !state.browserVisible || !state.canGoBack;
  forward.disabled = !state.browserVisible || !state.canGoForward;
  document.querySelector("#reload").disabled = !state.browserVisible;
  status.textContent = state.error || "";
  status.hidden = !state.error;
});
api.ready();
