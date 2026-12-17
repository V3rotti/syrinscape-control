import { moduleId } from "./constants.mjs";

/**
 * Link Syrinscape moods to Foundry scenes and to Exalted Scenes, so that
 * activating or broadcasting a scene starts its moods.
 */

/** The hook Exalted Scenes fires when the GM broadcasts a scene to the players. */
const EXALTED_BROADCAST_HOOK = "exalted-scenes.sceneBroadcast";

/** The world setting that stores Exalted Scene to mood links. */
export const EXALTED_SETTING = "exaltedSceneMoods";

/** The world setting that limits the mood picker to some soundsets. */
export const SOUNDSET_SETTING = "pickerSoundsets";

/** The soundsets that existed when the filter was saved. Newer soundsets pass the filter. */
export const SOUNDSET_KNOWN_SETTING = "pickerSoundsetsKnown";

/** The world setting with the default combat moods. */
export const COMBAT_SETTING = "combatMoods";

/**
 * The moods the module last started for a scene, so a scene change only stops what it started
 * and combat can return to them afterwards.
 * @type {{ids: string[], stopOthers: boolean}}
 */
let activeLinked = { ids: [], stopOthers: true };

/**
 * What played before combat started, and which combat moods were started.
 * @type {{previous: {ids: string[], stopOthers: boolean}, combatIds: string[]}|null}
 */
let combatState = null;

/**
 * The payload of the most recent Exalted Scenes broadcast.
 * @type {object|null}
 */
let lastExaltedBroadcast = null;

/* -------------------------------------------------- */
/*   Helpers                                          */
/* -------------------------------------------------- */

/**
 * Normalize a stored list of moods into an array of `m:<id>` strings.
 * @param {string|string[]|undefined} value   Comma separated string or array.
 * @returns {string[]}
 */
export function parseMoodIds(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : String(value).split(",");
  const ids = list.map(v => String(v).trim()).filter(Boolean).map(v => {
    const id = v.replace(/^m:/, "");
    return /^\d+$/.test(id) ? `m:${id}` : null;
  }).filter(Boolean);
  return [...new Set(ids)];
}

/* -------------------------------------------------- */

/**
 * The moods known from the cached Syrinscape data, as picker options.
 * @returns {{value: string, label: string}[]}
 */
export function moodOptions() {
  const data = syrinscapeControl.storage?.soundData;
  if (!data) return [];
  const soundSets = syrinscapeControl.storage.soundSets;
  const allowed = new Set(game.settings.get(moduleId, SOUNDSET_SETTING) ?? []);
  const known = new Set(game.settings.get(moduleId, SOUNDSET_KNOWN_SETTING) ?? []);
  // Soundsets created after the filter was saved are shown, so new sets don't silently go missing.
  const passes = set => !allowed.size || allowed.has(set) || (!!known.size && !known.has(set));
  const moods = data.getByType("mood").filter(mood => passes(mood.soundset));
  const options = moods.map(mood => {
    const soundset = soundSets?.getName(mood.soundset)?.fullName ?? mood.soundset;
    return { value: mood.id, label: soundset ? `${soundset}: ${mood.name}` : mood.name, soundset: soundset ?? "", name: mood.name };
  });

  // Labels must be unique, because the picker maps a typed label back to an id.
  const counts = new Map();
  for (const o of options) counts.set(o.label, (counts.get(o.label) ?? 0) + 1);
  for (const o of options) if (counts.get(o.label) > 1) o.label = `${o.label} [${o.value}]`;

  return options.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}

/* -------------------------------------------------- */

/**
 * A human-readable label for a mood id.
 * @param {string} id   The mood id (`m:<id>`).
 * @returns {string}
 */
export function moodLabel(id) {
  const mood = syrinscapeControl.storage?.soundData?.get(id);
  if (!mood) return id;
  const soundset = syrinscapeControl.storage.soundSets?.getName(mood.soundset)?.fullName ?? mood.soundset;
  return soundset ? `${soundset}: ${mood.name}` : mood.name;
}

/* -------------------------------------------------- */

/**
 * The soundset a mood belongs to.
 * @param {string} id   The mood id (`m:<id>`).
 * @returns {string|null}
 */
function soundsetOf(id) {
  return syrinscapeControl.storage?.soundData?.get(id)?.soundset ?? null;
}

/* -------------------------------------------------- */

/**
 * Stop what plays before new moods start.
 * In "smooth" mode only moods are stopped, and only those from other soundsets, so Syrinscape
 * can crossfade within a soundset and one-shots finish. In "cut" mode everything stops.
 * @param {string[]} ids    The moods about to start.
 */
async function stopOtherMoods(ids) {
  try {
    if (game.settings.get(moduleId, "transition") === "cut") {
      await syrinscapeControl.utils.stopAll();
      return;
    }
    const keep = new Set(ids);
    const newSets = new Set(ids.map(soundsetOf).filter(Boolean));
    const tracked = playingMoodIds();
    const playing = new Set([...activeLinked.ids, ...(combatState?.combatIds ?? []), ...tracked]);
    for (const id of playing) {
      if (keep.has(id)) continue;
      const set = soundsetOf(id);
      if (set && newSets.has(set)) continue;
      await syrinscapeControl.utils.stopMood(id);
    }
  } catch (err) {
    console.warn("Syrinscape Controller | Could not stop playing sounds.", err);
  }
}

/* -------------------------------------------------- */

/**
 * Play a set of linked moods.
 * Only the active GM sends the commands; Syrinscape plays them for everyone in the session.
 * @param {string[]} ids                    Mood ids.
 * @param {object} [options]
 * @param {boolean} [options.stopOthers]    Stop other moods first.
 * @param {boolean} [options.force]         Start the moods even if they seem to be playing.
 * @param {boolean} [options.remember]      Remember these as the current scene's moods.
 * @returns {Promise<boolean>}              Whether anything was started.
 */
export async function playLinkedMoods(ids, { stopOthers = true, force = false, remember = true } = {}) {
  if (!game.user?.isActiveGM) return false;
  ids = parseMoodIds(ids);
  if (!ids.length) return false;

  // During combat, scene changes only update what combat returns to.
  if (remember && combatState) {
    combatState.previous = { ids, stopOthers };
    return false;
  }

  // Don't restart moods that already play, e.g. when a scene is shown a second time.
  const storage = syrinscapeControl.storage;
  const toStart = force ? ids : ids.filter(id => !storage?.isPlaying(id));
  if (!toStart.length) {
    if (remember) activeLinked = { ids, stopOthers };
    return false;
  }

  if (stopOthers) await stopOtherMoods(ids);
  for (const id of toStart) await syrinscapeControl.utils.playMood(id);
  if (remember) activeLinked = { ids, stopOthers };
  return true;
}

/* -------------------------------------------------- */
/*   Combat                                           */
/* -------------------------------------------------- */

/**
 * The combat moods for a combat: the scene's own, else the world default.
 * @param {Combat} combat
 * @returns {string[]}
 */
function combatMoodsFor(combat) {
  const scene = combat?.scene ?? game.scenes.active;
  const own = parseMoodIds(scene?.flags?.[moduleId]?.combatMoods);
  return own.length ? own : parseMoodIds(game.settings.get(moduleId, COMBAT_SETTING));
}

/* -------------------------------------------------- */

/**
 * Start combat music when combat begins.
 * @param {Combat} combat
 */
async function onCombatStart(combat) {
  if (!game.user.isActiveGM || !game.settings.get(moduleId, "combatMusic") || combatState) return;
  const ids = combatMoodsFor(combat);
  if (!ids.length) return;
  combatState = { previous: { ...activeLinked }, combatIds: ids, combatId: combat.id };
  await stopOtherMoods(ids);
  for (const id of ids) await syrinscapeControl.utils.playMood(id);
}

/* -------------------------------------------------- */

/**
 * Return to the scene's moods when combat ends.
 * @param {Combat} combat
 */
async function onDeleteCombat(combat) {
  if (!game.user.isActiveGM || !combatState || (combatState.combatId !== combat.id)) return;
  const { previous, combatIds } = combatState;
  combatState = null;

  const keep = new Set(previous.ids);
  for (const id of combatIds) {
    if (!keep.has(id)) await syrinscapeControl.utils.stopMood(id);
  }
  if (previous.ids.length) {
    activeLinked = { ids: [], stopOthers: previous.stopOthers };
    await playLinkedMoods(previous.ids, { stopOthers: false, force: true });
  }
}

/* -------------------------------------------------- */
/*   Mood picker element                              */
/* -------------------------------------------------- */

/**
 * A small form control to pick moods by name. Stores the ids in a hidden input
 * as a comma separated list, so it works in any form.
 */
export class MoodPickerElement extends HTMLElement {
  static tagName = "syrinscape-mood-picker";

  /** @type {HTMLInputElement} */
  #hidden;

  /** @type {HTMLUListElement} */
  #chips;

  /** @type {Map<string, string>} */
  #byLabel = new Map();

  /** @type {Map<string, string>} */
  #byId = new Map();

  /* -------------------------------------------------- */

  /**
   * Build the control once it is added to the page.
   */
  connectedCallback() {
    if (this.#hidden) return;

    const options = moodOptions();
    for (const { value, label } of options) {
      this.#byLabel.set(label.toLowerCase(), value);
      this.#byId.set(value, label);
    }

    this.#hidden = document.createElement("input");
    this.#hidden.type = "hidden";
    this.#hidden.name = this.getAttribute("name");
    this.#hidden.value = parseMoodIds(this.getAttribute("value")).join(",");

    this.#chips = document.createElement("ul");
    this.#chips.className = "syrinscape-mood-chips";

    const listId = `syrinscape-moods-${foundry.utils.randomID()}`;
    const datalist = document.createElement("datalist");
    datalist.id = listId;
    for (const { label } of options) {
      const option = document.createElement("option");
      option.value = label;
      datalist.append(option);
    }

    const input = document.createElement("input");
    input.type = "text";
    input.setAttribute("list", listId);
    input.placeholder = game.i18n.localize(options.length
      ? "SYRINSCAPE.SceneMoods.PickerPlaceholder"
      : "SYRINSCAPE.SceneMoods.PickerNoData");

    const add = () => {
      const text = input.value.trim();
      if (!text) return;
      const id = this.#byLabel.get(text.toLowerCase()) ?? parseMoodIds(text)[0];
      if (!id) {
        ui.notifications.warn(game.i18n.format("SYRINSCAPE.SceneMoods.UnknownMood", { value: text }));
        return;
      }
      input.value = "";
      this.#setIds([...this.ids, id]);
    };
    input.addEventListener("change", add);
    input.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      add();
    });

    this.append(this.#chips, input, datalist, this.#hidden);
    this.#renderChips();
  }

  /* -------------------------------------------------- */

  /**
   * The selected mood ids.
   * @type {string[]}
   */
  get ids() {
    return parseMoodIds(this.#hidden?.value);
  }

  /* -------------------------------------------------- */

  /**
   * Replace the selection.
   * @param {string[]} ids
   */
  #setIds(ids) {
    this.#hidden.value = parseMoodIds(ids).join(",");
    this.#renderChips();
    this.#hidden.dispatchEvent(new Event("change", { bubbles: true }));
  }

  /* -------------------------------------------------- */

  /**
   * Show the selected moods as removable chips.
   */
  #renderChips() {
    this.#chips.replaceChildren();
    for (const id of this.ids) {
      const li = document.createElement("li");
      const span = document.createElement("span");
      span.textContent = this.#byId.get(id) ?? moodLabel(id);
      const remove = document.createElement("a");
      remove.className = "fa-solid fa-xmark";
      remove.dataset.tooltip = "SYRINSCAPE.SceneMoods.Remove";
      remove.addEventListener("click", () => this.#setIds(this.ids.filter(i => i !== id)));
      li.append(span, remove);
      this.#chips.append(li);
    }
  }
}

/* -------------------------------------------------- */

/**
 * Build the HTML for a picker plus the "stop other sounds" checkbox.
 * @param {string} prefix         Form field name prefix.
 * @param {object} data
 * @param {string[]} data.moods
 * @param {boolean} data.stopOthers
 * @returns {string}
 */
export function pickerFields(prefix, { moods = [], stopOthers = true } = {}) {
  const i18n = key => game.i18n.localize(`SYRINSCAPE.SceneMoods.${key}`);
  return `
    <div class="form-group stacked">
      <label>${i18n("MoodsLabel")}</label>
      <div class="syrinscape-picker-slot"></div>
      <p class="hint">${i18n("MoodsHint")}</p>
    </div>
    <div class="form-group">
      <label>${i18n("StopOthersLabel")}</label>
      <div class="form-fields">
        <input type="checkbox" name="${prefix}stopOthers" ${stopOthers ? "checked" : ""}>
      </div>
      <p class="hint">${i18n("StopOthersHint")}</p>
    </div>`;
}

/**
 * Put a mood picker into the slot that {@link pickerFields} left in the markup.
 * The picker is created in code because dialog content is sanitized, which strips unknown tags.
 * @param {HTMLElement} root      The element that holds the slot.
 * @param {string} name           Form field name for the mood ids.
 * @param {string[]} moods        Selected mood ids.
 * @param {string} [selector]     Selector of the slot to fill.
 */
export function mountPicker(root, name, moods, selector = ".syrinscape-picker-slot:not(.combat)") {
  const slot = root?.querySelector(selector);
  if (!slot) return;
  const picker = document.createElement(MoodPickerElement.tagName);
  picker.setAttribute("name", name);
  picker.setAttribute("value", parseMoodIds(moods).join(","));
  slot.replaceWith(picker);
}

/* -------------------------------------------------- */
/*   Foundry scenes                                   */
/* -------------------------------------------------- */

/**
 * Add the Syrinscape section to the scene configuration.
 * @param {foundry.applications.api.ApplicationV2} app
 * @param {HTMLElement} html
 */
function onRenderSceneConfig(app, html) {
  if (!game.user.isGM) return;
  if (html.querySelector("fieldset.syrinscape-scene-moods")) return;

  const target = html.querySelector(".tab[data-tab=ambience]")
    ?? html.querySelector(".tab[data-tab=basics]")
    ?? html.querySelector(".window-content")
    ?? html;

  const scene = app.document;
  const flags = scene.flags?.[moduleId] ?? {};
  const fieldset = document.createElement("fieldset");
  fieldset.className = "syrinscape-scene-moods";
  fieldset.innerHTML = `<legend>Syrinscape</legend>${pickerFields(`flags.${moduleId}.`, {
    moods: flags.moods,
    stopOthers: flags.stopOthers ?? true,
  })}`;
  fieldset.insertAdjacentHTML("beforeend", `
    <div class="form-group stacked">
      <label>${game.i18n.localize("SYRINSCAPE.SceneMoods.CombatLabel")}</label>
      <div class="syrinscape-picker-slot combat"></div>
      <p class="hint">${game.i18n.localize("SYRINSCAPE.SceneMoods.CombatHint")}</p>
    </div>`);
  target.append(fieldset);
  mountPicker(fieldset, `flags.${moduleId}.moods`, flags.moods);
  mountPicker(fieldset, `flags.${moduleId}.combatMoods`, flags.combatMoods, ".syrinscape-picker-slot.combat");
}

/* -------------------------------------------------- */

/**
 * Start a scene's moods when it becomes the active scene.
 * @param {Scene} scene
 * @param {object} changed
 */
function onUpdateScene(scene, changed) {
  if (!game.user.isActiveGM || (changed.active !== true)) return;
  const flags = scene.flags?.[moduleId];
  if (!flags?.moods) return;
  playLinkedMoods(flags.moods, { stopOthers: flags.stopOthers ?? true });
}

/* -------------------------------------------------- */
/*   Exalted Scenes                                   */
/* -------------------------------------------------- */

/**
 * Work out a stable key and a label for an Exalted Scenes broadcast payload.
 * Exalted Scenes has no public API docs, so several shapes are tried.
 * @param {object} payload
 * @returns {{key: string|null, name: string}}
 */
export function exaltedSceneInfo(payload) {
  const p = payload ?? {};
  const scene = p.scene ?? p.sceneData ?? p.data?.scene ?? p.state?.scene ?? null;
  const key = p.sceneId ?? p.exaltedSceneId ?? scene?.id ?? scene?._id ?? p.state?.sceneId
    ?? p.data?.sceneId ?? p.id ?? p._id ?? null;
  const name = scene?.name ?? scene?.title ?? p.sceneName ?? p.name ?? p.title ?? (key ? String(key) : "");
  return { key: key ? String(key) : (name || null), name };
}

/* -------------------------------------------------- */

/**
 * The stored link of an Exalted Scene: by its key, else by its name (keys can change between versions).
 * @param {Record<string, object>} links          The value of the Exalted link setting.
 * @param {{key: string|null, name: string}} scene
 * @returns {{key: string, link: object}|null}    The key the link is stored under, and the link.
 */
export function findExaltedLink(links, { key, name }) {
  if (key && links?.[key]) return { key, link: links[key] };
  if (!name) return null;
  const entry = Object.entries(links ?? {}).find(([, l]) => l?.name === name);
  return entry ? { key: entry[0], link: entry[1] } : null;
}

/* -------------------------------------------------- */

/**
 * Play the moods linked to an Exalted Scene.
 * @param {{key: string|null, name: string}} scene
 * @param {object} [options]                      Options passed on to playLinkedMoods.
 * @returns {Promise<boolean>}                    Whether anything was started.
 */
export async function playExaltedLink(scene, options = {}) {
  const link = findExaltedLink(game.settings.get(moduleId, EXALTED_SETTING), scene)?.link;
  if (!link?.moods?.length) return false;
  return playLinkedMoods(link.moods, { stopOthers: link.stopOthers ?? true, ...options });
}

/* -------------------------------------------------- */

/**
 * The moods Syrinscape plays right now, as `m:<id>` ids.
 * @returns {string[]}
 */
export function playingMoodIds() {
  return parseMoodIds(syrinscapeControl.storage?.playingMoods ?? []);
}

/* -------------------------------------------------- */

/**
 * The Exalted Scene that was shown last, if any since the page loaded.
 * @returns {{key: string|null, name: string}}
 */
export function liveExaltedScene() {
  return lastExaltedBroadcast ? exaltedSceneInfo(lastExaltedBroadcast) : { key: null, name: "" };
}

/* -------------------------------------------------- */

/**
 * Link an Exalted Scene to moods, replacing its earlier link. No moods removes the link.
 * @param {{key: string, name: string}} scene
 * @param {string[]} moods
 * @param {object} [options]
 * @param {boolean} [options.stopOthers]
 */
export async function setExaltedLink({ key, name }, moods, { stopOthers } = {}) {
  if (!key) return;
  const links = foundry.utils.deepClone(game.settings.get(moduleId, EXALTED_SETTING));
  // Only an entry under this key is replaced: a name match may belong to another scene of the same name.
  const old = links[key];
  delete links[key];
  moods = parseMoodIds(moods);
  if (moods.length) links[key] = { name, moods, stopOthers: stopOthers ?? old?.stopOthers ?? true };
  await game.settings.set(moduleId, EXALTED_SETTING, links);
}

/* -------------------------------------------------- */

/**
 * React to an Exalted Scenes broadcast.
 * @param {object} payload
 */
function onExaltedBroadcast(payload) {
  lastExaltedBroadcast = payload;
  const scene = exaltedSceneInfo(payload);
  Hooks.callAll("syrinscapeLiveSceneChanged", scene);
  if (CONFIG.debug.audio || game.settings.get(moduleId, "debugExalted")) {
    console.log("Syrinscape Controller | Exalted Scenes broadcast payload:", payload);
  }
  if (!game.user.isActiveGM || !scene.key) return;
  playExaltedLink(scene);
}

/* -------------------------------------------------- */

/**
 * Add a button to the Exalted Scenes live dock to link the live scene to moods.
 * @param {foundry.applications.api.ApplicationV2} app
 * @param {HTMLElement} html
 */
function onRenderExaltedDock(app, html) {
  if (!game.user.isGM || html.querySelector(".syrinscape-exalted-link")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "syrinscape-exalted-link";
  button.innerHTML = `<i class="fa-solid fa-music" inert></i> <span>${game.i18n.localize("SYRINSCAPE.SceneMoods.ExaltedButton")}</span>`;
  button.addEventListener("click", () => openExaltedLinkDialog());
  html.prepend(button);

  const status = document.createElement("div");
  status.className = "syrinscape-now-playing";
  button.after(status);
  updateNowPlaying();
}

/* -------------------------------------------------- */

/**
 * Show the mood Syrinscape is playing in the Exalted Scenes dock.
 * Moods started outside Foundry (Stream Deck, Syrinscape app) are shown too,
 * because the player reports every mood change of the session.
 */
function updateNowPlaying() {
  const elements = document.querySelectorAll(".syrinscape-now-playing");
  if (!elements.length) return;
  const ids = playingMoodIds();
  const esc = foundry.utils.escapeHTML;
  const label = ids.length
    ? ids.map(id => esc(moodLabel(id))).join(", ")
    : game.i18n.localize("SYRINSCAPE.SceneMoods.NothingPlaying");
  for (const element of elements) {
    element.classList.toggle("idle", !ids.length);
    element.innerHTML = `<i class="fa-solid ${ids.length ? "fa-volume-high" : "fa-volume-xmark"}" inert></i> <span>${label}</span>`;
    element.dataset.tooltip = ids.length ? label : "";
  }
}

/* -------------------------------------------------- */

/**
 * Open a dialog to link an Exalted Scene to moods. Without a target, the live scene is used
 * and the other links are listed for removal.
 * @param {{key: string, name: string}} [target]   A specific linked scene to edit.
 * @returns {Promise<boolean>}                      Whether anything was saved.
 */
export async function openExaltedLinkDialog(target) {
  const i18n = key => game.i18n.localize(`SYRINSCAPE.SceneMoods.${key}`);
  const links = foundry.utils.deepClone(game.settings.get(moduleId, EXALTED_SETTING));
  const { key, name } = target ?? exaltedSceneInfo(lastExaltedBroadcast);
  const esc = foundry.utils.escapeHTML;
  const existing = key ? findExaltedLink(links, { key, name }) : null;

  let content = "";
  if (key) {
    content += `<p>${i18n(target ? "ExaltedScene" : "ExaltedLive")}: <strong>${esc(name)}</strong></p>`;
    content += pickerFields("", existing?.link ?? {});
  } else {
    content += `<p class="hint">${i18n("ExaltedNoLive")}</p>`;
  }

  const others = target ? [] : Object.entries(links).filter(([k, v]) => (k !== existing?.key) && (k !== key) && v?.moods?.length);
  if (others.length) {
    content += `<h4>${i18n("ExaltedExisting")} (${others.length})</h4><ul class="syrinscape-exalted-links">`;
    for (const [i, [k, v]] of others.entries()) {
      const moods = v.moods.map(m => esc(moodLabel(m))).join(", ");
      content += `<li><label><input type="checkbox" name="remove_${i}">
        <strong>${esc(v.name || k)}</strong>: ${moods}</label></li>`;
    }
    content += `</ul><p class="hint">${i18n("ExaltedRemoveHint")}</p>`;
  }

  const result = await foundry.applications.api.DialogV2.prompt({
    window: { title: "SYRINSCAPE.SceneMoods.ExaltedTitle" },
    position: { width: 520 },
    content,
    ok: {
      label: "SYRINSCAPE.SceneMoods.Save",
      callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object,
    },
    rejectClose: false,
    render: (event, dialog) => {
      const element = dialog?.element ?? event?.target?.element;
      if (key) mountPicker(element, "moods", existing?.link.moods ?? []);
    },
  });
  if (!result) return false;

  if (key) {
    const moods = parseMoodIds(result.moods);
    delete links[key];
    if (moods.length) links[key] = { name, moods, stopOthers: !!result.stopOthers };
  }
  for (const [i, [k]] of others.entries()) {
    if (result[`remove_${i}`]) delete links[k];
  }

  await game.settings.set(moduleId, EXALTED_SETTING, links);
  ui.notifications.info("SYRINSCAPE.SceneMoods.Saved", { localize: true });
  return true;
}

/* -------------------------------------------------- */
/*   Soundset filter                                  */
/* -------------------------------------------------- */

/**
 * Let the GM choose which soundsets the mood picker offers, such as the soundsets of one Syrinscape campaign.
 * @returns {Promise<void>}
 */
export async function openSoundsetFilterDialog() {
  const i18n = key => game.i18n.localize(`SYRINSCAPE.SceneMoods.${key}`);
  const esc = foundry.utils.escapeHTML ?? (s => s);
  const data = syrinscapeControl.storage?.soundData;
  if (!data) {
    ui.notifications.warn("SYRINSCAPE.SceneMoods.PickerNoData", { localize: true });
    return;
  }

  const selected = new Set(game.settings.get(moduleId, SOUNDSET_SETTING) ?? []);
  const soundSets = syrinscapeControl.storage.soundSets;
  const names = new Set(data.getByType("mood").map(m => m.soundset).filter(Boolean));
  const entries = [...names].map(name => ({ name, label: soundSets?.getName(name)?.fullName ?? name }))
    .sort((a, b) => (selected.has(b.name) - selected.has(a.name)) || a.label.localeCompare(b.label));

  let content = `<p class="hint">${i18n("SoundsetHint")}</p>
    <input type="search" class="syrinscape-soundset-search" placeholder="${i18n("SoundsetSearch")}">
    <div class="syrinscape-soundset-list">`;
  for (const [i, { name, label }] of entries.entries()) {
    content += `<label class="syrinscape-soundset" data-label="${esc(label.toLowerCase())}">
      <input type="checkbox" name="set_${i}" ${selected.has(name) ? "checked" : ""}> ${esc(label)}</label>`;
  }
  content += "</div>";

  const result = await foundry.applications.api.DialogV2.prompt({
    window: { title: "SYRINSCAPE.SceneMoods.SoundsetTitle" },
    position: { width: 480, height: 640 },
    content,
    ok: {
      label: "SYRINSCAPE.SceneMoods.Save",
      callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object,
    },
    rejectClose: false,
    render: (event, dialog) => {
      const element = dialog?.element ?? event?.target?.element;
      const search = element?.querySelector(".syrinscape-soundset-search");
      search?.addEventListener("input", () => {
        const q = search.value.trim().toLowerCase();
        for (const label of element.querySelectorAll(".syrinscape-soundset")) {
          label.hidden = !!q && !label.textContent.toLowerCase().includes(q);
        }
      });
    },
  });
  if (!result) return;

  const chosen = entries.filter((e, i) => result[`set_${i}`]).map(e => e.name);
  await game.settings.set(moduleId, SOUNDSET_SETTING, chosen);
  await game.settings.set(moduleId, SOUNDSET_KNOWN_SETTING, entries.map(e => e.name));
  ui.notifications.info(game.i18n.format("SYRINSCAPE.SceneMoods.SoundsetSaved", { count: chosen.length }));
}

/* -------------------------------------------------- */

/**
 * Settings menu entry that opens the soundset filter dialog.
 */
class SoundsetFilterMenu extends foundry.applications.api.ApplicationV2 {
  /** @inheritdoc */
  async render() {
    openSoundsetFilterDialog();
    return this;
  }
}

/* -------------------------------------------------- */
/*   Registration                                     */
/* -------------------------------------------------- */

/**
 * Register settings, the picker element and the hooks.
 */
export function registerSceneMoods() {
  if (!window.customElements.get(MoodPickerElement.tagName)) {
    window.customElements.define(MoodPickerElement.tagName, MoodPickerElement);
  }

  Hooks.once("init", () => {
    game.settings.register(moduleId, EXALTED_SETTING, {
      type: new foundry.data.fields.ObjectField(),
      scope: "world",
      config: false,
      default: {},
    });
    game.settings.register(moduleId, SOUNDSET_SETTING, {
      type: new foundry.data.fields.ArrayField(new foundry.data.fields.StringField()),
      scope: "world",
      config: false,
      default: [],
    });
    game.settings.register(moduleId, SOUNDSET_KNOWN_SETTING, {
      type: new foundry.data.fields.ArrayField(new foundry.data.fields.StringField()),
      scope: "world",
      config: false,
      default: [],
    });
    game.settings.registerMenu(moduleId, "pickerSoundsetsMenu", {
      name: "SYRINSCAPE.SceneMoods.SoundsetMenuName",
      label: "SYRINSCAPE.SceneMoods.SoundsetMenuLabel",
      hint: "SYRINSCAPE.SceneMoods.SoundsetMenuHint",
      icon: "fa-solid fa-filter",
      type: SoundsetFilterMenu,
      restricted: true,
    });
    game.settings.register(moduleId, COMBAT_SETTING, {
      type: new foundry.data.fields.ArrayField(new foundry.data.fields.StringField()),
      scope: "world",
      config: false,
      default: [],
    });
    game.settings.register(moduleId, "combatMusic", {
      name: "SYRINSCAPE.SceneMoods.CombatMusicName",
      hint: "SYRINSCAPE.SceneMoods.CombatMusicHint",
      type: new foundry.data.fields.BooleanField(),
      scope: "world",
      config: true,
      default: true,
    });
    game.settings.register(moduleId, "transition", {
      name: "SYRINSCAPE.SceneMoods.TransitionName",
      hint: "SYRINSCAPE.SceneMoods.TransitionHint",
      type: new foundry.data.fields.StringField({
        choices: {
          smooth: "SYRINSCAPE.SceneMoods.TransitionSmooth",
          cut: "SYRINSCAPE.SceneMoods.TransitionCut",
        },
        initial: "smooth",
      }),
      scope: "world",
      config: true,
      default: "smooth",
    });
    game.settings.register(moduleId, "debugExalted", {
      name: "SYRINSCAPE.SceneMoods.DebugName",
      hint: "SYRINSCAPE.SceneMoods.DebugHint",
      type: new foundry.data.fields.BooleanField(),
      scope: "client",
      config: true,
      default: false,
    });
  });

  Hooks.on("renderSceneConfig", onRenderSceneConfig);
  Hooks.on("updateScene", onUpdateScene);
  Hooks.on(EXALTED_BROADCAST_HOOK, onExaltedBroadcast);
  Hooks.on("renderExaltedScenesGMLiveDock", onRenderExaltedDock);
  Hooks.on("syrinscapeMoodChanged", updateNowPlaying);
  Hooks.on("combatStart", onCombatStart);
  Hooks.on("deleteCombat", onDeleteCombat);
}
