import * as config from "./config.js";
import { sheetsStore, clearSession, previewStore, slotKey } from "./storage.js";

const $ = (selector) => document.querySelector(selector);
const board = $("#board");
const picker = $("#date-picker");
const editor = $("#editor");
const settings = $("#settings");
const connectionProgress = $("#connection-progress");
const nameInput = $("#meal-name");
const saveIdea = $("#save-idea");
const cacheKey = "family-table.last-sync";
const preferencesKey = "family-table.connection.v1";
const dateLabel = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const shortWeekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });

let store = previewStore;
let data = { plan: new Map(), ideas: { Adults: new Map(), Kids: new Map() } };
let group = "Adults";
let start = new Date();
let activeDate = "";
let edit;
let busy = false;
let refreshing = false;
let writes = 0;
let preferences = config;
let expiryTimer;

function dateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function offsetDate(date, count) {
  const result = new Date(date);
  result.setDate(result.getDate() + count);
  return result;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function renderBoard() {
  const today = dateKey(new Date());
  const dates = Array.from({ length: 7 }, (_, index) => offsetDate(start, index));
  if (!dates.some((date) => dateKey(date) === activeDate)) activeDate = dateKey(start);
  const labels = dates.map((date) => {
    const key = dateKey(date);
    const label = element("button");
    label.type = "button";
    label.dataset.date = key;
    label.setAttribute("aria-label", fullDate.format(date));
    label.append(element("span", "", shortWeekday.format(date)), String(date.getDate()));
    label.addEventListener("click", () => selectDate(key, true));
    return label;
  });
  const days = dates.map((date) => {
    const key = dateKey(date);
    const day = $("#day-template").content.firstElementChild.cloneNode(true);
    day.dataset.date = key;
    day.classList.toggle("is-today", today === key);
    day.querySelector(".day-name").textContent = today === key ? "Today" : weekday.format(date);
    day.querySelector("h3").textContent = dateLabel.format(date);
    for (const meal of ["Lunch", "Dinner"]) {
      const group = element("section", "meal-group");
      group.append(element("h4", "", meal));
      for (const audience of ["Adults", "Kids"]) {
        const name = data.plan.get(slotKey(key, meal, audience));
        const slot = element("button", name ? "meal-slot filled" : "meal-slot");
        slot.type = "button";
        slot.setAttribute("aria-label", `${fullDate.format(date)}, ${audience} ${meal}: ${name || "Add meal"}`);
        slot.append(element("span", "audience", audience));
        slot.append(element("span", name ? "meal-value" : "add-meal", name || "+ Add meal"));
        slot.addEventListener("click", () => {
          selectDate(key);
          openEditor({ date: key, meal, audience, name });
        });
        group.append(slot);
      }
      day.querySelector(".day-meals").append(group);
    }
    return day;
  });
  $("#date-range").textContent = `${dateLabel.format(start)} – ${dateLabel.format(dates[6])}`;
  picker.replaceChildren(...labels);
  board.replaceChildren(...days);
  selectDate(activeDate, true);
}

function selectDate(date, scroll = false) {
  activeDate = date;
  for (const button of picker.children) {
    if (button.dataset.date === date) button.setAttribute("aria-current", "date");
    else button.removeAttribute("aria-current");
  }
  if (!scroll || !board.clientWidth) return;
  const day = board.querySelector(`[data-date="${date}"]`);
  const offset = day.getBoundingClientRect().left - board.firstElementChild.getBoundingClientRect().left;
  board.scrollTo({ left: offset });
}

board.addEventListener("scroll", () => {
  if (!matchMedia("(max-width: 600px)").matches || !board.firstElementChild) return;
  const left = board.getBoundingClientRect().left;
  const distance = (day) => Math.abs(day.getBoundingClientRect().left - left);
  const nearest = [...board.children].reduce((best, day) => distance(day) < distance(best) ? day : best);
  selectDate(nearest.dataset.date);
});

function jumpTo(date) {
  start = date;
  activeDate = dateKey(date);
  renderBoard();
}

$("#today").addEventListener("click", () => jumpTo(new Date()));
$("#previous").addEventListener("click", () => jumpTo(offsetDate(start, -7)));
$("#next").addEventListener("click", () => jumpTo(offsetDate(start, 7)));

function sortedIdeas(audience) {
  return [...data.ideas[audience]].sort(([, first], [, second]) => first.localeCompare(second));
}

for (const button of $("#groups").children) {
  button.addEventListener("click", () => {
    group = button.textContent;
    for (const option of $("#groups").children) option.setAttribute("aria-pressed", String(option === button));
    renderIdeas();
  });
}

function renderIdeas() {
  const items = sortedIdeas(group).map(([id, name]) => {
    const item = element("li");
    const button = element("button", "button subtle", name);
    button.addEventListener("click", () => openEditor({ id, name, audience: group }));
    item.append(button);
    return item;
  });
  $("#idea-list").replaceChildren(...(items.length ? items : [
    element("li", "empty", "No saved meals yet. Add one of your family’s favorites."),
  ]));
}

function showView(planner) {
  $("#planner").hidden = !planner;
  $("#ideas").hidden = planner;
  (planner ? $("#planner-tab") : $("#ideas-tab")).setAttribute("aria-current", "page");
  (planner ? $("#ideas-tab") : $("#planner-tab")).removeAttribute("aria-current");
  if (planner) selectDate(activeDate, true);
}

$("#planner-tab").addEventListener("click", () => showView(true));
$("#ideas-tab").addEventListener("click", () => showView(false));
$("#new-idea").addEventListener("click", () => openEditor({ audience: group }));

function updateSuggestions() {
  const suggestions = $("#suggestions");
  suggestions.replaceChildren();
  saveIdea.checked = false;
  $("#save-question").hidden = true;
  if (!edit.date) return;
  const query = nameInput.value.trim().toLowerCase();
  const meals = sortedIdeas(edit.audience).map(([, name]) => name);
  if (meals.some(name => name.toLowerCase() === query)) return;
  $("#save-question").hidden = !query;
  $("#save-question span").textContent = `Save as a new ${edit.audience} meal idea?`;
  for (const name of meals.filter(name => name.toLowerCase().includes(query))) {
    const option = element("button", "button subtle", name);
    option.type = "button";
    option.addEventListener("click", () => {
      nameInput.value = name;
      updateSuggestions();
      $("#edit-form [type=submit]").focus();
    });
    suggestions.append(option);
  }
}

nameInput.addEventListener("input", updateSuggestions);

function openEditor(target) {
  edit = target;
  $("#editor-title").textContent = `${target.meal || (target.id ? "Edit idea" : "Add idea")} · ${target.audience}`;
  nameInput.value = target.name || "";
  nameInput.placeholder = target.date ? "Search or type a meal" : "Meal name";
  updateSuggestions();
  const adultMeal = target.date && data.plan.get(slotKey(target.date, target.meal, "Adults"));
  $("#copy-adults").hidden = target.audience !== "Kids" || !adultMeal;
  $("#copy-adults").onclick = () => {
    nameInput.value = adultMeal;
    updateSuggestions();
  };
  $("#remove").hidden = !target.name;
  editor.querySelector(".error").textContent = "";
  editor.showModal();
}

async function inDialog(dialog, action) {
  if (busy) return;
  busy = true;
  const error = dialog.querySelector(".error");
  error.textContent = "";
  const controls = [...dialog.querySelectorAll("button, input, select")];
  for (const control of controls) control.disabled = true;
  try {
    await action();
  } catch (failure) {
    error.textContent = failure.message;
  } finally {
    for (const control of controls) control.disabled = false;
    busy = false;
  }
}

async function saveMeal(remove = false) {
  await inDialog(editor, async () => {
    const name = remove ? "" : nameInput.value.trim();
    if (!remove && !name) throw new Error("Enter a meal name.");
    writes += 1;
    if (!edit.date || (!remove && saveIdea.checked)) {
      const ideas = data.ideas[edit.audience];
      if (!remove && [...ideas].some(([id, idea]) => id !== edit.id && idea.toLowerCase() === name.toLowerCase())) {
        throw new Error("That meal is already in your ideas.");
      }
      const id = edit.id || crypto.randomUUID();
      await store.append("ideas", [id, name, remove ? "Delete" : "Save", edit.audience]);
      if (remove) ideas.delete(id);
      else ideas.set(id, name);
      updateSuggestions();
      renderIdeas();
      cachePlan();
    }
    if (edit.date) {
      await store.append("plan", [edit.date, edit.meal, edit.audience, name]);
      const key = slotKey(edit.date, edit.meal, edit.audience);
      if (remove) data.plan.delete(key);
      else data.plan.set(key, name);
      cachePlan();
    }
    editor.close();
    status();
    render();
    if (edit.date) {
      const day = board.querySelector(`[data-date="${edit.date}"]`);
      const index = (edit.meal === "Dinner" ? 2 : 0) + (edit.audience === "Kids" ? 1 : 0);
      day?.querySelectorAll(".meal-slot")[index]?.focus({ preventScroll: true });
    } else {
      const renamed = [...$("#idea-list").querySelectorAll("button")].find((button) => button.textContent === name);
      (renamed || $("#new-idea")).focus();
    }
  });
}

$("#edit-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void saveMeal();
});
$("#remove").addEventListener("click", () => void saveMeal(true));

function render() {
  renderBoard();
  renderIdeas();
}

function cachePlan() {
  if (store === previewStore) return;
  const { Adults, Kids } = data.ideas;
  localStorage.setItem(cacheKey, JSON.stringify({
    sheetId: preferences.sheetId, plan: [...data.plan], Adults: [...Adults], Kids: [...Kids],
  }));
}

function status(message) {
  clearTimeout(expiryTimer);
  const previewStatus = preferences.clientId && preferences.sheetId
    ? "Preview · tap Google Sheets to reconnect" : "Preview · saved on this browser";
  const connected = store.connected?.();
  if (connected) expiryTimer = setTimeout(() => status(), store.expiresIn() + 1);
  const sheetStatus = connected ? "Connected to Google Sheets" : "Last synced plan · reconnect to update";
  $("#status").textContent = message || (store === previewStore ? previewStatus : sheetStatus);
  $("#refresh").textContent = connected ? "Refresh" : "Reconnect";
  $("#refresh").hidden = store === previewStore;
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && store !== previewStore && !store.connected()) status();
});

async function refresh(interactive) {
  if (busy || refreshing) return;
  refreshing = true;
  const current = store;
  const startWrites = writes;
  $("#refresh").disabled = true;
  try {
    const latest = await current.load(interactive);
    if (current === store && startWrites === writes && !busy && !editor.open) {
      data = latest;
      cachePlan();
      render();
      status();
    }
  } catch (error) {
    if (current === store) status(error.message);
  } finally {
    refreshing = false;
    $("#refresh").disabled = false;
  }
}
$("#refresh").addEventListener("click", () => refresh(true));

function enteredSheetId(value) {
  const input = value.trim();
  const url = input.match(/^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]+)(?:[/?#]|$)/);
  return url?.[1] || (/^[\w-]+$/.test(input) ? input : "");
}

function connectionDetails(client, sheet) {
  const clientId = client.trim();
  const sheetId = enteredSheetId(sheet);
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) {
    throw new Error("Enter the Google OAuth client ID ending in .apps.googleusercontent.com.");
  }
  if (!sheetId) {
    throw new Error("Enter the Google Sheet URL or ID.");
  }
  return { clientId, sheetId };
}

function openSettings(details = preferences) {
  $("#client-id").value = details.clientId;
  $("#sheet-id").value = details.sheetId;
  connectionProgress.textContent = "";
  settings.querySelector(".error").textContent = "";
  settings.showModal();
}

$("#connection").addEventListener("click", () => openSettings());

$("#copy-setup").addEventListener("click", () => {
  connectionProgress.textContent = "";
  void inDialog(settings, async () => {
    const details = connectionDetails($("#client-id").value, $("#sheet-id").value);
    const url = new URL(location.pathname, location.origin);
    url.hash = `setup?${new URLSearchParams(details)}`;
    await navigator.clipboard.writeText(url.href);
    connectionProgress.textContent = "Setup link copied. Send it privately and open it in Chrome on your phone.";
  });
});

$("#settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  connectionProgress.textContent = "";
  void inDialog(settings, async () => {
    const details = connectionDetails($("#client-id").value, $("#sheet-id").value);
    connectionProgress.textContent = "Finish signing in in the Google window.";
    try {
      const connected = sheetsStore(details);
      const latest = await connected.connect(() => {
        connectionProgress.textContent = "Google sign-in finished. Opening your Sheet…";
      });
      preferences = details;
      localStorage.setItem(preferencesKey, JSON.stringify(preferences));
      store = connected;
      data = latest;
      cachePlan();
      settings.close();
      render();
      status();
    } finally {
      connectionProgress.textContent = "";
    }
  });
});

$("#preview").addEventListener("click", () => {
  void inDialog(settings, async () => {
    data = await previewStore.load();
    clearSession();
    localStorage.removeItem(cacheKey);
    store = previewStore;
    settings.close();
    render();
    status();
  });
});

for (const dialog of [editor, settings]) {
  dialog.querySelector(".close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
  });
}

try {
  const saved = localStorage.getItem(preferencesKey);
  if (saved) preferences = JSON.parse(saved);
  const cached = JSON.parse(localStorage.getItem(cacheKey) || "null");
  if (cached && cached.sheetId === preferences.sheetId) {
    store = sheetsStore(preferences);
    data = {
      plan: new Map(cached.plan),
      ideas: { Adults: new Map(cached.Adults), Kids: new Map(cached.Kids) },
    };
    if (store.connected()) void refresh(false);
  } else {
    data = await previewStore.load();
  }
  status();
} catch (error) {
  status(error.message);
}
render();

if (location.hash.startsWith("#setup?")) {
  const params = new URLSearchParams(location.hash.slice("#setup?".length));
  history.replaceState(null, "", location.pathname + location.search);
  try {
    openSettings(connectionDetails(params.get("clientId") || "", params.get("sheetId") || ""));
    connectionProgress.textContent = "Setup details filled in. Tap Connect to choose your Google account.";
  } catch {
    openSettings();
    settings.querySelector(".error").textContent = "That setup link is incomplete. Enter your client ID and Sheet URL.";
  }
}
