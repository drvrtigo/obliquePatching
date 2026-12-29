"use strict";

const $ = id => document.getElementById(id);
const card = $("card");
const inner = card.querySelector(".inner");
const modeButtons = [...document.querySelectorAll("[data-mode]")];
const viewButtons = [...document.querySelectorAll("[data-view]")];
const MODES = {
  begin: {label: "Begin", description: "Choose a practical starting point."},
  explore: {label: "Explore", description: "Hear more in what is already happening."},
  disrupt: {label: "Disrupt", description: "Challenge a decision or break a habit."}
};
// One card per element in a dealt hand, drawn from Begin cards by category.
const ELEMENTS = [
  {id: "notes", label: "Notes", group: "build", categories: ["pitch", "harmony", "register"]},
  {id: "rhythm", label: "Rhythm", group: "build", categories: ["rhythm"]},
  {id: "tone", label: "Tone", group: "build", categories: ["tone", "movement"]},
  {id: "articulation", label: "Articulation", group: "build", categories: ["articulation"]},
  {id: "dynamics", label: "Dynamics", group: "build", categories: ["dynamics"]},
  {id: "phrasing", label: "Phrasing", group: "shape", categories: ["phrasing"]},
  {id: "feel", label: "Feel", group: "shape", categories: ["feel", "emotion"]},
  {id: "space", label: "Space", group: "shape", categories: ["space"]},
  {id: "technique", label: "Technique", group: "shape", categories: ["technique"]},
  {id: "listening", label: "Listening", group: "shape", categories: ["listening"]}
];
let cards = [];
let selectedMode = "begin";
let currentMode = null;
let current = -1;
let flipped = false;
let loading = false;
let drawing = false;
let bags = {begin: [], explore: [], disrupt: []};
let view = "card";
let hand = {};
let held = new Set();
let handBags = {};
let handOpen = null;
let handDealt = false;
let shapeOpen = false;
const rows = {};

function validateDeck(data, name = "Strategy deck") {
  if (!Array.isArray(data) || !data.length) throw new Error(`${name} must contain a nonempty array.`);
  const ids = new Set();
  data.forEach((c, i) => {
    if (!c || ![c.id, c.prompt, c.detail].every(v => typeof v === "string" && v.trim())) throw new Error(`${name}: card ${i + 1} needs nonempty id, prompt, and detail strings.`);
    if (ids.has(c.id)) throw new Error(`${name}: duplicate card ID ${c.id}.`);
    ids.add(c.id);
    if (!Array.isArray(c.modes) || !c.modes.length || c.modes.some(m => !Object.hasOwn(MODES, m)) || new Set(c.modes).size !== c.modes.length) throw new Error(`${name}: card ${c.id} needs unique modes chosen from begin, explore, and disrupt.`);
    if (c.category !== undefined && (typeof c.category !== "string" || !c.category.trim())) throw new Error(`${name}: card ${c.id} has an invalid category.`);
    if (c.hand !== undefined && typeof c.hand !== "boolean") throw new Error(`${name}: card ${c.id} must use true or false for hand.`);
  });
  return data;
}

function combineDecks(base, starters) {
  validateDeck(base, "strategies.json");
  validateDeck(starters, "begin-strategies.json");
  if (starters.some(c => c.modes.length !== 1 || c.modes[0] !== "begin")) throw new Error('Every card in begin-strategies.json must have modes: ["begin"].');
  // Keep the existing file untouched. Its older abstract Begin cards no longer
  // enter Begin. Begin-only cards become Explore; shared cards keep other tags.
  const existing = base.map(c => {
    const modes = c.modes.filter(m => m !== "begin");
    return {...c, modes: modes.length ? modes : ["explore"]};
  });
  return validateDeck([...existing, ...starters], "Combined deck");
}

async function fetchDeck(path) {
  const response = await fetch(path, {cache: "no-store"});
  if (!response.ok) throw new Error(`Could not load ${path} (HTTP ${response.status}).`);
  return response.json();
}

function pool(mode) {
  return cards.map((_, i) => i).filter(i => cards[i].modes.includes(mode));
}
function handPool(element) {
  return cards.map((_, i) => i).filter(i => {
    const c = cards[i];
    return c.modes.includes("begin") && c.hand !== false && element.categories.includes(c.category);
  });
}
function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

function updateHandControls() {
  const busy = loading || drawing;
  const hasHand = cards.length > 0 && ELEMENTS.some(el => handPool(el).length);
  viewButtons.forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.view === view));
    button.disabled = busy || !cards.length || (button.dataset.view === "hand" && !hasHand);
  });
  $("deal").disabled = busy || !cards.length || !ELEMENTS.some(el => !held.has(el.id) && handPool(el).length);
  $("shape-toggle").disabled = busy || !handDealt;
  ELEMENTS.forEach(el => {
    const row = rows[el.id];
    if (!row) return;
    const has = hand[el.id] !== undefined;
    row.main.disabled = busy || !has;
    row.hold.disabled = busy || !has;
    row.redraw.disabled = busy || !has || held.has(el.id) || handPool(el).length < 2;
  });
}
function updateControls() {
  const busy = loading || drawing;
  card.disabled = busy || current < 0;
  $("next").disabled = busy || (cards.length > 0 && !pool(selectedMode).length);
  modeButtons.forEach(button => {
    const mode = button.dataset.mode;
    button.setAttribute("aria-pressed", String(mode === selectedMode));
    button.disabled = busy || !pool(mode).length;
  });
  updateHandControls();
  if (!cards.length) return;
  $("hint").textContent = currentMode && currentMode !== selectedMode
    ? `${MODES[selectedMode].label} selected for the next card · Current card unchanged`
    : "Tap the card to flip · Space for a new card";
  $("next").setAttribute("aria-label", `New ${MODES[selectedMode].label.toLowerCase()} card`);
}
function selectMode(mode) {
  if (loading || drawing || !Object.hasOwn(MODES, mode) || !pool(mode).length) return;
  selectedMode = mode;
  updateControls();
  $("announcement").textContent = `${MODES[mode].label}. ${MODES[mode].description} Applies to your next draw.`;
}
function fitCard() {
  if (!cards.length || $("card-view").hidden) return;
  card.style.removeProperty("height");
  const required = [...card.querySelectorAll(".face")].map(face => {
    const style = getComputedStyle(face);
    const content = [...face.children].reduce((sum, child) => {
      const s = getComputedStyle(child);
      return sum + child.offsetHeight + (parseFloat(s.marginTop) || 0) + (parseFloat(s.marginBottom) || 0);
    }, 0);
    return content + (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0) + 24;
  });
  card.style.height = `${Math.ceil(Math.max(card.offsetHeight, ...required))}px`;
}
function describe() {
  if (current < 0 || !cards[current]) return;
  const c = cards[current];
  card.setAttribute("aria-pressed", String(flipped));
  card.setAttribute("aria-label", flipped ? `${c.detail} Flip to prompt.` : `${MODES[currentMode].label}. ${c.prompt} Flip for detail.`);
  $("front").setAttribute("aria-hidden", String(flipped));
  $("back").setAttribute("aria-hidden", String(!flipped));
  $("announcement").textContent = flipped ? c.detail : `${MODES[currentMode].label}. ${c.prompt}`;
}
function renderNewCard() {
  const eligible = pool(selectedMode);
  if (!eligible.length) return;
  if (!bags[selectedMode].length) bags[selectedMode] = shuffle([...eligible]);
  const bag = bags[selectedMode];
  if (bag[bag.length - 1] === current && bag.length > 1) [bag[0], bag[bag.length - 1]] = [bag[bag.length - 1], bag[0]];
  current = bag.pop(); currentMode = selectedMode; flipped = false;
  inner.style.transition = "none";
  card.classList.remove("flipped");
  $("card-mode").textContent = MODES[currentMode].label;
  $("prompt").textContent = cards[current].prompt;
  $("detail").textContent = cards[current].detail;
  document.querySelectorAll(".number").forEach(el => el.textContent = `${String(eligible.indexOf(current) + 1).padStart(3, "0")} / ${eligible.length}`);
  fitCard();
  void inner.offsetHeight;
  inner.style.transition = "";
  describe(); updateControls();
}

// Fade only the given text elements out, update the content, then fade it back in.
async function transition(textElements, mutate) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce || !textElements.length || typeof card.animate !== "function") { mutate(); return; }
  let mutated = false;
  const run = () => { if (!mutated) { mutated = true; mutate(); } };
  let outgoing = [], incoming = [];
  drawing = true; updateControls();
  try {
    outgoing = textElements.map(el => el.animate([{opacity: 1}, {opacity: 0}], {duration: 160, easing: "ease-in", fill: "forwards"}));
    await Promise.all(outgoing.map(a => a.finished));
    run();
    incoming = textElements.map(el => el.animate([{opacity: 0}, {opacity: 1}], {duration: 240, easing: "ease-out", fill: "forwards"}));
    outgoing.forEach(a => a.cancel());
    await Promise.all(incoming.map(a => a.finished));
  } catch (error) {
    if (error.name !== "AbortError") console.warn("Card transition failed:", error);
  } finally {
    [...outgoing, ...incoming].forEach(a => a.cancel());
    run();
    drawing = false; updateControls();
  }
}

async function draw() {
  if (!cards.length || loading || drawing || !pool(selectedMode).length) return;
  if (current === -1) { renderNewCard(); return; }
  card.setAttribute("aria-busy", "true");
  await transition([...card.querySelectorAll(".label, .prompt, .detail, .foot")], renderNewCard);
  card.removeAttribute("aria-busy");
}

// Hand
function buildHand() {
  $("hand-build").replaceChildren();
  $("hand-shape").replaceChildren();
  ELEMENTS.forEach(el => {
    const li = document.createElement("li");
    li.className = "hand-item"; li.dataset.element = el.id;
    const main = document.createElement("button");
    main.type = "button"; main.className = "hand-main"; main.dataset.action = "toggle";
    main.setAttribute("aria-expanded", "false"); main.setAttribute("aria-controls", `hand-detail-${el.id}`);
    const label = document.createElement("span"); label.className = "hand-label"; label.textContent = el.label;
    const prompt = document.createElement("span"); prompt.className = "hand-prompt";
    main.append(label, prompt);
    const detail = document.createElement("div");
    detail.className = "hand-detail"; detail.id = `hand-detail-${el.id}`; detail.hidden = true;
    const text = document.createElement("p"); text.className = "hand-text";
    const tools = document.createElement("div"); tools.className = "hand-tools";
    const hold = document.createElement("button");
    hold.type = "button"; hold.className = "hand-tool"; hold.dataset.action = "hold"; hold.textContent = "Hold"; hold.setAttribute("aria-pressed", "false");
    const redraw = document.createElement("button");
    redraw.type = "button"; redraw.className = "hand-tool"; redraw.dataset.action = "redraw"; redraw.textContent = "Redraw ↻";
    tools.append(hold, redraw); detail.append(text, tools); li.append(main, detail);
    $(`hand-${el.group}`).append(li);
    rows[el.id] = {li, main, prompt, detail, text, hold, redraw};
  });
}
function renderRow(el) {
  const row = rows[el.id];
  if (!row) return;
  const index = hand[el.id];
  const has = index !== undefined;
  const open = handOpen === el.id && has;
  row.prompt.textContent = has ? cards[index].prompt : "No cards available.";
  row.text.textContent = has ? cards[index].detail : "";
  row.hold.setAttribute("aria-pressed", String(held.has(el.id)));
  row.main.setAttribute("aria-expanded", String(open));
  row.detail.hidden = !open;
}
function rowTextElements(id) {
  const row = rows[id];
  return [row.prompt, ...(row.detail.hidden ? [] : [row.text])];
}
function drawForElement(el) {
  const eligible = handPool(el);
  if (!eligible.length) return undefined;
  if (!handBags[el.id] || !handBags[el.id].length) handBags[el.id] = shuffle([...eligible]);
  const bag = handBags[el.id];
  if (bag.length > 1 && bag[bag.length - 1] === hand[el.id]) [bag[0], bag[bag.length - 1]] = [bag[bag.length - 1], bag[0]];
  return bag.pop();
}
async function dealHand(options = {}) {
  if (!cards.length || loading || drawing) return;
  const targets = ELEMENTS.filter(el => !held.has(el.id) && handPool(el).length);
  if (!targets.length) return;
  const animate = options.animate !== false && handDealt;
  const mutate = () => {
    targets.forEach(el => { hand[el.id] = drawForElement(el); renderRow(el); });
    handDealt = true;
    const build = ELEMENTS.filter(el => el.group === "build" && hand[el.id] !== undefined)
      .map(el => `${el.label}: ${cards[hand[el.id]].prompt}`).join(" ");
    $("announcement").textContent = `Hand dealt. ${build} Performance cards are under Shape the performance.`;
    updateControls();
  };
  await transition(animate ? targets.flatMap(el => rowTextElements(el.id)) : [], mutate);
}
async function redrawElement(id) {
  const el = ELEMENTS.find(item => item.id === id);
  if (!el || loading || drawing || held.has(id) || hand[id] === undefined || handPool(el).length < 2) return;
  const mutate = () => {
    const index = drawForElement(el);
    if (index !== undefined) { hand[id] = index; renderRow(el); $("announcement").textContent = `${el.label}: ${cards[index].prompt}`; }
    updateControls();
  };
  await transition(rowTextElements(id), mutate);
}
function toggleHold(id) {
  const el = ELEMENTS.find(item => item.id === id);
  if (!el || loading || drawing || hand[id] === undefined) return;
  held.has(id) ? held.delete(id) : held.add(id);
  renderRow(el); updateControls();
  $("announcement").textContent = `${el.label} ${held.has(id) ? "held" : "released"}.`;
}
function toggleDetail(id) {
  if (loading || drawing || hand[id] === undefined) return;
  handOpen = handOpen === id ? null : id;
  ELEMENTS.forEach(renderRow);
}
function toggleShape() {
  if (loading || drawing || !handDealt) return;
  shapeOpen = !shapeOpen;
  $("hand-shape-wrap").hidden = !shapeOpen;
  $("shape-toggle").setAttribute("aria-expanded", String(shapeOpen));
  $("shape-toggle").textContent = `Shape the performance ${shapeOpen ? "▴" : "▾"}`;
  const openElement = ELEMENTS.find(el => el.id === handOpen);
  if (!shapeOpen && openElement && openElement.group === "shape") handOpen = null;
  ELEMENTS.forEach(renderRow);
}
function setView(next) {
  if (loading || drawing || !cards.length || (next !== "card" && next !== "hand") || next === view) return;
  view = next;
  $("card-view").hidden = view !== "card";
  $("hand-view").hidden = view !== "hand";
  if (view === "hand" && !handDealt) dealHand({animate: false});
  if (view === "card") fitCard();
  updateControls();
  $("announcement").textContent = view === "hand" ? "Hand view." : "Card view.";
}
function resetHand() {
  hand = {}; held = new Set(); handBags = {}; handOpen = null; handDealt = false; shapeOpen = false;
  $("hand-shape-wrap").hidden = true;
  $("shape-toggle").setAttribute("aria-expanded", "false");
  $("shape-toggle").textContent = "Shape the performance ▾";
}

async function loadDeck() {
  if (loading || drawing) return;
  loading = true; updateControls(); $("error").hidden = true;
  try {
    const [base, starters] = await Promise.all([fetchDeck("./strategies.json"), fetchDeck("./begin-strategies.json")]);
    cards = combineDecks(base, starters);
    bags = {begin: [], explore: [], disrupt: []}; current = -1; currentMode = null;
    resetHand(); buildHand();
    if (!pool(selectedMode).length) selectedMode = Object.keys(MODES).find(mode => pool(mode).length);
    $("next-label").textContent = "New card ↗"; renderNewCard();
  } catch (error) {
    cards = []; current = -1; currentMode = null; flipped = false;
    view = "card"; $("card-view").hidden = false; $("hand-view").hidden = true;
    resetHand();
    inner.style.transition = "none"; card.classList.remove("flipped"); void inner.offsetHeight; inner.style.transition = "";
    card.setAttribute("aria-pressed", "false"); card.setAttribute("aria-label", "The deck could not load.");
    $("front").setAttribute("aria-hidden", "false"); $("back").setAttribute("aria-hidden", "true");
    $("card-mode").textContent = "A different direction"; $("prompt").textContent = "The deck could not load."; $("detail").textContent = "";
    $("announcement").textContent = "The deck could not load.";
    document.querySelectorAll(".number").forEach(el => el.textContent = "");
    $("next-label").textContent = "Try again"; $("error").hidden = false;
    $("error").textContent = location.protocol === "file:"
      ? "Open the hosted GitHub Pages address, or use a local HTTP server. A downloaded HTML file cannot fetch its JSON decks directly."
      : `${error.message} Check both deck files and your connection, then try again.`;
  } finally {
    loading = false; updateControls();
    if (cards.length && view === "hand" && !handDealt) dealHand({animate: false});
  }
}
card.addEventListener("click", () => {
  if (loading || drawing || current < 0) return;
  flipped = !flipped; card.classList.toggle("flipped", flipped); describe();
});
$("next").addEventListener("click", () => {if (!loading && !drawing) cards.length ? draw() : loadDeck();});
$("deal").addEventListener("click", () => dealHand());
$("shape-toggle").addEventListener("click", toggleShape);
modeButtons.forEach(button => button.addEventListener("click", () => selectMode(button.dataset.mode)));
viewButtons.forEach(button => button.addEventListener("click", () => setView(button.dataset.view)));
$("hand-view").addEventListener("click", event => {
  const target = event.target instanceof Element ? event.target.closest("[data-action]") : null;
  const item = target && target.closest("[data-element]");
  if (!target || !item || target.disabled) return;
  const id = item.dataset.element;
  if (target.dataset.action === "toggle") toggleDetail(id);
  else if (target.dataset.action === "hold") toggleHold(id);
  else if (target.dataset.action === "redraw") redrawElement(id);
});
document.addEventListener("keydown", event => {
  const interactive = event.target instanceof Element && event.target.closest("button, input, textarea, select, a, summary, [contenteditable]");
  if (event.code !== "Space" || interactive || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  event.preventDefault();
  if (event.repeat || !cards.length || loading || drawing) return;
  view === "hand" ? dealHand() : draw();
});
let resizeTimer;
window.addEventListener("resize", () => {clearTimeout(resizeTimer); resizeTimer = setTimeout(fitCard, 100)});
if (document.fonts) document.fonts.ready.then(fitCard);
function enableTapRipple(button) {
  const layer = document.createElement("span"); layer.className = "tap-ripple-layer"; layer.setAttribute("aria-hidden", "true"); button.appendChild(layer);
  button.addEventListener("pointerdown", event => {
    if (button.disabled || loading || drawing || !event.isPrimary || event.button !== 0 || matchMedia("(prefers-reduced-motion: reduce)").matches || typeof button.animate !== "function") return;
    const bounds = button.getBoundingClientRect(); const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
    const radius = Math.hypot(Math.max(x, bounds.width - x), Math.max(y, bounds.height - y));
    layer.replaceChildren();
    const ripple = document.createElement("span"); ripple.className = "tap-ripple";
    Object.assign(ripple.style, {width: `${radius * 2}px`, height: `${radius * 2}px`, left: `${x - radius}px`, top: `${y - radius}px`}); layer.appendChild(ripple);
    const animation = ripple.animate([{transform: "scale(0)", opacity: .8}, {transform: "scale(1)", opacity: 0}], {duration: 480, easing: "cubic-bezier(.2,.7,.2,1)"});
    animation.finished.catch(() => {}).finally(() => ripple.remove());
  });
}
enableTapRipple(card); enableTapRipple($("next")); enableTapRipple($("deal"));
loadDeck();
if ("serviceWorker" in navigator && window.isSecureContext) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js", {scope: "./", updateViaCache: "none"}).catch(error => console.warn("Offline caching unavailable:", error)));
}
