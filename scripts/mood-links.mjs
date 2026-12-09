import { moduleId } from "./constants.mjs";
import {
  COMBAT_SETTING, EXALTED_SETTING, SOUNDSET_SETTING,
  moodLabel, moodOptions, mountPicker, openExaltedLinkDialog, parseMoodIds,
} from "./scene-moods.mjs";

/**
 * Managing mood links: an overview window, auto-linking Exalted Scenes by name,
 * and export/import of all links.
 */

const esc = value => foundry.utils.escapeHTML?.(String(value ?? "")) ?? String(value ?? "");
const i18n = key => game.i18n.localize(`SYRINSCAPE.Links.${key}`);

/* -------------------------------------------------- */
/*   Exalted Scenes discovery                         */
/* -------------------------------------------------- */

/**
 * Parse a setting value that may still be a JSON string.
 * @param {any} value
 * @returns {any}
 */
function parseSettingValue(value) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/* -------------------------------------------------- */

/**
 * The world settings that belong to Exalted Scenes.
 * @returns {{key: string, value: any}[]}
 */
function exaltedSettings() {
  const storage = game.settings.storage.get("world");
  const entries = storage?.contents ?? Array.from(storage ?? []);
  return entries
    .filter(s => s.key?.startsWith("exalted-scenes."))
    .map(s => ({ key: s.key, value: parseSettingValue(s.value) }));
}

/* -------------------------------------------------- */

/**
 * Find the Exalted Scenes stored in the world. Exalted Scenes has no public API, so this looks
 * through its world settings for objects with an id and a name that look like scenes
 * (they have a background), and skips its character library.
 * @returns {{key: string, name: string}[]}
 */
export function findExaltedScenes() {
  const found = new Map();

  /**
   * @param {any} value
   * @param {number} depth
   * @param {boolean} inCharacters
   */
  const visit = (value, depth, inCharacters) => {
    if (!value || (typeof value !== "object") || (depth > 8)) return;
    if (Array.isArray(value)) {
      for (const v of value) visit(v, depth + 1, inCharacters);
      return;
    }
    const id = value.id ?? value._id;
    const name = value.name ?? value.title;
    const keys = Object.keys(value).join(" ");
    const looksLikeScene = /background|backdrop|bg\b|bgs/i.test(keys);
    if (!inCharacters && id && (typeof name === "string") && name.trim() && looksLikeScene) {
      found.set(String(id), name.trim());
    }
    for (const [k, v] of Object.entries(value)) {
      visit(v, depth + 1, inCharacters || /character|cast|actor|portrait/i.test(k));
    }
  };

  for (const { key, value } of exaltedSettings()) {
    visit(value, 0, /character|cast/i.test(key));
  }

  // Scenes linked earlier are known even if the lookup above finds nothing.
  for (const [key, link] of Object.entries(game.settings.get(moduleId, EXALTED_SETTING))) {
    if (!found.has(key) && ![...found.values()].includes(link?.name)) found.set(key, link?.name || key);
  }

  return [...found.entries()]
    .map(([key, name]) => ({ key, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/* -------------------------------------------------- */

/**
 * Print what Exalted Scenes keeps in its world settings, to help with troubleshooting.
 * @returns {{settings: object[], scenes: object[]}}
 */
export function debugExaltedStorage() {
  const settings = exaltedSettings().map(({ key, value }) => ({
    key,
    type: Array.isArray(value) ? `array(${value.length})` : typeof value,
    keys: (value && (typeof value === "object") && !Array.isArray(value)) ? Object.keys(value).slice(0, 20) : undefined,
  }));
  const scenes = findExaltedScenes();
  console.log("Syrinscape Controller | Exalted Scenes settings:", settings);
  console.log("Syrinscape Controller | Exalted Scenes found:", scenes);
  return { settings, scenes };
}

/* -------------------------------------------------- */
/*   Name matching                                    */
/* -------------------------------------------------- */

const STOP_WORDS = new Set(["the", "of", "a", "an", "at", "and", "in", "on", "to", "by", "for"]);

/**
 * Split a name into comparable words: lower case, "&" as "and", no numbers or filler words,
 * plural "s" dropped.
 * @param {string} text
 * @returns {Set<string>}
 */
function words(text) {
  return new Set(String(text ?? "").toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(w => w && !STOP_WORDS.has(w) && !/^\d+$/.test(w))
    .map(w => ((w.length > 3) && w.endsWith("s") ? w.slice(0, -1) : w)));
}

/* -------------------------------------------------- */

/**
 * How well a mood name fits a scene name, from 0 to 1.
 * @param {Set<string>} sceneWords
 * @param {Set<string>} moodWords
 * @returns {number}
 */
function matchScore(sceneWords, moodWords) {
  if (!sceneWords.size || !moodWords.size) return 0;
  let hits = 0;
  for (const w of sceneWords) if (moodWords.has(w)) hits++;
  return (0.7 * hits / sceneWords.size) + (0.3 * hits / moodWords.size);
}

/* -------------------------------------------------- */

/**
 * Suggest moods for a scene name.
 * @param {string} sceneName
 * @param {{value: string, label: string, words: Set<string>}[]} moods
 * @param {number} [limit=8]
 * @returns {{value: string, label: string, score: number}[]}
 */
function suggestMoods(sceneName, moods, limit = 8) {
  const sceneWords = words(sceneName);
  return moods
    .map(m => ({ value: m.value, label: m.label, score: matchScore(sceneWords, m.words) }))
    .filter(m => m.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/* -------------------------------------------------- */
/*   Auto-link                                        */
/* -------------------------------------------------- */

/** Suggestions at or above this score are ticked by default. */
const AUTO_TICK_SCORE = 0.5;

/**
 * Suggest a mood for every Exalted Scene without a link, by name, and save the ones the GM keeps.
 * @returns {Promise<boolean>}    Whether links were saved.
 */
export async function openAutoLinkDialog() {
  const options = moodOptions();
  if (!options.length) {
    ui.notifications.warn("SYRINSCAPE.SceneMoods.PickerNoData", { localize: true });
    return false;
  }
  const links = foundry.utils.deepClone(game.settings.get(moduleId, EXALTED_SETTING));
  const linkedNames = new Set(Object.values(links).map(l => l?.name));
  const scenes = findExaltedScenes().filter(s => !links[s.key]?.moods?.length && !linkedNames.has(s.name));
  if (!scenes.length) {
    ui.notifications.info(i18n("AutoNone"));
    return false;
  }

  const moods = options.map(o => ({ ...o, words: words(syrinscapeControl.storage.soundData?.get(o.value)?.name ?? o.label) }));
  const rows = scenes.map(scene => ({ ...scene, suggestions: suggestMoods(scene.name, moods) }));

  let content = `<p class="hint">${i18n("AutoHint")}</p><div class="syrinscape-autolink-list">`;
  for (const [i, row] of rows.entries()) {
    const best = row.suggestions[0];
    const tick = best && (best.score >= AUTO_TICK_SCORE);
    const choices = row.suggestions.map((s, j) => `<option value="${esc(s.value)}" ${j === 0 ? "selected" : ""}>${esc(s.label)}</option>`).join("");
    content += `<div class="syrinscape-autolink-row">
      <input type="checkbox" name="use_${i}" ${tick ? "checked" : ""} ${best ? "" : "disabled"}>
      <span class="scene">${esc(row.name)}</span>
      <select name="mood_${i}" ${best ? "" : "disabled"}>${choices || `<option value="">${i18n("AutoNoMatch")}</option>`}</select>
    </div>`;
  }
  content += "</div>";

  const result = await foundry.applications.api.DialogV2.prompt({
    window: { title: "SYRINSCAPE.Links.AutoTitle", resizable: true },
    position: { width: 760, height: 680 },
    content,
    ok: {
      label: "SYRINSCAPE.Links.AutoSave",
      callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object,
    },
    rejectClose: false,
  });
  if (!result) return false;

  let count = 0;
  for (const [i, row] of rows.entries()) {
    const mood = parseMoodIds(result[`mood_${i}`])[0];
    if (!result[`use_${i}`] || !mood) continue;
    links[row.key] = { name: row.name, moods: [mood], stopOthers: true };
    count++;
  }
  await game.settings.set(moduleId, EXALTED_SETTING, links);
  ui.notifications.info(game.i18n.format("SYRINSCAPE.Links.AutoSaved", { count }));
  return true;
}

/* -------------------------------------------------- */
/*   Export / import                                  */
/* -------------------------------------------------- */

/**
 * Collect all links into one object.
 * @returns {object}
 */
function collectLinks() {
  const scenes = game.scenes.filter(s => {
    const f = s.flags?.[moduleId];
    return parseMoodIds(f?.moods).length || parseMoodIds(f?.combatMoods).length;
  }).map(s => {
    const f = s.flags[moduleId];
    return {
      id: s.id,
      name: s.name,
      moods: parseMoodIds(f.moods),
      combatMoods: parseMoodIds(f.combatMoods),
      stopOthers: f.stopOthers ?? true,
    };
  });
  return {
    module: moduleId,
    version: 1,
    exported: new Date().toISOString(),
    exaltedScenes: game.settings.get(moduleId, EXALTED_SETTING),
    scenes,
    combatMoods: game.settings.get(moduleId, COMBAT_SETTING),
    pickerSoundsets: game.settings.get(moduleId, SOUNDSET_SETTING),
  };
}

/* -------------------------------------------------- */

/**
 * Download all links as a JSON file.
 */
export function exportLinks() {
  const data = collectLinks();
  const filename = `syrinscape-links-${game.world.id}.json`;
  const save = foundry.utils.saveDataToFile ?? globalThis.saveDataToFile;
  save(JSON.stringify(data, null, 2), "text/json", filename);
}

/* -------------------------------------------------- */

/**
 * Ask for a JSON file and import its links. Imported links win over existing ones with the same scene.
 * @returns {Promise<boolean>}    Whether anything was imported.
 */
export async function importLinks() {
  const file = await new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.click();
  });
  if (!file) return false;

  let data;
  try {
    data = JSON.parse(await file.text());
    if (data?.module !== moduleId) throw new Error("Not a Syrinscape links file");
  } catch (err) {
    ui.notifications.error(i18n("ImportInvalid"));
    console.warn(err);
    return false;
  }

  const links = { ...game.settings.get(moduleId, EXALTED_SETTING), ...(data.exaltedScenes ?? {}) };
  await game.settings.set(moduleId, EXALTED_SETTING, links);
  if (Array.isArray(data.combatMoods) && data.combatMoods.length) {
    await game.settings.set(moduleId, COMBAT_SETTING, parseMoodIds(data.combatMoods));
  }
  if (Array.isArray(data.pickerSoundsets) && data.pickerSoundsets.length) {
    await game.settings.set(moduleId, SOUNDSET_SETTING, data.pickerSoundsets);
  }

  const updates = [];
  let missing = 0;
  for (const entry of data.scenes ?? []) {
    const scene = game.scenes.get(entry.id) ?? game.scenes.getName(entry.name);
    if (!scene) {
      missing++;
      continue;
    }
    updates.push({
      _id: scene.id,
      [`flags.${moduleId}.moods`]: parseMoodIds(entry.moods).join(","),
      [`flags.${moduleId}.combatMoods`]: parseMoodIds(entry.combatMoods).join(","),
      [`flags.${moduleId}.stopOthers`]: entry.stopOthers ?? true,
    });
  }
  if (updates.length) await getDocumentClass("Scene").updateDocuments(updates);

  ui.notifications.info(game.i18n.format("SYRINSCAPE.Links.Imported", {
    exalted: Object.keys(data.exaltedScenes ?? {}).length,
    scenes: updates.length,
    missing,
  }));
  return true;
}

/* -------------------------------------------------- */
/*   Manager window                                   */
/* -------------------------------------------------- */

/**
 * A window that lists all mood links and offers auto-link, export, import and the default combat moods.
 */
export class MoodLinksManager extends foundry.applications.api.ApplicationV2 {
  /** @inheritdoc */
  static DEFAULT_OPTIONS = {
    id: "syrinscape-mood-links",
    tag: "form",
    classes: ["syrinscape", "mood-links"],
    window: {
      title: "SYRINSCAPE.Links.Title",
      icon: "fa-solid fa-music",
      resizable: true,
      contentClasses: ["standard-form"],
    },
    position: { width: 680, height: 720 },
    actions: {
      editLink: MoodLinksManager.#onEditLink,
      removeLink: MoodLinksManager.#onRemoveLink,
      openScene: MoodLinksManager.#onOpenScene,
      autoLink: MoodLinksManager.#onAutoLink,
      exportLinks: () => exportLinks(),
      importLinks: MoodLinksManager.#onImport,
    },
    form: {
      handler: MoodLinksManager.#onSubmit,
      submitOnChange: false,
      closeOnSubmit: false,
    },
  };

  /* -------------------------------------------------- */

  /** @inheritdoc */
  async _renderHTML(context, options) {
    const links = Object.entries(game.settings.get(moduleId, EXALTED_SETTING))
      .filter(([, l]) => l?.moods?.length)
      .sort(([, a], [, b]) => String(a.name).localeCompare(String(b.name)));
    const scenes = game.scenes.filter(s => {
      const f = s.flags?.[moduleId];
      return parseMoodIds(f?.moods).length || parseMoodIds(f?.combatMoods).length;
    }).sort((a, b) => a.name.localeCompare(b.name));
    const moodsText = ids => parseMoodIds(ids).map(id => esc(moodLabel(id))).join(", ") || "–";

    let html = `
      <section class="syrinscape-links-tools flexrow">
        <button type="button" data-action="autoLink"><i class="fa-solid fa-wand-magic-sparkles"></i> ${i18n("AutoButton")}</button>
        <button type="button" data-action="exportLinks"><i class="fa-solid fa-file-export"></i> ${i18n("Export")}</button>
        <button type="button" data-action="importLinks"><i class="fa-solid fa-file-import"></i> ${i18n("Import")}</button>
      </section>

      <fieldset>
        <legend>${i18n("CombatLegend")}</legend>
        <div class="form-group stacked">
          <div class="syrinscape-picker-slot"></div>
          <p class="hint">${i18n("CombatHint")}</p>
        </div>
        <button type="submit"><i class="fa-solid fa-save"></i> ${i18n("SaveCombat")}</button>
      </fieldset>

      <fieldset>
        <legend>${i18n("ExaltedLegend")} (${links.length})</legend>
        <ul class="syrinscape-links-list">`;
    for (const [key, link] of links) {
      html += `<li data-key="${esc(key)}">
          <span class="name">${esc(link.name || key)}</span>
          <span class="moods">${moodsText(link.moods)}</span>
          <a data-action="editLink" data-tooltip="${i18n("Edit")}"><i class="fa-solid fa-pen"></i></a>
          <a data-action="removeLink" data-tooltip="${i18n("Remove")}"><i class="fa-solid fa-trash"></i></a>
        </li>`;
    }
    if (!links.length) html += `<li class="hint">${i18n("None")}</li>`;
    html += `</ul></fieldset>

      <fieldset>
        <legend>${i18n("ScenesLegend")} (${scenes.length})</legend>
        <ul class="syrinscape-links-list">`;
    for (const scene of scenes) {
      const f = scene.flags[moduleId];
      const combat = parseMoodIds(f.combatMoods).length ? ` · ⚔ ${moodsText(f.combatMoods)}` : "";
      html += `<li data-scene-id="${scene.id}">
          <span class="name">${esc(scene.name)}</span>
          <span class="moods">${moodsText(f.moods)}${combat}</span>
          <a data-action="openScene" data-tooltip="${i18n("Edit")}"><i class="fa-solid fa-pen"></i></a>
        </li>`;
    }
    if (!scenes.length) html += `<li class="hint">${i18n("None")}</li>`;
    html += "</ul></fieldset>";

    const div = document.createElement("div");
    div.innerHTML = html;
    mountPicker(div, "combatMoods", game.settings.get(moduleId, COMBAT_SETTING));
    return div;
  }

  /* -------------------------------------------------- */

  /** @inheritdoc */
  _replaceHTML(result, content, options) {
    content.replaceChildren(result);
  }

  /* -------------------------------------------------- */

  /**
   * Save the default combat moods.
   * @this {MoodLinksManager}
   * @param {SubmitEvent} event
   * @param {HTMLFormElement} form
   * @param {foundry.applications.ux.FormDataExtended} formData
   */
  static async #onSubmit(event, form, formData) {
    await game.settings.set(moduleId, COMBAT_SETTING, parseMoodIds(formData.object.combatMoods));
    ui.notifications.info("SYRINSCAPE.SceneMoods.Saved", { localize: true });
  }

  /* -------------------------------------------------- */

  /**
   * @this {MoodLinksManager}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #onEditLink(event, target) {
    const key = target.closest("[data-key]").dataset.key;
    const link = game.settings.get(moduleId, EXALTED_SETTING)[key];
    if (await openExaltedLinkDialog({ key, name: link?.name || key })) this.render();
  }

  /* -------------------------------------------------- */

  /**
   * @this {MoodLinksManager}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #onRemoveLink(event, target) {
    const key = target.closest("[data-key]").dataset.key;
    const links = foundry.utils.deepClone(game.settings.get(moduleId, EXALTED_SETTING));
    delete links[key];
    await game.settings.set(moduleId, EXALTED_SETTING, links);
    this.render();
  }

  /* -------------------------------------------------- */

  /**
   * @this {MoodLinksManager}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onOpenScene(event, target) {
    game.scenes.get(target.closest("[data-scene-id]").dataset.sceneId)?.sheet.render(true);
  }

  /* -------------------------------------------------- */

  /**
   * @this {MoodLinksManager}
   */
  static async #onAutoLink() {
    if (await openAutoLinkDialog()) this.render();
  }

  /* -------------------------------------------------- */

  /**
   * @this {MoodLinksManager}
   */
  static async #onImport() {
    if (await importLinks()) this.render();
  }
}

/* -------------------------------------------------- */

/**
 * Open the manager window.
 * @returns {MoodLinksManager}
 */
export function openMoodLinksManager() {
  const app = foundry.applications.instances.get("syrinscape-mood-links") ?? new MoodLinksManager();
  app.render({ force: true });
  return app;
}

/* -------------------------------------------------- */

/**
 * Register the settings menu entry and the manager button in the Exalted Scenes dock.
 */
export function registerMoodLinks() {
  Hooks.once("init", () => {
    game.settings.registerMenu(moduleId, "moodLinksMenu", {
      name: "SYRINSCAPE.Links.MenuName",
      label: "SYRINSCAPE.Links.MenuLabel",
      hint: "SYRINSCAPE.Links.MenuHint",
      icon: "fa-solid fa-music",
      type: MoodLinksManager,
      restricted: true,
    });
  });

  // Small "all links" button next to the "Syrinscape mood" button in the Exalted Scenes dock.
  Hooks.on("renderExaltedScenesGMLiveDock", (app, html) => {
    if (!game.user.isGM || html.querySelector(".syrinscape-links-open")) return;
    const anchor = html.querySelector(".syrinscape-exalted-link");
    if (!anchor) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "syrinscape-links-open";
    button.dataset.tooltip = "SYRINSCAPE.Links.Title";
    button.innerHTML = "<i class=\"fa-solid fa-list\" inert></i>";
    button.addEventListener("click", () => openMoodLinksManager());
    anchor.after(button);
  });
}
