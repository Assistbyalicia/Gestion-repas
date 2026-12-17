// Menus & courses — logique de l'appli.
// Mode partagé si config.js contient une URL et une clé Supabase, sinon mode local (ce navigateur).

const cfg = window.APP_CONFIG || {};
const SHARED = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase);
const sb = SHARED ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;
const LOCAL_KEY = "menus-app-v1";

const DAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const PRESENCE_OPTS = [["", "Non renseignée"], ["non", "Absentes"], ["midi", "Midi"], ["soir", "Soir"], ["midi,soir", "Midi + soir"]];

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const monday = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const norm = s => String(s || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const fr = d => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const fmt = n => Math.round((Number(n) || 0) * 100) / 100;

const state = {
  recipes: [],        // {id, name, ingredients:[{name, qty, unit}]}
  days: {},           // "2026-12-07" -> {presence, midi_recipe, midi_text, soir_recipe, soir_text}
  planned: [],        // repas prévus sans jour : {id, recipe_id}
  stock: [],          // {id, name, qty, unit}
  settings: { fille1: "Fille 1", fille2: "Fille 2" },
  filleMonth: (() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d; })(),
  tab: "semaine",
  weekStart: (() => { const x = new Date(); x.setHours(0, 0, 0, 0); return x; })(), // fenêtre de 7 jours glissants, à partir d'aujourd'hui
  courseFrom: iso(new Date()),
  courseTo: iso(addDays(new Date(), 13)),
  editRecipe: null,
  editStock: null,
  draftTagStr: null,
  showAdd: false,
  showStockAdd: false,
  filleDay: null,
  tirage: null,
  openRecipe: null,
  ficheServings: null,  // nb personnes affiché dans la fiche (null = défaut recette)
  ficheChecked: {},     // {recipeId: Set d'index d'ingrédients cochés}
  ficheStep: null,      // index de l'étape en cours
  tagFilter: null,    // tag actif pour filtrer les recettes
  recipeSort: "alpha", // tri: alpha | rating | recent
  showHistory: false, // afficher l'historique des semaines passées
  pendingDelRecipe: null, // id en attente de confirmation de suppression
};

// ---------- Stockage ----------
const persistLocal = () => localStorage.setItem(LOCAL_KEY, JSON.stringify({ recipes: state.recipes, days: state.days, planned: state.planned, stock: state.stock, settings: state.settings }));

async function loadAll() {
  if (!SHARED) {
    const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) || "{}");
    state.recipes = raw.recipes || [];
    state.days = raw.days || {};
    state.planned = raw.planned || [];
    state.stock = raw.stock || [];
    state.settings = { ...state.settings, ...(raw.settings || {}) };
    return;
  }
  const [r, d, s, p, g] = await Promise.all([
    sb.from("recipes").select("*").order("name"),
    sb.from("days").select("*"),
    sb.from("stock").select("*").order("name"),
    sb.from("planned_meals").select("*").order("created_at"),
    sb.from("settings").select("*"),
  ]);
  const err = r.error || d.error || s.error || p.error;
  if (err) throw err;
  state.recipes = r.data;
  state.stock = s.data;
  state.planned = p.data;
  if (!g.error) g.data.forEach(x => { state.settings[x.key] = x.value; });
  state.days = {};
  d.data.forEach(x => { state.days[x.date] = { fille: x.fille || "", fille_midi: x.fille_midi || "", fille_soir: x.fille_soir || "", presence: x.presence, midi_recipe: x.midi_recipe, midi_text: x.midi_text, soir_recipe: x.soir_recipe, soir_text: x.soir_text }; });
}

async function writeDay(k) {
  if (!SHARED) return persistLocal();
  const x = state.days[k] || {};
  const { error } = await sb.from("days").upsert({
    date: k, fille: x.fille || "", fille_midi: x.fille_midi || "", fille_soir: x.fille_soir || "", presence: x.presence || "", midi_recipe: x.midi_recipe || null, midi_text: x.midi_text || "",
    soir_recipe: x.soir_recipe || null, soir_text: x.soir_text || "",
  });
  if (error) throw error;
}

async function writeDays(keys) {
  if (!SHARED) return persistLocal();
  const rows = keys.map(k => { const x = state.days[k] || {}; return {
    date: k, fille: x.fille || "", fille_midi: x.fille_midi || "", fille_soir: x.fille_soir || "", presence: x.presence || "", midi_recipe: x.midi_recipe || null, midi_text: x.midi_text || "",
    soir_recipe: x.soir_recipe || null, soir_text: x.soir_text || "" }; });
  const { error } = await sb.from("days").upsert(rows);
  if (error) throw error;
}

async function writeSetting(key, value) {
  state.settings[key] = value;
  if (!SHARED) return persistLocal();
  const { error } = await sb.from("settings").upsert({ key, value });
  if (error) throw error;
}

const filleName = n => n ? (state.settings["fille" + n] || "Fille " + n) : "";
const filleLabel = f => f === "12" ? filleName("1") + " & " + filleName("2") : filleName(f);

async function writeRecipe(rec) {
  if (!SHARED) { state.recipes = state.recipes.filter(r => r.id !== rec.id).concat(rec); return persistLocal(); }
  const { error } = await sb.from("recipes").upsert({ id: rec.id, name: rec.name, ingredients: rec.ingredients, steps: rec.steps || [], photo: rec.photo || null, servings: rec.servings || 4, tags: rec.tags || [], rating: rec.rating ?? null, prep_time: rec.prep_time ?? null, cook_time: rec.cook_time ?? null, cook_temp: rec.cook_temp ?? null });
  if (error) throw error;
}

async function removeRecipe(id) {
  if (!SHARED) {
    state.recipes = state.recipes.filter(r => r.id !== id);
    Object.values(state.days).forEach(x => { if (x.midi_recipe === id) x.midi_recipe = null; if (x.soir_recipe === id) x.soir_recipe = null; });
    state.planned = state.planned.filter(p => p.recipe_id !== id);
    return persistLocal();
  }
  const { error } = await sb.from("recipes").delete().eq("id", id);
  if (error) throw error;
}

// Stock : un repas placé sur un jour est consommé ; il est rendu s'il revient à « à choisir ».
// dir = -1 consomme, +1 rend. Seuls les ingrédients avec quantité et une ligne de stock correspondante sont touchés.
async function adjustStock(recipeId, dir, people) {
  const rec = state.recipes.find(r => r.id === recipeId);
  if (!rec) return;
  for (const ing of rec.ingredients || []) {
    const q = (Number(ing.qty) || 0) * factorOf(rec, people);
    const item = q && stockOf(ing);
    if (!item) continue;
    item.qty = Math.max(0, Number(item.qty || 0) + dir * q);
    await writeStock(item);
  }
}

// Renommer un produit : le nom suit aussi dans les recettes liées.
async function renameStock(id, name) {
  const item = state.stock.find(x => x.id === id);
  name = String(name || "").trim();
  if (!item || !name || name === item.name) return;
  item.name = name;
  await writeStock(item);
  for (const r of state.recipes) {
    if (!(r.ingredients || []).some(i => i.sid === id)) continue;
    r.ingredients.forEach(i => { if (i.sid === id) i.name = name; });
    await writeRecipe(r);
  }
}

async function movePlanned(id, day) {
  const p = state.planned.find(x => x.id === id);
  if (!p) return;
  p.day = day || null;
  if (!SHARED) persistLocal();
  else { const { error } = await sb.from("planned_meals").update({ day: p.day }).eq("id", id); if (error) throw error; }
  await syncConsumption();
}

// Stock : un repas est consommé une fois son jour passé ; il est rendu si on le remet à un jour à venir ou à choisir.
async function syncConsumption() {
  const today = iso(new Date());
  let changed = false;
  for (const p of state.planned) {
    if (!p.recipe_id) continue;
    const past = !!p.day && p.day < today;
    if (past && !p.consumed) { await adjustStock(p.recipe_id, -1, peopleOf(p)); p.consumed = true; changed = true; }
    else if (!past && p.consumed) { await adjustStock(p.recipe_id, +1, peopleOf(p)); p.consumed = false; changed = true; }
    else continue;
    if (SHARED) { const { error } = await sb.from("planned_meals").update({ consumed: p.consumed }).eq("id", p.id); if (error) throw error; }
  }
  if (changed && !SHARED) persistLocal();
}

async function setPeople(id, n) {
  const p = state.planned.find(x => x.id === id);
  if (!p) return;
  p.people = Number(n) || null;
  if (!SHARED) return persistLocal();
  const { error } = await sb.from("planned_meals").update({ people: p.people }).eq("id", id);
  if (error) throw error;
}

async function setSlot(id, slot) {
  const p = state.planned.find(x => x.id === id);
  if (!p) return;
  p.slot = slot || null;
  if (!SHARED) return persistLocal();
  const { error } = await sb.from("planned_meals").update({ slot: slot || "" }).eq("id", id);
  if (error) throw error;
}

async function addPlanned(recipeId, day, label) {
  const item = { id: uid(), recipe_id: recipeId || null, day: day || null, label: label || "" };
  if (!SHARED) { state.planned.push(item); return persistLocal(); }
  const { error } = await sb.from("planned_meals").insert(item);
  if (error) throw error;
}

async function removePlanned(id) {
  if (!SHARED) { state.planned = state.planned.filter(p => p.id !== id); return persistLocal(); }
  const { error } = await sb.from("planned_meals").delete().eq("id", id);
  if (error) throw error;
}

async function writeStock(item) {
  if (!SHARED) { state.stock = state.stock.filter(s => s.id !== item.id).concat(item); return persistLocal(); }
  const { error } = await sb.from("stock").upsert({ ...item, updated_at: new Date().toISOString() });
  if (error) throw error;
}

async function removeStock(id) {
  if (!SHARED) { state.stock = state.stock.filter(s => s.id !== id); return persistLocal(); }
  const { error } = await sb.from("stock").delete().eq("id", id);
  if (error) throw error;
}

async function refresh() {
  await loadAll();
  await syncConsumption();
  render();
}

// ---------- Calcul des courses ----------
function dayRange(from, to) {
  const out = [];
  const d = new Date(from + "T00:00"), end = new Date(to + "T00:00");
  while (d <= end) { out.push(iso(d)); d.setDate(d.getDate() + 1); }
  return out;
}

function shoppingList(from, to) {
  const need = {};
  const addRecipe = (rec, people) => {
    for (const ing of rec.ingredients || []) {
      const key = norm(ing.name) + "|" + norm(ing.unit);
      need[key] = need[key] || { name: ing.name, unit: ing.unit, qty: 0, estime: false };
      const q = (Number(ing.qty) || 0) * factorOf(rec, people);
      need[key].qty += q || 1; // sans quantité : 1 par défaut
      if (!q) need[key].estime = true;
    }
  };
  // Repas prévus : sans jour, ou placés dans la période
  for (const p of state.planned.filter(x => !x.day || (x.day >= from && x.day <= to))) {
    const rec = state.recipes.find(r => r.id === p.recipe_id);
    if (rec) addRecipe(rec, peopleOf(p));
  }
  return Object.values(need).map(n => {
    const inStock = state.stock
      .filter(s => norm(s.name) === norm(n.name) && (!norm(s.unit) || norm(s.unit) === norm(n.unit)))
      .reduce((a, s) => a + Number(s.qty || 0), 0);
    return { ...n, inStock, toBuy: Math.max(0, n.qty - inStock) };
  }).sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

// ---------- Affichage ----------
function render() {
  const lowCount = state.stock.filter(x => x.min_qty > 0 && Number(x.qty || 0) < Number(x.min_qty)).length;
  document.querySelectorAll("#tabs button").forEach(b => {
    b.classList.toggle("on", b.dataset.tab === state.tab);
    if (b.dataset.tab === "courses") b.innerHTML = "Courses" + (lowCount ? ` <span class="badge">${lowCount}</span>` : "");
  });
  if (state.openRecipe) { $("#view").innerHTML = viewRecipeFiche(); }
  else {
    const views = { semaine: viewWeek, filles: viewFilles, recettes: viewRecipes, stock: viewStock, courses: viewCourses };
    $("#view").innerHTML = views[state.tab]();
  }
  if (state.pendingDelRecipe) {
    const rec = state.recipes.find(r => r.id === state.pendingDelRecipe);
    let overlay = document.getElementById("del-overlay");
    if (!overlay) { overlay = document.createElement("div"); overlay.id = "del-overlay"; document.body.appendChild(overlay); }
    overlay.innerHTML = `<div class="del-dialog"><p>Supprimer <strong>${esc(rec ? rec.name : "")}</strong> ?<br><small>Elle sera retirée des menus.</small></p><div class="del-btns"><button data-act="del-recipe-cancel" class="btn-cancel">Annuler</button><button data-act="del-recipe-confirm" class="btn-danger">Supprimer</button></div></div>`;
    overlay.style.display = "flex";
  } else {
    const overlay = document.getElementById("del-overlay");
    if (overlay) overlay.style.display = "none";
  }
}

// Présence d'un jour : union des créneaux midi et soir.
function girlsOf(k) {
  const dv = state.days[k] || {};
  return [...new Set([dv.fille_midi, dv.fille_soir].filter(Boolean))].flatMap(v => v === "12" ? ["1", "2"] : [v]).filter((v, i, a) => a.indexOf(v) === i).sort();
}
function presenceHint(k) {
  const w = girlsOf(k);
  return w.length === 0 ? "Personne" : w.length === 2 ? "2 filles" : "1 fille : " + filleName(w[0]);
}

// Menu des jours de la semaine affichée, avec qui est présent.
function daySelect(attr, sel) {
  const days = [...Array(7)].map((_, i) => addDays(state.weekStart, i));
  const label = k => { const w = girlsOf(k); return w.length === 0 ? "Personne" : w.length === 2 ? "les 2" : filleName(w[0]); };
  return `<select ${attr} class="pdaysel"><option value="">— à placer —</option>${days.map(d => { const k = iso(d); return `<option value="${k}"${sel === k ? " selected" : ""}>${DAYS[d.getDay()]} ${d.getDate()} · ${esc(label(k))}</option>`; }).join("")}</select>`;
}

// Champ recette : on tape, la liste se filtre ; un nom inconnu crée la recette.
function recipeField() {
  return `<input name="recipe" list="rlist" placeholder="Tape un plat ou un reste…" autocomplete="off" required><datalist id="rlist">${state.recipes.map(r => `<option value="${esc(r.name)}"></option>`).join("")}</datalist>`;
}

// Produit du stock lié à un ingrédient : lien direct (sid), sinon même nom.
function stockOf(ing) {
  return (ing.sid && state.stock.find(x => x.id === ing.sid)) ||
    state.stock.find(x => norm(x.name) === norm(ing.name) && (!norm(x.unit) || norm(x.unit) === norm(ing.unit)));
}
function usedIn(item) {
  return state.recipes.filter(r => (r.ingredients || []).some(i => i.sid === item.id || (!i.sid && norm(i.name) === norm(item.name)))).map(r => r.name).join(", ");
}

// Photo de recette : réduite en JPEG léger, stockée avec la recette.
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 480 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); resolve(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Image illisible")); };
    img.src = url;
  });
}

// Facteur d'échelle : quantités de la recette ramenées au nombre de personnes réglé.
function factorOf(rec, people) { return (Number(people) || 2) / (Number(rec.servings) || 4); }

// Personnes d'un repas : base (toi + ton conjoint) + filles présentes sur son créneau. Un choix 2/3/4 passe avant.
function peopleOf(p, day = p.day) {
  if (p.people) return Number(p.people);
  const base = Number(state.settings.personnes) || 2;
  if (!day) return base;
  const dv = state.days[day] || {};
  const girls = new Set();
  const add = v => { if (v === "12") { girls.add("1"); girls.add("2"); } else if (v) girls.add(v); };
  if (p.slot) add(dv["fille_" + p.slot]); else { add(dv.fille_midi); add(dv.fille_soir); }
  return base + girls.size;
}

// Nombre de personnes d'un repas prévu : 2, 3 ou 4 (vide = réglage par défaut).
function peopleSelect(p) {
  return `<select class="ppl" data-ppl="${p.id}"><option value="">Auto (${peopleOf(p)})</option>${[2, 3, 4].map(n => `<option value="${n}"${Number(p.people) === n ? " selected" : ""}>${n} pers.</option>`).join("")}</select>`;
}

// Ingrédients d'une recette, sur une ligne.
function ingLine(rec) {
  if (!rec) return "";
  if (!(rec.ingredients || []).length) return "Pas encore d'ingrédients";
  return rec.ingredients.map(i => esc(i.name) + (Number(i.qty) ? " " + fmt(i.qty) + (i.unit ? " " + esc(i.unit) : "") : "")).join(" · ");
}

// Depuis quand ce plat a été fait (repas à une date passée ou aujourd'hui).
function lastMadeLabel(recipeId) {
  const t = iso(new Date());
  const past = state.planned.filter(x => x.recipe_id === recipeId && x.day && x.day <= t).map(x => x.day).sort();
  if (!past.length) return "jamais faite";
  const diff = Math.round((new Date(t + "T00:00") - new Date(past[past.length - 1] + "T00:00")) / 86400000);
  return diff === 0 ? "faite aujourd'hui" : `faite il y a ${diff} j`;
}
function lastMadeShort(recipeId) {
  const t = iso(new Date());
  const past = state.planned.filter(x => x.recipe_id === recipeId && x.day && x.day <= t).map(x => x.day).sort();
  if (!past.length) return "jamais";
  const diff = Math.round((new Date(t + "T00:00") - new Date(past[past.length - 1] + "T00:00")) / 86400000);
  if (diff === 0) return "auj.";
  if (diff < 7) return `${diff}j`;
  if (diff < 31) return `${Math.round(diff/7)}sem.`;
  return `${Math.round(diff/30)}mois`;
}
function isPlannedThisWeek(recipeId) {
  const from = iso(state.weekStart), to = iso(addDays(state.weekStart, 6));
  return state.planned.some(x => x.recipe_id === recipeId && x.day && x.day >= from && x.day <= to);
}
function seasonTags() {
  const m = new Date().getMonth() + 1;
  if (m === 12 || m <= 2) return ["hiver"];
  if (m <= 5) return ["été"]; // printemps → légumes frais → été ok
  if (m <= 8) return ["été", "barbecue"];
  return ["hiver"];
}

// Nom d'un repas prévu : recette cliquable, ou repas libre (texte).
function mealName(p) {
  const rec = state.recipes.find(r => r.id === p.recipe_id);
  return rec ? recLink(rec) : `<b>${esc(p.label || "Repas")}</b>`;
}

// Nom de recette cliquable : ouvre la fiche.
function recLink(rec) {
  return rec ? `<button class="link" data-act="open-recipe" data-id="${rec.id}">${esc(rec.name)}</button>` : "<b>Recette supprimée</b>";
}


// Étoiles de notation d'une recette (1-5).
function starsHtml(rating, recId, editable = false) {
  return [1, 2, 3, 4, 5].map(n =>
    `<button class="star${(rating || 0) >= n ? " on" : ""}" data-act="rate" data-id="${recId}" data-n="${n}"${editable ? "" : " disabled"} title="${n} étoile${n > 1 ? "s" : ""}">★</button>`
  ).join("");
}

// Chips de tags d'une recette.
function tagsHtml(tags) {
  return (tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join("");
}

// Fiche recette pleine page : ingrédients cochables, étapes interactives, ajustement portions.
function viewRecipeFiche() {
  const rec = state.recipes.find(r => r.id === state.openRecipe);
  if (!rec) return `<div class="card"><p class="sub">Recette introuvable.</p><button data-act="close-recipe">← Retour</button></div>`;

  const servings = state.ficheServings ?? (Number(rec.servings) || 4);
  const factor = servings / (Number(rec.servings) || 4);
  const checked = state.ficheChecked[rec.id] || new Set();

  const ingsHtml = (rec.ingredients || []).length
    ? `<ul class="fiche-ing-list">${rec.ingredients.map((i, idx) => {
        const done = checked.has(idx);
        const qty = Number(i.qty) ? fmt(Number(i.qty) * factor) + (i.unit ? " " + esc(i.unit) : "") : "";
        return `<li class="fiche-ing${done ? " done" : ""}" data-act="fiche-ing-check" data-idx="${idx}">
          <span class="fiche-ing-check">${done ? "✓" : ""}</span>
          <span class="fiche-ing-name">${esc(i.name)}</span>
          ${qty ? `<span class="fiche-ing-qty">${qty}</span>` : ""}
        </li>`;
      }).join("")}</ul>`
    : `<p class="sub">Pas encore d'ingrédients.</p>`;

  const stepsHtml = (rec.steps || []).length
    ? `<ol class="fiche-steps">${rec.steps.map((s, idx) => {
        const cur = state.ficheStep === idx;
        return `<li class="fiche-step${cur ? " cur" : ""}" data-act="fiche-step" data-idx="${idx}">${esc(s)}</li>`;
      }).join("")}</ol>`
    : "";

  const pplBtns = [1,2,3,4,5,6,8].map(n =>
    `<button class="ppl-btn${servings === n ? " on" : ""}" data-act="fiche-ppl" data-n="${n}">${n}</button>`
  ).join("");

  return `<div class="fiche-page">
    <div class="fiche-topbar">
      <button class="btn-back" data-act="close-recipe">← Recettes</button>
      <div class="fiche-topbar-actions">
        ${rec.recipe_url ? `<a href="${esc(rec.recipe_url)}" target="_blank" rel="noopener" class="btn-link">🔗 Source</a>` : ""}
        <button data-act="edit-from-modal" data-id="${rec.id}">✏️ Modifier</button>
      </div>
    </div>
    ${rec.photo ? `<img class="fiche-photo" src="${rec.photo}" alt="">` : ""}
    <div class="fiche-body">
      <h2 class="fiche-title">${esc(rec.name)}</h2>
      <div class="fiche-meta">${starsHtml(rec.rating, rec.id, true)}${tagsHtml(rec.tags)}<span class="sub">${lastMadeLabel(rec.id)}</span></div>
      ${(rec.prep_time || rec.cook_time || rec.cook_temp) ? `<div class="fiche-times">${rec.prep_time ? `<span>⏱ Prépa : ${rec.prep_time} min</span>` : ""}${rec.cook_time ? `<span>🔥 Cuisson : ${rec.cook_time} min</span>` : ""}${rec.cook_temp ? `<span>🌡 ${rec.cook_temp} °C</span>` : ""}</div>` : ""}
      <div class="fiche-ppl-row">
        <span class="fiche-ppl-lbl">Personnes :</span>
        <div class="fiche-ppl-btns">${pplBtns}</div>
      </div>
      <h3 class="fiche-section-title">Ingrédients</h3>
      ${ingsHtml}
      ${stepsHtml ? `<h3 class="fiche-section-title">Préparation</h3>${stepsHtml}` : ""}
    </div>
  </div>`;
}

// Choix rapide d'un créneau : une touche pour aucune, Roxanne, Elena ou les deux.
function pickRow(k, slot, label) {
  const cur = (state.days[k] || {})["fille_" + slot] || "";
  const btn = (v, t) => `<button class="pick${cur === v ? " on" : ""}" data-act="set-slot" data-k="${k}" data-slot="${slot}" data-v="${v}">${t}</button>`;
  return `<div class="pick-line"><span class="pick-lbl">${label}</span>${btn("", "Aucune")}${btn("1", esc(filleName("1")))}${btn("2", esc(filleName("2")))}${btn("12", "Les deux")}</div>`;
}

// Cases à cocher : une ligne par fille, Midi et Soir.
function presBoxes(k) {
  const dv = state.days[k] || {};
  const has = (slot, g) => { const v = dv["fille_" + slot] || ""; return v === "12" || v === g; };
  return [1, 2].map(g => `<div class="pres-row"><span>${esc(filleName(String(g)))}</span><label><input type="checkbox" data-day="${k}" data-girl="${g}" data-slot="midi"${has("midi", String(g)) ? " checked" : ""}> Midi</label><label><input type="checkbox" data-day="${k}" data-girl="${g}" data-slot="soir"${has("soir", String(g)) ? " checked" : ""}> Soir</label></div>`).join("");
}

// Présence pour le midi ou le soir d'un repas prévu.
function slotHint(p) {
  if (!p.day) return "";
  if (!p.slot) return presenceHint(p.day);
  const v = (state.days[p.day] || {})["fille_" + p.slot] || "";
  return v === "12" ? "2 filles" : v ? "1 fille : " + filleName(v) : "Personne";
}
function slotBoxes(p) {
  return `<label class="sbox"><input type="checkbox" data-sbox="${p.id}" data-val="midi"${p.slot === "midi" ? " checked" : ""}> Midi</label><label class="sbox"><input type="checkbox" data-sbox="${p.id}" data-val="soir"${p.slot === "soir" ? " checked" : ""}> Soir</label>`;
}
function slotSelect(p) {
  return `<select class="pslot" data-pslot="${p.id}"><option value="">midi ou soir ?</option><option value="midi"${p.slot === "midi" ? " selected" : ""}>Midi</option><option value="soir"${p.slot === "soir" ? " selected" : ""}>Soir</option></select>`;
}


// Bannière « ce soir » : repas prévu aujourd'hui au soir, avec ingrédients à sortir.
function bannerCeSoir() {
  const today = iso(new Date());
  const soirMeals = state.planned.filter(p => p.day === today && (!p.slot || p.slot === "soir"));
  const midiMeals = state.planned.filter(p => p.day === today && p.slot === "midi");
  if (!soirMeals.length && !midiMeals.length) return "";
  const mealBlock = (meals, label) => meals.map(p => {
    const rec = state.recipes.find(r => r.id === p.recipe_id);
    const ings = (rec && rec.ingredients || []).map(i => esc(i.name)).join(", ");
    return `<div class="cesoir-meal"><b>${esc(rec ? rec.name : p.label || "Repas")}</b> · ${peopleOf(p)} pers.${ings ? `<span class="sub"> — ${ings}</span>` : ""}</div>`;
  }).join("");
  return `<div class="card cesoir">
    <b>🍽️ Aujourd'hui</b>
    ${midiMeals.length ? `<div class="cesoir-slot"><span class="cesoir-label">Midi :</span>${mealBlock(midiMeals, "midi")}</div>` : ""}
    ${soirMeals.length ? `<div class="cesoir-slot"><span class="cesoir-label">Soir :</span>${mealBlock(soirMeals, "soir")}</div>` : ""}
  </div>`;
}

// Section historique : 3 semaines passées, compactes.
function historySection() {
  const today = iso(new Date());
  const weeks = [];
  for (let w = 1; w <= 3; w++) {
    const ws = addDays(state.weekStart, -7 * w);
    const we = addDays(ws, 6);
    const wsIso = iso(ws), weIso = iso(we);
    const meals = state.planned.filter(p => p.day && p.day >= wsIso && p.day <= weIso).sort((a, b) => a.day < b.day ? -1 : 1);
    if (meals.length) weeks.push({ ws, we, wsIso, weIso, meals });
  }
  if (!weeks.length) return "";
  const rows = weeks.map(({ ws, we, meals }) =>
    `<div class="hist-week"><div class="hist-title">Du ${fr(ws)} au ${fr(we)}</div><div class="hist-meals">${
      meals.map(p => {
        const rec = state.recipes.find(r => r.id === p.recipe_id);
        const d = new Date(p.day + "T00:00");
        return `<span class="hist-item"><span class="hist-day">${DAYS[d.getDay()].slice(0, 3)}</span> ${esc(rec ? rec.name : p.label || "Repas")}</span>`;
      }).join("")
    }</div></div>`
  ).join("");
  return `<details class="card hist-box"${state.showHistory ? " open" : ""}><summary data-act="toggle-history"><b>Semaines passées</b> (${weeks.reduce((a, w) => a + w.meals.length, 0)} repas)</summary>${rows}</details>`;
}

async function markDone(id) {
  const p = state.planned.find(x => x.id === id);
  if (!p || p.consumed) return;
  const yesterday = iso(addDays(new Date(), -1));
  p.day = yesterday;
  if (!SHARED) persistLocal();
  else { const { error } = await sb.from("planned_meals").update({ day: yesterday }).eq("id", id); if (error) throw error; }
  await syncConsumption();
}

function viewWeek() {
  const start = state.weekStart, end = addDays(start, 6);
  const days = [...Array(7)].map((_, i) => addDays(start, i));
  const todayIso = iso(new Date());

  const presenceStrip = days.map(d => {
    const k = iso(d), dv = state.days[k] || {};
    const fMidi = dv.fille_midi || "", fSoir = dv.fille_soir || "";
    const mkSel = (slot, cur) => `<select class="fsel fsel-sm" data-day="${k}" data-fslot="${slot}" title="${slot === "fille_midi" ? "Midi" : "Soir"}"><option value="">—</option><option value="1"${cur==="1"?" selected":""}>${esc(filleName("1"))}</option><option value="2"${cur==="2"?" selected":""}>${esc(filleName("2"))}</option><option value="12"${cur==="12"?" selected":""}>Les deux</option></select>`;
    return `<div class="day-chip${k === todayIso ? " today" : ""}"><b>${DAYS[d.getDay()].slice(0,3)} ${d.getDate()}</b><div class="fsel-pair"><span class="fsel-lbl">🌞</span>${mkSel("fille_midi", fMidi)}</div><div class="fsel-pair"><span class="fsel-lbl">🌙</span>${mkSel("fille_soir", fSoir)}</div></div>`;
  }).join("");

  const sIso = iso(start), eIso = iso(end);
  const weekMeals = state.planned.filter(p => !p.day || (p.day >= sIso && p.day <= eIso));

  const dayOptions = (selected) => `<option value="">Sans jour</option>` + days.map(d => {
    const k = iso(d), dv = state.days[k] || {};
    const f = dv.fille_midi || dv.fille_soir || "";
    const extra = f ? ` (${f === "12" ? "2 filles" : "1 fille"})` : "";
    return `<option value="${k}"${selected===k?" selected":""}>${DAYS[d.getDay()].slice(0,3)} ${d.getDate()}${extra}</option>`;
  }).join("");

  const tirageHtml = state.tirage && weekMeals.some(p => p.id === state.tirage)
    ? (() => {
        const tp = weekMeals.find(p => p.id === state.tirage);
        const tr = tp && state.recipes.find(r => r.id === tp.recipe_id);
        return `<div class="tirage"><span>Suggestion : <b>${esc(tr ? tr.name : (tp && tp.label) || "Repas")}</b></span><button data-act="tirage">Relancer</button><button data-act="tirage-close">Fermer</button></div>`;
      })()
    : "";

  const mealRows = weekMeals.length
    ? weekMeals.map(p => {
        const rec = state.recipes.find(r => r.id === p.recipe_id);
        const done = !!p.consumed;
        return `<div class="meal-row${done ? " done" : ""}"><div class="meal-info"><span class="meal-name">${rec ? recLink(rec) : esc(p.label || "Repas")}</span>${rec ? `<span class="sub">${esc(lastMadeLabel(rec.id))}</span>` : ""}</div><div class="meal-controls"><select class="day-sel" data-pday="${p.id}">${dayOptions(p.day || "")}</select><span class="ppl-badge">${peopleOf(p)} pers.</span>${done ? `<span class="done-badge">✓ Fait</span>` : `<button class="btn-done" data-act="mark-done" data-id="${p.id}">✓ Fait</button>`}<button class="icon-btn" data-act="del-planned" data-id="${p.id}" title="Retirer">🗑</button></div></div>`;
      }).join("")
    : `<p class="sub" style="margin:12px 0">Aucun repas pour cette semaine — ajoutes-en ci-dessous.</p>`;

  return `${bannerCeSoir()}
    <div class="bar week-nav"><button data-act="prev">←</button><b>Du ${fr(start)} au ${fr(end)}</b><button data-act="next">→</button><button data-act="today">Aujourd'hui</button></div>
    <div class="card presence-card"><div class="presence-strip">${presenceStrip}</div></div>
    <div class="card">
      <div class="bar" style="margin-bottom:8px"><h2 style="margin:0">Repas de la semaine (${weekMeals.length})</h2><button data-act="tirage">🎲 Tirer au sort</button></div>
      ${tirageHtml}
      <form data-form="planned" class="row add-meal-form">${recipeField()}<button class="primary" type="submit">+ Ajouter</button></form>
      <div class="meal-list">${mealRows}</div>
    </div>
    ${historySection()}`;
}

// Planning : repas prévus, avec leur jour et le report à la semaine prochaine.

// Présence des filles : un mois, un clic par jour (aucune → fille 1 → fille 2).
function viewFillesCal() {
  const m = state.filleMonth, y = m.getFullYear(), mo = m.getMonth();
  const first = monday(m), last = new Date(y, mo + 1, 0);
  const cls = v => v === "12" ? "f12" : v === "1" ? "f1" : v === "2" ? "f2" : "none";
  let cells = ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"].map(x => `<div class="cal-h">${x}</div>`).join("");
  for (let d = new Date(first); d <= last || d.getDay() !== 1; d = addDays(d, 1)) {
    const k = iso(d), dv = state.days[k] || {}, out = d.getMonth() !== mo;
    cells += `<button class="cal-d${out ? " out" : ""}${state.filleDay === k ? " picked" : ""}" data-act="pick-day" data-k="${k}"><b>${d.getDate()}</b><i class="band ${cls(dv.fille_midi)}" title="Midi"></i><i class="band ${cls(dv.fille_soir)}" title="Soir"></i></button>`;
  }
  const legend = `<div class="legend-l"><span class="tile none mini">Personne</span><span class="tile f1 mini">${esc(filleName("1"))}</span><span class="tile f2 mini">${esc(filleName("2"))}</span><span class="tile f12 mini">Les deux</span></div>`;
  return `<div class="bar"><button data-act="fprev">←</button><b>${MONTHS[mo]} ${y}</b><button data-act="fnext">→</button></div>
    ${legend}
    <p class="sub">Haut de la case : midi. Bas de la case : soir. Pour modifier un jour, utilise Semaine ou une période ci-dessous.</p>
    <div class="cal">${cells}</div>
    ${state.filleDay ? `<div class="card pick-panel"><b>${new Date(state.filleDay + "T00:00").getDate()} ${MONTHS[new Date(state.filleDay + "T00:00").getMonth()]}</b><div class="pick-boxes">${pickRow(state.filleDay, "midi", "Midi")}${pickRow(state.filleDay, "soir", "Soir")}</div><button data-act="close-day">Fermer</button></div>` : ""}
    <div class="card" style="margin-top:14px"><h2>Remplir une période</h2>
      <form data-form="fille-range" class="bar">
        <input type="date" name="from" required><input type="date" name="to" required>
        <label style="display:inline-flex;gap:4px;align-items:center">Midi <select name="fm"><option value="">aucune</option><option value="1">${esc(filleName("1"))}</option><option value="2">${esc(filleName("2"))}</option><option value="12">les deux</option></select></label>
        <label style="display:inline-flex;gap:4px;align-items:center">Soir <select name="fs"><option value="">aucune</option><option value="1">${esc(filleName("1"))}</option><option value="2">${esc(filleName("2"))}</option><option value="12">les deux</option></select></label>
        <button class="primary" type="submit">Appliquer</button>
      </form></div>`;
}

function viewFilles() { return viewFillesCal(); }

// Liste des recettes filtrée par la recherche (nom ou ingrédient) et par tag.
function recipeListHtml() {
  const q = norm(state.recipeQuery || "");
  let list = state.recipes.filter(x => !q || norm(x.name).includes(q) || (x.ingredients || []).some(i => norm(i.name).includes(q)));
  if (state.tagFilter) list = list.filter(x => (x.tags || []).some(t => norm(t) === state.tagFilter));
  if (state.recipeSort === "rating") list = [...list].sort((a, b) => (b.rating || 0) - (a.rating || 0) || a.name.localeCompare(b.name, "fr"));
  else if (state.recipeSort === "recent") {
    const lastMade = id => { const t = iso(new Date()); return state.planned.filter(x => x.recipe_id === id && x.day && x.day <= t).map(x => x.day).sort().pop() || ""; };
    list = [...list].sort((a, b) => lastMade(b.id).localeCompare(lastMade(a.id)) || a.name.localeCompare(b.name, "fr"));
  } else if (state.recipeSort === "jamais") {
    const neverMade = id => !state.planned.some(x => x.recipe_id === id && x.day && x.day <= iso(new Date()));
    list = [...list].sort((a, b) => Number(neverMade(b.id)) - Number(neverMade(a.id)) || a.name.localeCompare(b.name, "fr"));
  } else list = [...list].sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const isFiltered = !!(state.tagFilter || (state.recipeQuery || "").trim());
  const countLine = isFiltered ? `<div class="rec-count">${list.length} recette${list.length !== 1 ? "s" : ""}</div>` : "";
  if (!list.length) return countLine + '<div class="sub" style="padding:12px 0">Aucune recette trouvée.</div>';
  return countLine + `<div class="rec-grid">${list.map(x => {
    const planned = isPlannedThisWeek(x.id);
    return `<div class="rec-card${planned ? " rec-card-planned" : ""}">
    <button class="rec-card-open" data-act="open-recipe" data-id="${x.id}">
      ${x.photo ? `<img class="rec-card-photo" src="${x.photo}" alt="">` : '<div class="rec-card-photo rec-card-nophoto">🍽</div>'}
      ${planned ? '<span class="rec-planned-badge">📅</span>' : ""}
    </button>
    <div class="rec-card-body">
      <button class="rec-card-name" data-act="open-recipe" data-id="${x.id}">${esc(x.name)}</button>
      <div class="rec-card-sub">${lastMadeShort(x.id)}</div>
      <div class="rec-card-stars">${starsHtml(x.rating, x.id, true)}</div>
    </div>
    <div class="rec-card-actions">
      <button class="icon-btn" data-act="quick-plan" data-id="${x.id}" title="Ajouter au menu">+</button>
      <button class="icon-btn" data-act="edit-recipe" data-id="${x.id}" title="Modifier">✏️</button>
      <button class="icon-btn" data-act="del-recipe" data-id="${x.id}" title="Supprimer">🗑</button>
    </div>
  </div>`;
  }).join("")}</div>`;
}

const DEFAULT_UNITS = "g,kg,ml,cl,l,pièce,paquet,pot,boîte,tranche,sachet,c. à soupe,c. à café,gousse,botte";
function unitList() { return (state.settings.units ?? DEFAULT_UNITS).split(",").map(x => x.trim()).filter(Boolean); }

function viewRecipes() {
  // — FORMULAIRE (ajout ou modification) —
  if (state.editRecipe !== null) {
    if (state.draftFor !== state.editRecipe) {
      const cur = state.recipes.find(x => x.id === state.editRecipe);
      state.draftFor = state.editRecipe;
      state.draftName = null;
      state.draftTagStr = null;
      state.draftServings = cur ? cur.servings || 4 : 4;
      state.draftIngs = cur ? (cur.ingredients || []).map(i => ({ name: i.name, qty: i.qty || "", unit: i.unit || "" })) : [];
      if (!state.draftIngs.length) state.draftIngs = [{ name: "", qty: "", unit: "" }];
      state.draftSteps = cur ? (cur.steps || []).join("\n") : "";
    }
    const r = state.recipes.find(x => x.id === state.editRecipe) || { name: "", tags: [], rating: null };
    const allTags = [...new Set(state.recipes.flatMap(x => x.tags || []))].sort((a, b) => a.localeCompare(b, "fr"));
    const stockList = [...new Set(state.stock.map(x => x.name))].map(n => `<option value="${esc(n)}"></option>`).join("");
    const rows = state.draftIngs.map((i, idx) => `<div class="row ingrow">
      <input name="ing_name" list="stocklist" value="${esc(i.name)}" placeholder="Ingrédient" autocomplete="off">
      <input name="ing_qty" type="number" step="any" min="0" class="qty" value="${esc(i.qty)}" placeholder="Qté">
      <select name="ing_unit" class="unit"><option value="">—</option>${[...new Set([...unitList(), i.unit].filter(Boolean))].map(u => `<option value="${esc(u)}"${u === i.unit ? " selected" : ""}>${esc(u)}</option>`).join("")}</select>
      <button type="button" data-act="ing-del" data-i="${idx}">✕</button></div>`).join("");
    return `<div>
      <div class="bar" style="margin-bottom:12px">
        <button data-act="new-recipe" class="btn-back">← Recettes</button>
        <h2 style="margin:0">${state.editRecipe ? "Modifier la recette" : "Nouvelle recette"}</h2>
      </div>
      <form data-form="recipe" class="card">
        <input name="name" placeholder="Nom du plat" value="${esc(state.draftName ?? r.name)}" required>
        ${allTags.length ? `<div class="tag-picker">${allTags.map(t => { const on = (state.draftTagStr !== null ? state.draftTagStr : (r.tags || []).join(", ")).split(",").map(x => norm(x.trim())).includes(norm(t)); return `<button type="button" class="tag${on ? " on" : ""}" data-act="form-tag" data-tag="${esc(t)}">${esc(t)}</button>`; }).join("")}</div>` : ""}
        <input name="tags" placeholder="Nouveau tag… (virgules)" value="${esc(state.draftTagStr !== null ? state.draftTagStr : (r.tags || []).join(", "))}">
        <label>Pour combien de personnes</label>
        <input name="servings" type="number" min="1" step="1" value="${state.draftServings ?? r.servings ?? 4}">
        <label>Temps de préparation (min)</label>
        <input name="prep_time" type="number" min="0" step="1" value="${r.prep_time ?? ""}" placeholder="optionnel">
        <label>Temps de cuisson (min)</label>
        <input name="cook_time" type="number" min="0" step="1" value="${r.cook_time ?? ""}" placeholder="optionnel">
        <label>Température de cuisson (°C)</label>
        <input name="cook_temp" type="number" min="0" step="1" value="${r.cook_temp ?? ""}" placeholder="optionnel">
        <div class="row"><input type="file" name="photo" accept="image/*" style="width:auto">${r.photo ? `<img class="thumb" src="${r.photo}" alt="">` : ""}</div>
        <label>Ingrédients <span class="sub">(un nouveau nom crée le produit au stock)</span></label>
        <datalist id="stocklist">${stockList}</datalist>
        ${rows}
        <div class="bar"><button type="button" data-act="ing-add">+ Ingrédient</button></div>
        <label>Étapes de préparation <span class="sub">(une par ligne)</span></label>
        <textarea name="steps" rows="6" placeholder="Étape 1…&#10;Étape 2…" style="width:100%;box-sizing:border-box">${esc(state.draftSteps ?? (state.recipes.find(x => x.id === state.editRecipe) ? (state.recipes.find(x => x.id === state.editRecipe).steps || []).join("\n") : ""))}</textarea>
        <div class="bar"><button class="primary" type="submit">Enregistrer</button>
          ${state.editRecipe ? '<button type="button" data-act="del-recipe" data-id="' + state.editRecipe + '">Supprimer</button>' : ""}</div>
      </form>
    </div>`;
  }

  // — LISTE —
  const allTags = [...new Set(state.recipes.flatMap(x => x.tags || []))].sort((a, b) => a.localeCompare(b, "fr"));
  const tagChips = allTags.length ? `<div class="tag-chips">${allTags.map(t => `<button class="tag-chip${state.tagFilter === norm(t) ? " on" : ""}" data-act="tag-filter" data-tag="${esc(t)}">${esc(t)}</button>`).join("")}</div>` : "";
  const sortBtns = [["alpha","A→Z"],["rating","★ Note"],["recent","Récentes"],["jamais","Jamais faites"]].map(([v,l]) =>
    `<button class="sort-btn${state.recipeSort === v ? " on" : ""}" data-act="sort-recipes" data-v="${v}">${l}</button>`).join("");
  const sTags = seasonTags();
  const suggestions = state.recipes.filter(x => (x.tags || []).some(t => sTags.includes(t))).sort(() => Math.random() - .5).slice(0, 4);
  const suggHtml = suggestions.length ? `<div class="sugg-section"><div class="sugg-label">🌿 Idées de saison</div><div class="sugg-row">${suggestions.map(x => `<button class="sugg-chip" data-act="open-recipe" data-id="${x.id}">${esc(x.name)}</button>`).join("")}</div></div>` : "";
  return `<div>
    <div class="bar" style="margin-bottom:10px">
      <h2 style="margin:0">Recettes (${state.recipes.length})</h2>
      <button class="primary" data-act="show-add-recipe">+ Nouvelle</button>
    </div>
    <input class="rq" data-rq placeholder="Rechercher une recette ou un ingrédient…" value="${esc(state.recipeQuery || "")}" style="width:100%;box-sizing:border-box;margin-bottom:8px">
    <div class="sort-row">${sortBtns}</div>
    ${tagChips}
    ${suggHtml}
    <div id="rlist">${recipeListHtml()}</div>
    <details class="card units-box" style="margin-top:8px"><summary class="sub">Réglages : personnes, unités</summary>
      <label>Personnes de base</label><input type="number" min="1" data-personnes value="${state.settings.personnes ?? 2}">
      <input data-units value="${esc(state.settings.units ?? DEFAULT_UNITS)}"></details>
  </div>`;
}

// Garde ce qui est tapé dans le formulaire avant de le redessiner.
function readDraft() {
  const f = document.querySelector('form[data-form="recipe"]');
  if (!f) return;
  const fd = new FormData(f), ns = fd.getAll("ing_name"), qs = fd.getAll("ing_qty"), us = fd.getAll("ing_unit");
  state.draftName = String(fd.get("name") || "");
  state.draftTagStr = String(fd.get("tags") || "");
  state.draftServings = fd.get("servings") || 4;
  state.draftIngs = ns.map((n, i) => ({ name: n, qty: qs[i] || "", unit: us[i] || "" }));
  state.draftSteps = String(fd.get("steps") || "");
}

// Liste du stock filtrée par la recherche.
function stockListHtml() {
  const q = norm(state.stockQuery || "");
  const list = state.stock.filter(x => !q || norm(x.name).includes(q));
  const units = unitList();
  if (!list.length) return '<div class="sub">Aucun produit trouvé.</div>';
  const knownCats = [...new Set(state.stock.map(x => x.category || "").filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
  const groups = {};
  for (const x of list) { const c = x.category || ""; (groups[c] = groups[c] || []).push(x); }
  const cats = Object.keys(groups).sort((a, b) => !a ? 1 : !b ? -1 : a.localeCompare(b, "fr"));
  const rowHtml = x => {
    const hasMin = Number(x.min_qty) > 0, qty = Number(x.qty || 0);
    const low = hasMin && qty < Number(x.min_qty);
    const pct = hasMin ? Math.min(100, Math.round(qty / Number(x.min_qty) * 100)) : null;
    const dot = `<span class="dot ${hasMin ? (low ? "dot-red" : "dot-green") : "dot-gray"}"></span>`;
    const bar = pct !== null ? `<div class="stock-bar"><div class="stock-bar-fill${low ? " low" : ""}" style="width:${pct}%"></div></div>` : "";
    return `<tr>
      <td class="sc-name">${dot}<input class="sname inline-edit" value="${esc(x.name)}" data-sname="${x.id}">${bar}</td>
      <td class="sc-qty"><input class="qty" type="number" step="any" min="0" value="${qty}" data-stock="${x.id}"><select class="unit-sm" data-sunit="${x.id}"><option value="">—</option>${[...new Set([...units, x.unit].filter(Boolean))].map(u => `<option value="${esc(u)}"${u === x.unit ? " selected" : ""}>${esc(u)}</option>`).join("")}</select></td>
      <td class="sc-min"><input class="min-qty" type="number" step="any" value="${x.min_qty ?? ""}" placeholder="—" data-minqty="${x.id}"></td>
      <td class="sc-cat"><select class="cat-sel" data-scat="${x.id}"><option value="">Sans catégorie</option>${knownCats.map(c => `<option value="${esc(c)}"${x.category === c ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></td>
      <td><button class="icon-btn" data-act="del-stock" data-id="${x.id}" title="Retirer">🗑</button></td>
    </tr>`;
  };
  return cats.map(cat => {
    const items = groups[cat];
    const lowCount = items.filter(x => Number(x.min_qty) > 0 && Number(x.qty || 0) < Number(x.min_qty)).length;
    const badge = lowCount ? `<span class="cat-badge">${lowCount} bas</span>` : "";
    return `<details class="cat-group" open><summary class="cat-title">${cat ? esc(cat) : "Sans catégorie"} <span class="sub">(${items.length})</span>${badge}</summary>
      <table class="stock-table"><thead><tr><th>Produit</th><th>Quantité</th><th>Min</th><th>Catégorie</th><th></th></tr></thead><tbody>${items.map(rowHtml).join("")}</tbody></table></details>`;
  }).join("");
}

function stockAddModal() {
  const s = state.stock.find(x => x.id === state.editStock) || { name: "", qty: "", unit: "" };
  return `<div class="modal-bg" data-act="close-stock-modal"><div class="modal" role="dialog" onclick="event.stopPropagation()">
    <h2>Ajouter au stock</h2>
    <form data-form="stock">
      <input name="name" placeholder="Produit" value="${esc(s.name)}" required>
      <div class="row"><input name="qty" type="number" step="any" min="0" placeholder="Quantité" value="${s.qty}"><select name="unit"><option value="">—</option>${[...new Set([...unitList(), s.unit].filter(Boolean))].map(u => `<option value="${esc(u)}"${u === s.unit ? " selected" : ""}>${esc(u)}</option>`).join("")}</select></div>
      <div class="bar"><button class="primary" type="submit">Enregistrer</button></div>
    </form>
    <div class="bar" style="margin-top:4px"><button data-act="close-stock-modal">Annuler</button></div>
  </div></div>`;
}

function viewStock() {
  return `<div>
    <div class="bar" style="margin-bottom:10px"><h2 style="margin:0">Stock (${state.stock.length})</h2><button class="primary" data-act="open-stock-modal">+ Ajouter</button></div>
    <input class="rq" data-sq placeholder="Rechercher un produit…" value="${esc(state.stockQuery || "")}">
    <div id="slist">${stockListHtml()}</div>
    ${state.showStockAdd ? stockAddModal() : ""}
  </div>`;
}

function viewCourses() {
  const lowStock = state.stock.filter(x => x.min_qty > 0 && Number(x.qty || 0) < Number(x.min_qty));
  const lowSection = lowStock.length ? `<div class="card low-stock"><b>⚠️ Stock bas (${lowStock.length})</b><div class="low-list">${lowStock.map(x => `<span>${esc(x.name)} : ${fmt(x.qty)} / min ${fmt(x.min_qty)} ${esc(x.unit || "")}</span>`).join("")}</div></div>` : "";
  const list = shoppingList(state.courseFrom, state.courseTo).filter(i => i.toBuy > 0);
  const coches = [];
  const rows = list.map(i => {
    const key = norm(i.name) + "|" + norm(i.unit), c = coches.includes(key);
    return `<tr class="${c ? "done" : ""}"><td><label><input type="checkbox" data-check="${esc(key)}"${c ? " checked" : ""}> ${esc(i.name)}${i.estime ? ' <span class="sub">(1 par défaut)</span>' : ""}</label></td><td>${fmt(i.qty)} ${esc(i.unit)}</td><td>${fmt(i.inStock)} ${esc(i.unit)}</td><td><b>${fmt(i.toBuy)} ${esc(i.unit)}</b></td></tr>`;
  }).join("");
  return `${lowSection}<div class="bar"><label>Du <input type="date" data-course="courseFrom" value="${state.courseFrom}"></label>
      <label>au <input type="date" data-course="courseTo" value="${state.courseTo}"></label>
      <button data-act="print">Imprimer</button></div>
    ${list.length ? `<table><thead><tr><th>Ingrédient</th><th>Besoin</th><th>En stock</th><th>À acheter</th></tr></thead><tbody>${rows}</tbody></table>`
      : '<div class="sub">Aucun ingrédient pour cette période. Ajoute des recettes aux menus.</div>'}`;
}

// ---------- Actions ----------
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2600); }

async function run(fn, ok) {
  try { await fn(); if (ok) toast(ok); } catch (e) { toast("Erreur : " + (e.message || e)); }
}

// Recherche de recettes : la liste se filtre pendant la saisie, sans perdre le champ.
document.addEventListener("input", e => {
  if (e.target.dataset.sq !== undefined) {
    state.stockQuery = e.target.value;
    const l = document.getElementById("slist");
    if (l) l.innerHTML = stockListHtml();
    return;
  }
  if (e.target.dataset.rq === undefined) return;
  state.recipeQuery = e.target.value;
  const l = document.getElementById("rlist");
  if (l) l.innerHTML = recipeListHtml();
});

function onChange(e) {
  const t = e.target;
  if (t.dataset.tagsel !== undefined) { state.tagFilter = t.value || null; return render(); }
  if (t.dataset.scat !== undefined) { const item = state.stock.find(s => s.id === t.dataset.scat); if (item) return run(async () => { item.category = t.value.trim(); await writeStock(item); render(); }, "Catégorie mise à jour"); }
  if (t.dataset.personnes !== undefined) {
    return run(() => writeSetting("personnes", String(Math.max(1, parseInt(t.value) || 2))).then(render), "Nombre de personnes enregistré");
  }
  if (t.dataset.units !== undefined) {
    readDraft();
    return run(() => writeSetting("units", t.value.split(",").map(x => x.trim()).filter(Boolean).join(",")).then(render), "Unités enregistrées");
  }
  if (t.dataset.sunit) return run(async () => { const item = state.stock.find(x => x.id === t.dataset.sunit); if (item) { item.unit = t.value; await writeStock(item); } render(); }, "Unité mise à jour");
  if (t.dataset.sname) return run(() => renameStock(t.dataset.sname, t.value).then(render), "Nom mis à jour");
  if (t.dataset.ppl !== undefined) return run(() => setPeople(t.dataset.ppl, t.value).then(render), "Personnes enregistré");
  if (t.dataset.sbox) return run(() => setSlot(t.dataset.sbox, t.checked ? t.dataset.val : "").then(render), "Créneau enregistré");
  if (t.dataset.pslot) return run(() => setSlot(t.dataset.pslot, t.value).then(render), "Créneau enregistré");
  if (t.dataset.pday) return run(() => movePlanned(t.dataset.pday, t.value).then(render), "Repas déplacé");
  if (t.dataset.girl) {
    const k = t.dataset.day, key = "fille_" + t.dataset.slot, g = t.dataset.girl;
    const cur = (state.days[k] || {})[key] || "", set = new Set(cur === "12" ? ["1", "2"] : cur ? [cur] : []);
    if (t.checked) set.add(g); else set.delete(g);
    const v = set.size === 2 ? "12" : set.size === 1 ? [...set][0] : "";
    state.days[k] = { ...(state.days[k] || {}), [key]: v };
    return run(() => writeDay(k).then(() => render()), "Enregistré");
  }
  if (t.dataset.fslot) {
    const k = t.dataset.day;
    state.days[k] = { ...(state.days[k] || {}), [t.dataset.fslot]: t.value };
    return run(() => writeDay(k).then(() => render()), "Enregistré");
  }
  if (t.dataset.day) {
    const k = t.dataset.day, f = t.dataset.f;
    const value = f.endsWith("_recipe") ? (t.value || null) : t.value;
    state.days[k] = { ...(state.days[k] || {}), [f]: value };
    return run(() => writeDay(k).then(() => render()), "Enregistré");
  }
  if (t.dataset.stock) {
    const item = state.stock.find(s => s.id === t.dataset.stock);
    if (!item) return;
    return run(async () => { item.qty = Number(t.value) || 0; await writeStock(item); render(); }, "Stock mis à jour");
  }
  if (t.dataset.minqty) {
    const item = state.stock.find(s => s.id === t.dataset.minqty);
    if (!item) return;
    return run(async () => { item.min_qty = t.value !== "" ? Number(t.value) : null; await writeStock(item); render(); }, "Seuil enregistré");
  }
  if (t.dataset.course) {
    state[t.dataset.course === "courseFrom" ? "courseFrom" : "courseTo"] = t.value;
    render();
  }
}

async function placePlanned(id, value) {
  const p = state.planned.find(x => x.id === id);
  if (!p || !value) return toast("Choisis un créneau.");
  const [k, s] = value.split("|");
  state.days[k] = { ...(state.days[k] || {}), [s + "_recipe"]: p.recipe_id };
  await writeDay(k);
  await removePlanned(id);
  await refresh();
}

function onClick(e) {
  const tab = e.target.closest("[data-tab]");
  if (tab) { state.tab = tab.dataset.tab; state.editRecipe = null; state.editStock = null; return render(); }
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const a = b.dataset.act;
  if (a === "pick-day") { state.filleDay = state.filleDay === b.dataset.k ? null : b.dataset.k; return render(); }
  if (a === "set-slot") {
    const k = b.dataset.k, key = "fille_" + b.dataset.slot;
    state.days[k] = { ...(state.days[k] || {}), [key]: b.dataset.v };
    run(() => writeDay(k).then(render), "Enregistré");
    return;
  }
  if (a === "tirage") {
    const pool = state.planned.filter(p => !p.day);
    if (!pool.length) return toast("Rien à tirer : choisis d'abord des repas.");
    state.tirage = pool[Math.floor(Math.random() * pool.length)].id;
    return render();
  }
  if (a === "tirage-close") { state.tirage = null; return render(); }
  if (a === "tirage-place") {
    const id = state.tirage, slot = b.dataset.slot;
    if (!id) return;
    state.tirage = null;
    run(async () => { await movePlanned(id, iso(new Date())); await setSlot(id, slot); render(); }, "Repas placé pour aujourd'hui");
    return;
  }
  if (a === "close-day") { state.filleDay = null; return render(); }
  if (a === "toggle-add") { state.showAdd = !state.showAdd; return render(); }
  if (a === "open-stock-modal") { state.showStockAdd = true; return render(); }
  if (a === "close-stock-modal") { state.showStockAdd = false; return render(); }
  if (a === "prev") { state.weekStart = addDays(state.weekStart, -7); render(); }
  if (a === "next") { state.weekStart = addDays(state.weekStart, 7); render(); }
  if (a === "today") { state.weekStart = (() => { const x = new Date(); x.setHours(0, 0, 0, 0); return x; })(); render(); }
  if (a === "print") window.print();
  if (a === "fprev" || a === "fnext") { const m = state.filleMonth; state.filleMonth = new Date(m.getFullYear(), m.getMonth() + (a === "fnext" ? 1 : -1), 1); render(); }
  if (a === "cycle-slot") {
    const k = b.dataset.k, slot2 = b.dataset.slot, cur = (state.days[k] || {})[slot2] || "";
    state.days[k] = { ...(state.days[k] || {}), [slot2]: { "": "1", "1": "2", "2": "12", "12": "" }[cur] || "" };
    render();
    run(() => writeDay(k));
  }
  if (a === "edit-recipe") { state.editRecipe = b.dataset.id; render(); }
  if (a === "show-add-recipe") { state.editRecipe = ""; state.draftFor = null; render(); }
  if (a === "new-recipe") { state.editRecipe = null; render(); }
  if (a === "quick-plan") { run(async () => { await addPlanned(b.dataset.id, null, ""); await refresh(); }, "Ajouté au menu"); return; }
  if (a === "del-recipe") { state.pendingDelRecipe = b.dataset.id; return render(); }
  if (a === "del-recipe-confirm") {
    const id = state.pendingDelRecipe; state.pendingDelRecipe = null; state.editRecipe = null; state.openRecipe = null;
    run(async () => { await removeRecipe(id); await refresh(); }, "Recette supprimée");
  }
  if (a === "del-recipe-cancel") { state.pendingDelRecipe = null; return render(); }
  if (a === "del-stock") run(async () => { await removeStock(b.dataset.id); await refresh(); }, "Retiré du stock");
  if (a === "del-planned") run(async () => { const p = state.planned.find(x => x.id === b.dataset.id); if (p && p.consumed) await adjustStock(p.recipe_id, +1, peopleOf(p)); await removePlanned(b.dataset.id); await refresh(); }, "Retiré des prévus");
  if (a === "open-recipe") { state.openRecipe = b.dataset.id; state.ficheServings = null; state.ficheStep = null; return render(); }
  if (a === "close-recipe") { state.openRecipe = null; return render(); }
  if (a === "edit-from-modal") { state.tab = "recettes"; state.editRecipe = b.dataset.id; state.openRecipe = null; return render(); }
  if (a === "fiche-ppl") { state.ficheServings = Number(b.dataset.n); return render(); }
  if (a === "fiche-step") {
    const idx = Number(b.dataset.idx);
    state.ficheStep = state.ficheStep === idx ? null : idx;
    return render();
  }
  if (a === "fiche-ing-check") {
    const id = state.openRecipe, idx = Number(b.dataset.idx);
    if (!state.ficheChecked[id]) state.ficheChecked[id] = new Set();
    if (state.ficheChecked[id].has(idx)) state.ficheChecked[id].delete(idx);
    else state.ficheChecked[id].add(idx);
    return render();
  }
  if (a === "ing-add") { readDraft(); state.draftIngs.push({ name: "", qty: "", unit: "" }); return render(); }
  if (a === "ing-del") { readDraft(); state.draftIngs.splice(Number(b.dataset.i), 1); if (!state.draftIngs.length) state.draftIngs.push({ name: "", qty: "", unit: "" }); return render(); }
  if (a === "unplace") run(() => movePlanned(b.dataset.id, "").then(render), "Repas remis à choisir");
  if (a === "mark-done") run(() => markDone(b.dataset.id).then(render), "✓ Repas fait !");
  if (a === "rate") {
    const rec = state.recipes.find(r => r.id === b.dataset.id);
    if (rec) { const n = Number(b.dataset.n); rec.rating = rec.rating === n ? null : n; run(() => writeRecipe(rec).then(render), "Note enregistrée"); }
  }
  if (a === "form-tag") {
    const inp = document.querySelector('form[data-form="recipe"] input[name="tags"]');
    if (!inp) return;
    const tags = inp.value.split(",").map(t => t.trim()).filter(Boolean);
    const tag = b.dataset.tag, idx = tags.findIndex(t => norm(t) === norm(tag));
    if (idx >= 0) tags.splice(idx, 1); else tags.push(tag);
    inp.value = tags.join(", ");
    state.draftTagStr = inp.value;
    document.querySelectorAll('[data-act="form-tag"]').forEach(el => el.classList.toggle("on", tags.some(t => norm(t) === norm(el.dataset.tag))));
    return;
  }
  if (a === "tag-filter") { const t = norm(b.dataset.tag); state.tagFilter = state.tagFilter === t ? null : t; return render(); }
  if (a === "sort-recipes") { state.recipeSort = b.dataset.v; return render(); }
  if (a === "toggle-history") { state.showHistory = !state.showHistory; return render(); }
  if (a === "next-week") {
    const p = state.planned.find(x => x.id === b.dataset.id);
    if (p && p.day) run(() => movePlanned(p.id, iso(addDays(new Date(p.day + "T00:00"), 7))).then(render), "Reporté à la semaine prochaine");
  }
}

function onSubmit(e) {
  e.preventDefault();
  const f = e.target, fd = new FormData(f);
  if (f.dataset.form === "recipe") {
    const names = fd.getAll("ing_name"), qs = fd.getAll("ing_qty"), us = fd.getAll("ing_unit");
    const ingredients = names.map((n, i) => ({ name: String(n).trim(), qty: parseFloat(String(qs[i] || "").replace(",", ".")) || 0, unit: String(us[i] || "").trim() }))
      .filter(x => x.name).filter((x, i, arr) => arr.findIndex(y => norm(y.name) === norm(x.name)) === i);
    const tagStr = String(fd.get("tags") || "").trim();
    const tags = tagStr ? tagStr.split(",").map(t => t.trim()).filter(Boolean) : [];
    const existing = state.recipes.find(x => x.id === state.editRecipe);
    const stepsRaw = String(fd.get("steps") || "").split("\n").map(s => s.trim()).filter(Boolean);
    const rec = { id: state.editRecipe || uid(), name: String(fd.get("name")).trim(), ingredients, steps: stepsRaw, servings: Math.max(1, parseInt(fd.get("servings")) || 4), tags, rating: existing ? existing.rating ?? null : null, prep_time: parseInt(fd.get("prep_time")) || null, cook_time: parseInt(fd.get("cook_time")) || null, cook_temp: parseInt(fd.get("cook_temp")) || null };
    run(async () => {
      const file = fd.get("photo");
      rec.photo = file && file.size ? await shrinkImage(file) : ((state.recipes.find(x => x.id === rec.id) || {}).photo || null);
      for (const ing of rec.ingredients) {
        let item = stockOf(ing);
        if (!item) { item = { id: uid(), name: ing.name, qty: 0, unit: ing.unit }; await writeStock(item); }
        ing.sid = item.id;
      }
      await writeRecipe(rec); state.editRecipe = rec.id; await refresh();
    }, "Recette enregistrée");
  }
  if (f.dataset.form === "fille-range") {
    const from = fd.get("from"), to = fd.get("to"), fm = fd.get("fm") || "", fs = fd.get("fs") || "";
    if (!from || !to || from > to) return toast("Période invalide.");
    const keys = dayRange(from, to);
    keys.forEach(k => { state.days[k] = { ...(state.days[k] || {}), fille_midi: fm, fille_soir: fs }; });
    run(async () => { await writeDays(keys); render(); }, `${keys.length} jours enregistrés`);
  }
  if (f.dataset.form === "fille-names") {
    run(async () => { await writeSetting("fille1", String(fd.get("fille1")).trim() || "Fille 1"); await writeSetting("fille2", String(fd.get("fille2")).trim() || "Fille 2"); render(); }, "Prénoms enregistrés");
  }
  if (f.dataset.form === "planned") {
    const name = String(fd.get("recipe") || "").trim(), day = fd.get("day") || "";
    if (name) run(async () => {
      // Recette connue : on la prévoit. Sinon : repas libre (reste, sortie, fond de frigo…).
      const rec = state.recipes.find(r => norm(r.name) === norm(name));
      await addPlanned(rec ? rec.id : null, day, rec ? "" : name); await refresh();
    }, "Repas ajouté");
  }
  if (f.dataset.form === "stock") {
    const item = { id: state.editStock || uid(), name: String(fd.get("name")).trim(), qty: Number(fd.get("qty")) || 0, unit: String(fd.get("unit") || "").trim() };
    const existing = state.stock.find(s => norm(s.name) === norm(item.name) && norm(s.unit) === norm(item.unit));
    if (existing) { item.id = existing.id; item.qty = Number(existing.qty || 0) + item.qty; } // additionne si déjà présent
    run(async () => { await writeStock(item); state.editStock = null; state.showStockAdd = false; await refresh(); }, "Ajouté au stock");
    f.reset();
  }
}

// ---------- Connexion (mode partagé) ----------
function renderLogin(msg) {
  $("#view").innerHTML = `<form data-form="login" class="card login"><h2>Connexion</h2>
    <p class="sub">Un lien de connexion est envoyé par e-mail. Pas de mot de passe.</p>
    <input name="email" type="email" placeholder="ton@email.fr" required>
    <div class="bar"><button class="primary" type="submit">Recevoir le lien</button></div>
    <p class="sub">${esc(msg || "")}</p></form>`;
}

async function boot() {
  if (SHARED) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return renderLogin();
    $("#who").innerHTML = `<span class="sub">${esc(session.user.email)}</span> <button data-act="logout">Déconnexion</button>`;
  }
  await refresh();
}

// ---------- Démarrage ----------
document.addEventListener("change", onChange);
// Cases cochées de la liste de courses : gardées dans ce navigateur (utile au magasin, sur téléphone).
// Glisser-déposer des repas : d'une carte vers un jour/créneau, ou vers « Choisir des repas » pour la retirer.
document.addEventListener("dragstart", e => {
  const el = e.target.closest && e.target.closest("[data-drag]");
  if (!el) return;
  e.dataTransfer.setData("text/plain", el.dataset.drag);
  e.dataTransfer.effectAllowed = "move";
});
document.addEventListener("dragover", e => {
  const z = e.target.closest && e.target.closest(".drop");
  if (!z) return;
  e.preventDefault();
  z.classList.add("over");
});
document.addEventListener("dragleave", e => {
  const z = e.target.closest && e.target.closest(".drop");
  if (z && !z.contains(e.relatedTarget)) z.classList.remove("over");
});
document.addEventListener("drop", e => {
  const z = e.target.closest && e.target.closest(".drop");
  if (!z) return;
  e.preventDefault();
  z.classList.remove("over");
  const id = e.dataTransfer.getData("text/plain");
  if (!id) return;
  const day = z.dataset.dropday || null, slot = z.dataset.dropslot || "";
  run(async () => { await movePlanned(id, day); await setSlot(id, slot); render(); }, "Repas déplacé");
});

// Acheté : la quantité entre dans le stock, donc sort de la liste de courses.
document.addEventListener("change", e => {
  if (!e.target.dataset.check) return;
  const key = e.target.dataset.check;
  const item = shoppingList(state.courseFrom, state.courseTo).find(i => norm(i.name) + "|" + norm(i.unit) === key);
  if (!item || item.toBuy <= 0) return render();
  run(async () => {
    let st = state.stock.find(x => norm(x.name) === norm(item.name) && norm(x.unit) === norm(item.unit));
    if (st) { st.qty = Number(st.qty || 0) + item.toBuy; await writeStock(st); }
    else { st = { id: uid(), name: item.name, qty: item.toBuy, unit: item.unit }; await writeStock(st); }
    render();
  }, "Ajouté au stock");
});
document.addEventListener("click", e => {
  if (e.target.closest("[data-act='logout']")) return sb && sb.auth.signOut().then(() => location.reload());
  onClick(e);
});
document.addEventListener("submit", e => {
  if (e.target.dataset.form === "login") {
    e.preventDefault();
    const email = new FormData(e.target).get("email");
    sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href.split("#")[0] } })
      .then(({ error }) => renderLogin(error ? "Erreur : " + error.message : "Lien envoyé. Vérifie ta boîte mail."));
    return;
  }
  onSubmit(e);
});
document.querySelectorAll("#tabs button").forEach(b => b.dataset.tab && (b.onclick = null));

if (SHARED) sb.auth.onAuthStateChange((_event, session) => { if (session) boot(); });
boot().catch(e => toast("Erreur de chargement : " + (e.message || e)));
