import { moduleId } from "./constants.mjs";
import {
  COMBAT_SETTING, EXALTED_SETTING, SOUNDSET_SETTING,
  moodLabel, moodOptions, mountPicker, openExaltedLinkDialog, parseMoodIds,
} from "./scene-moods.mjs";

/**
 * Managing mood links: an overview window, bulk linking of scenes to moods,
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
/*   Bulk link                                        */
/* -------------------------------------------------- */

/**
 * Every scene that can carry a link: Exalted Scenes first, then Foundry scenes.
 * @returns {{id: string, kind: "exalted"|"scene", key: string, name: string, moods: string[]}[]}
 */
function bulkRows() {
  const links = game.settings.get(moduleId, EXALTED_SETTING);
  const exalted = findExaltedScenes().map(s => ({
    kind: "exalted", key: s.key, name: s.name, moods: parseMoodIds(links[s.key]?.moods),
  }));
  const scenes = game.scenes.contents
    .map(s => ({ kind: "scene", key: s.id, name: s.name, moods: parseMoodIds(s.flags?.[moduleId]?.moods) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return [...exalted, ...scenes].map((r, i) => ({ ...r, id: String(i) }));
}

/* -------------------------------------------------- */

/**
 * The mood options as a <select>, grouped by soundset.
 * @param {{value: string, label: string, soundset: string, name: string}[]} options
 * @returns {string}
 */
function moodSelectHTML(options) {
  const groups = new Map();
  for (const o of options) {
    if (!groups.has(o.soundset)) groups.set(o.soundset, []);
    groups.get(o.soundset).push(o);
  }
  let html = `<select class="syrinscape-bulk-mood"><option value="">${i18n("BulkPickMood")}</option>`;
  for (const [soundset, list] of groups) {
    html += `<optgroup label="${esc(soundset || "–")}">`;
    for (const o of list) html += `<option value="${esc(o.value)}">${esc(o.name ?? o.label)}</option>`;
    html += "</optgroup>";
  }
  return `${html}</select>`;
}

/* -------------------------------------------------- */

/**
 * Link many scenes at once: tick scenes, pick a mood, apply, and save.
 * Works for Exalted Scenes and Foundry scenes alike.
 * @returns {Promise<boolean>}    Whether links were saved.
 */
export async function openBulkLinkDialog() {
  const options = moodOptions();
  if (!options.length) {
    ui.notifications.warn("SYRINSCAPE.SceneMoods.PickerNoData", { localize: true });
    return false;
  }
  const rows = bulkRows();
  if (!rows.length) {
    ui.notifications.info(i18n("BulkNoScenes"));
    return false;
  }

  /** Pending changes: row id -> mood id, or null to remove the link. */
  const changes = new Map();
  const current = ids => ids.map(id => esc(moodLabel(id))).join(", ") || "–";

  let content = `<p class="hint">${i18n("BulkHint")}</p>
    <div class="syrinscape-bulk-tools">
      <input type="search" class="syrinscape-bulk-search" placeholder="${i18n("BulkSearch")}">
      <label class="syrinscape-bulk-unlinked"><input type="checkbox"> ${i18n("BulkOnlyUnlinked")}</label>
    </div>
    <div class="syrinscape-bulk-tools">
      ${moodSelectHTML(options)}
      <button type="button" class="syrinscape-bulk-apply"><i class="fa-solid fa-link"></i> ${i18n("BulkApply")}</button>
      <button type="button" class="syrinscape-bulk-clear"><i class="fa-solid fa-link-slash"></i> ${i18n("BulkRemove")}</button>
    </div>
    <div class="syrinscape-bulk-list">
      <div class="syrinscape-bulk-row header">
        <input type="checkbox" class="syrinscape-bulk-all" data-tooltip="${i18n("BulkTickAll")}">
        <span>${i18n("BulkScene")}</span><span>${i18n("BulkCurrent")}</span><span>${i18n("BulkNew")}</span>
      </div>`;
  let lastKind = null;
  for (const row of rows) {
    if (row.kind !== lastKind) {
      content += `<div class="syrinscape-bulk-group">${i18n(row.kind === "exalted" ? "ExaltedLegend" : "ScenesLegend")}</div>`;
      lastKind = row.kind;
    }
    content += `<label class="syrinscape-bulk-row" data-row="${row.id}" data-name="${esc(row.name.toLowerCase())}" data-linked="${row.moods.length ? 1 : 0}">
        <input type="checkbox" class="syrinscape-bulk-tick">
        <span class="name">${esc(row.name)}</span>
        <span class="moods">${current(row.moods)}</span>
        <span class="new"></span>
      </label>`;
  }
  content += "</div>";

  const result = await foundry.applications.api.DialogV2.prompt({
    window: { title: "SYRINSCAPE.Links.BulkTitle", resizable: true },
    position: { width: 860, height: 760 },
    content,
    ok: {
      label: "SYRINSCAPE.Links.BulkSave",
      callback: () => true,
    },
    rejectClose: false,
    render: (event, dialog) => {
      const element = dialog?.element ?? event?.target?.element;
      if (!element) return;
      const search = element.querySelector(".syrinscape-bulk-search");
      const unlinked = element.querySelector(".syrinscape-bulk-unlinked input");
      const select = element.querySelector(".syrinscape-bulk-mood");
      const rowEls = [...element.querySelectorAll(".syrinscape-bulk-row[data-row]")];
      const visible = () => rowEls.filter(r => !r.hidden);
      const ticked = () => visible().filter(r => r.querySelector(".syrinscape-bulk-tick").checked);

      const filter = () => {
        const q = search.value.trim().toLowerCase();
        for (const r of rowEls) {
          const linked = changes.has(r.dataset.row) ? changes.get(r.dataset.row) !== null : r.dataset.linked === "1";
          r.hidden = (!!q && !r.dataset.name.includes(q)) || (unlinked.checked && linked);
        }
      };
      const mark = (rowEl, value) => {
        changes.set(rowEl.dataset.row, value);
        const cell = rowEl.querySelector(".new");
        cell.textContent = value ? moodLabel(value) : i18n("BulkRemoved");
        rowEl.classList.add("changed");
        rowEl.querySelector(".syrinscape-bulk-tick").checked = false;
      };

      search.addEventListener("input", filter);
      search.addEventListener("keydown", ev => {
        if (ev.key === "Enter") ev.preventDefault();
      });
      unlinked.addEventListener("change", filter);
      element.querySelector(".syrinscape-bulk-all").addEventListener("change", ev => {
        for (const r of visible()) r.querySelector(".syrinscape-bulk-tick").checked = ev.currentTarget.checked;
      });
      element.querySelector(".syrinscape-bulk-apply").addEventListener("click", () => {
        if (!select.value) return ui.notifications.warn(i18n("BulkPickFirst"));
        const list = ticked();
        if (!list.length) return ui.notifications.warn(i18n("BulkTickFirst"));
        for (const r of list) mark(r, select.value);
        element.querySelector(".syrinscape-bulk-all").checked = false;
      });
      element.querySelector(".syrinscape-bulk-clear").addEventListener("click", () => {
        const list = ticked();
        if (!list.length) return ui.notifications.warn(i18n("BulkTickFirst"));
        for (const r of list) mark(r, null);
        element.querySelector(".syrinscape-bulk-all").checked = false;
      });
    },
  });
  if (!result || !changes.size) return false;

  const links = foundry.utils.deepClone(game.settings.get(moduleId, EXALTED_SETTING));
  const updates = [];
  for (const [id, mood] of changes) {
    const row = rows[Number(id)];
    if (row.kind === "exalted") {
      if (mood) links[row.key] = { name: row.name, moods: [mood], stopOthers: links[row.key]?.stopOthers ?? true };
      else delete links[row.key];
    } else {
      updates.push({ _id: row.key, [`flags.${moduleId}.moods`]: mood ?? "" });
    }
  }
  await game.settings.set(moduleId, EXALTED_SETTING, links);
  if (updates.length) await getDocumentClass("Scene").updateDocuments(updates);
  ui.notifications.info(game.i18n.format("SYRINSCAPE.Links.BulkSaved", { count: changes.size }));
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
 * A window that lists all mood links and offers bulk link, export, import and the default combat moods.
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
      bulkLink: MoodLinksManager.#onBulkLink,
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
        <button type="button" data-action="bulkLink"><i class="fa-solid fa-link"></i> ${i18n("BulkButton")}</button>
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
  static async #onBulkLink() {
    if (await openBulkLinkDialog()) this.render();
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
