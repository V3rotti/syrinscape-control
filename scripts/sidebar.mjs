import { moduleId } from "./constants.mjs";
import {
  EXALTED_SETTING, findExaltedLink, liveExaltedScene, moodLabel, moodOptions, openExaltedLinkDialog,
  openSoundsetFilterDialog, playExaltedLink, playingMoodIds, setExaltedLink, SOUNDSET_KNOWN_SETTING, SOUNDSET_SETTING,
} from "./scene-moods.mjs";
import { findExaltedScenes, openBulkLinkDialog, openMoodLinksManager } from "./mood-links.mjs";
import { confirmRefreshSoundData } from "./browser.mjs";

const { AbstractSidebarTab, Sidebar } = foundry.applications.sidebar;

const esc = value => foundry.utils.escapeHTML(String(value ?? ""));
const i18n = key => game.i18n.localize(`SYRINSCAPE.Sidebar.${key}`);

/** How many moods the search list shows at most. */
const MOOD_LIMIT = 80;

/**
 * One sidebar tab for everything Syrinscape: what plays, the volume, Exalted Scenes links,
 * a quick mood search and the tools. Only GMs get the tab.
 */
export default class SyrinscapeSidebar extends AbstractSidebarTab {
  /** @inheritdoc */
  static DEFAULT_OPTIONS = {
    classes: ["syrinscape-sidebar"],
    window: {
      title: "SYRINSCAPE.Sidebar.Title",
    },
    actions: {
      stopAll: SyrinscapeSidebar.#onStopAll,
      launchPlayer: () => syrinscape.integration.launchAsGameMaster(),
      linkPlaying: SyrinscapeSidebar.#onLinkPlaying,
      editLive: () => openExaltedLinkDialog(),
      editScene: SyrinscapeSidebar.#onEditScene,
      playScene: SyrinscapeSidebar.#onPlayScene,
      bulkLink: () => openBulkLinkDialog(),
      manager: () => openMoodLinksManager(),
      toggleMood: SyrinscapeSidebar.#onToggleMood,
      openBrowser: SyrinscapeSidebar.#onOpenBrowser,
      refresh: () => confirmRefreshSoundData(),
      soundsetFilter: () => openSoundsetFilterDialog(),
      toggleSection: SyrinscapeSidebar.#onToggleSection,
    },
  };

  /** @inheritdoc */
  static tabName = "syrinscape";

  /* -------------------------------------------------- */

  /** Search text for the Exalted Scenes list. */
  #sceneQuery = "";

  /** Search text for the mood list. */
  #moodQuery = "";

  /** Sections the GM collapsed. */
  #collapsed = new Set(["moods"]);

  /** The mood picker options with a lower-case label for searching, built on first use. */
  #moodCache = null;

  /**
   * Forget the cached mood list, after the catalog or the soundset filter changed.
   */
  clearMoodCache() {
    this.#moodCache = null;
  }

  /* -------------------------------------------------- */

  /** @inheritdoc */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const live = liveExaltedScene();
    const links = game.settings.get(moduleId, EXALTED_SETTING) ?? {};
    return Object.assign(context, {
      isGM: game.user.isGM,
      hasData: !!syrinscapeControl.storage?.soundData,
      playing: playingMoodIds(),
      live,
      liveMoods: (live.key && findExaltedLink(links, live)?.link.moods) || [],
      links,
      exaltedActive: !!game.modules.get("exalted-scenes")?.active,
      ownVolume: game.settings.get(moduleId, "ownVolume"),
      volume: game.settings.get(moduleId, "volume"),
    });
  }

  /* -------------------------------------------------- */

  /** @inheritdoc */
  async _renderHTML(context, options) {
    const root = document.createElement("div");
    root.className = "syrinscape-sidebar-content";
    if (!context.isGM) {
      root.innerHTML = `<p class="hint">${i18n("GMOnly")}</p>`;
      return root;
    }
    root.innerHTML = [
      this.#nowPlayingHTML(context),
      context.exaltedActive ? this.#exaltedHTML(context) : "",
      this.#moodsHTML(context),
      this.#toolsHTML(),
    ].join("");
    return root;
  }

  /* -------------------------------------------------- */

  /** @inheritdoc */
  _replaceHTML(result, content, options) {
    content.replaceChildren(result);
  }

  /* -------------------------------------------------- */

  /** @inheritdoc */
  _onRender(context, options) {
    super._onRender(context, options);
    const html = this.element;

    bindVolumeSlider(html.querySelector("input[name=syrinscapeVolume]"));

    const sceneSearch = html.querySelector("input[name=sceneSearch]");
    if (sceneSearch) {
      const apply = () => filterRows(html.querySelectorAll(".syrinscape-es-scenes li"), this.#sceneQuery);
      sceneSearch.addEventListener("input", () => {
        this.#sceneQuery = sceneSearch.value;
        apply();
      });
      apply();
    }

    const moodSearch = html.querySelector("input[name=moodSearch]");
    moodSearch?.addEventListener("input", foundry.utils.debounce(() => {
      this.#moodQuery = moodSearch.value;
      const list = html.querySelector(".syrinscape-mood-list");
      if (list) list.innerHTML = this.#moodRowsHTML();
    }, 150));
  }

  /* -------------------------------------------------- */
  /*   Sections                                         */
  /* -------------------------------------------------- */

  /**
   * A collapsible section.
   * @param {string} id
   * @param {string} icon
   * @param {string} title
   * @param {string} body
   * @param {string} [extra]   Text shown at the right of the header.
   * @returns {string}
   */
  #section(id, icon, title, body, extra = "") {
    const collapsed = this.#collapsed.has(id);
    return `<section class="syrinscape-section ${collapsed ? "collapsed" : ""}" data-section="${id}">
      <header data-action="toggleSection">
        <i class="fa-solid ${icon} fa-fw" inert></i>
        <span class="title">${esc(title)}</span>
        ${extra ? `<span class="extra">${extra}</span>` : ""}
        <i class="fa-solid fa-chevron-${collapsed ? "down" : "up"} toggle" inert></i>
      </header>
      <div class="syrinscape-section-body">${body}</div>
    </section>`;
  }

  /* -------------------------------------------------- */

  /**
   * The mood names for a list of ids, or a dimmed placeholder.
   * @param {string[]} ids
   * @param {string} empty    Localization key of the placeholder.
   * @returns {string}
   */
  static #moodNames(ids, empty) {
    return ids.length
      ? ids.map(id => esc(moodLabel(id))).join("<br>")
      : `<span class="idle">${i18n(empty)}</span>`;
  }

  /* -------------------------------------------------- */

  /**
   * @param {object} context
   * @returns {string}
   */
  #nowPlayingHTML(context) {
    const volume = context.ownVolume
      ? `<div class="syrinscape-volume">
          <i class="fa-solid fa-volume-high fa-fw" inert></i>
          <input type="range" name="syrinscapeVolume" min="0" max="1" step="0.05" value="${context.volume}"
            aria-label="${i18n("Volume")}">
        </div>`
      : `<p class="hint">${i18n("VolumeShared")}</p>`;
    const body = `
      <div class="syrinscape-card ${context.playing.length ? "active" : ""}">
        <i class="fa-solid fa-waveform-lines fa-fw lead" inert></i>
        <div class="syrinscape-now-playing-box">${SyrinscapeSidebar.#moodNames(context.playing, "NothingPlaying")}</div>
      </div>
      ${volume}
      <div class="syrinscape-buttons">
        <button type="button" data-action="stopAll"><i class="fa-solid fa-stop" inert></i>${i18n("StopAll")}</button>
        <button type="button" data-action="openBrowser"><i class="fa-solid fa-file-audio" inert></i>${i18n("Browser")}</button>
        <button type="button" data-action="launchPlayer" data-tooltip="${i18n("LaunchPlayerHint")}">
          <i class="fa-solid fa-tree-palm" inert></i>${i18n("LaunchPlayer")}</button>
      </div>`;
    return this.#section("playing", "fa-music", i18n("NowPlaying"), body);
  }

  /* -------------------------------------------------- */

  /**
   * @param {object} context
   * @returns {string}
   */
  #exaltedHTML(context) {
    const { live, liveMoods, playing, links } = context;

    const liveBox = live.key
      ? `<div class="syrinscape-card live">
          <i class="fa-solid fa-tower-broadcast fa-fw lead" inert></i>
          <div class="text">
            <div class="name">${esc(live.name)}</div>
            <div class="moods">${SyrinscapeSidebar.#moodNames(liveMoods, "NoLink")}</div>
          </div>
        </div>
        <div class="syrinscape-buttons">
          <button type="button" data-action="linkPlaying" ${playing.length ? "" : "disabled"}
            data-tooltip="${i18n("LinkPlayingHint")}"><i class="fa-solid fa-link" inert></i>${i18n("LinkPlaying")}</button>
          <button type="button" data-action="editLive"><i class="fa-solid fa-pen" inert></i>${i18n("Edit")}</button>
        </div>`
      : `<p class="hint">${i18n("NoLiveScene")}</p>`;

    const scenes = findExaltedScenes();
    // Fall back to a name match only for links whose key matches no scene (e.g. stored by an older version),
    // so two scenes with the same name don't share a link.
    const sceneKeys = new Set(scenes.map(s => s.key));
    const byName = new Map(Object.entries(links).filter(([k]) => !sceneKeys.has(k)).map(([, l]) => [l?.name, l]));
    let linked = 0;
    const rows = scenes.map(({ key, name }) => {
      const ids = (links[key] ?? byName.get(name))?.moods ?? [];
      if (ids.length) linked++;
      const labels = ids.map(moodLabel);
      const search = `${name} ${labels.join(" ")}`.toLowerCase();
      return `<li data-key="${esc(key)}" data-name="${esc(name)}" data-search="${esc(search)}"
        class="${ids.length ? "linked" : ""} ${key === live.key ? "live" : ""}">
        <a data-action="editScene" class="scene">
          <span class="name">${esc(name)}</span>
          <span class="moods">${labels.length ? labels.map(esc).join(", ") : i18n("NoLink")}</span>
        </a>
        ${ids.length ? `<a class="play" data-action="playScene" data-tooltip="${i18n("PlayLinked")}"><i class="fa-solid fa-play" inert></i></a>` : ""}
      </li>`;
    }).join("");

    const body = `${liveBox}
      <div class="syrinscape-toolbar">
        <input type="search" name="sceneSearch" value="${esc(this.#sceneQuery)}" placeholder="${i18n("SceneSearch")}">
        <button type="button" class="icon" data-action="bulkLink" data-tooltip="${i18n("BulkLink")}"><i class="fa-solid fa-layer-group" inert></i></button>
        <button type="button" class="icon" data-action="manager" data-tooltip="${i18n("AllLinks")}"><i class="fa-solid fa-list" inert></i></button>
      </div>
      <ul class="syrinscape-es-scenes syrinscape-list">${rows}</ul>`;
    const extra = game.i18n.format("SYRINSCAPE.Sidebar.SceneCount", { linked, total: scenes.length });
    return this.#section("exalted", "fa-film", i18n("Exalted"), body, extra);
  }

  /* -------------------------------------------------- */

  /**
   * @param {object} context
   * @returns {string}
   */
  #moodsHTML(context) {
    const body = context.hasData
      ? `<input type="search" name="moodSearch" value="${esc(this.#moodQuery)}" placeholder="${i18n("MoodSearch")}">
        <ul class="syrinscape-mood-list syrinscape-list">${this.#moodRowsHTML()}</ul>`
      : `<p class="hint">${game.i18n.localize("SYRINSCAPE.SceneMoods.PickerNoData")}</p>`;
    return this.#section("moods", "fa-magnifying-glass", i18n("Moods"), body);
  }

  /* -------------------------------------------------- */

  /**
   * The rows of the mood list for the current search.
   * @returns {string}
   */
  #moodRowsHTML() {
    const words = this.#moodQuery.toLowerCase().split(/\s+/).filter(Boolean);
    this.#moodCache ??= moodOptions().map(o => ({ ...o, search: o.label.toLowerCase() }));
    const all = this.#moodCache.filter(o => words.every(w => o.search.includes(w)));
    const rows = all.slice(0, MOOD_LIMIT).map(({ value, label }) => {
      const playing = syrinscapeControl.storage?.isPlaying(value);
      return `<li data-id="${esc(value)}" class="${playing ? "playing" : ""}">
        <a data-action="toggleMood" class="scene"><span class="name">${esc(label)}</span></a>
        <a class="play" data-action="toggleMood"><i class="fa-solid ${playing ? "fa-stop" : "fa-play"}" inert></i></a></li>`;
    }).join("");
    const more = all.length > MOOD_LIMIT
      ? `<li class="hint">${game.i18n.format("SYRINSCAPE.Sidebar.MoreMoods", { count: all.length - MOOD_LIMIT })}</li>`
      : "";
    return rows + more;
  }

  /* -------------------------------------------------- */

  /**
   * @returns {string}
   */
  #toolsHTML() {
    const body = `<div class="syrinscape-buttons">
      <button type="button" data-action="refresh"><i class="fa-solid fa-rotate" inert></i>${i18n("Refresh")}</button>
      <button type="button" data-action="soundsetFilter"><i class="fa-solid fa-filter" inert></i>${i18n("SoundsetFilter")}</button>
    </div>`;
    return this.#section("tools", "fa-screwdriver-wrench", i18n("Tools"), body);
  }

  /* -------------------------------------------------- */
  /*   Live updates                                     */
  /* -------------------------------------------------- */

  /**
   * Update what is playing without a full render, so search fields keep their focus.
   */
  refreshPlaying() {
    if (!this.rendered) return;
    const playing = playingMoodIds();
    const box = this.element.querySelector(".syrinscape-now-playing-box");
    if (box) {
      box.innerHTML = SyrinscapeSidebar.#moodNames(playing, "NothingPlaying");
      box.closest(".syrinscape-card")?.classList.toggle("active", !!playing.length);
    }
    const linkButton = this.element.querySelector("[data-action=linkPlaying]");
    if (linkButton) linkButton.disabled = !playing.length;
    const list = this.element.querySelector(".syrinscape-mood-list");
    if (list) list.innerHTML = this.#moodRowsHTML();
  }

  /* -------------------------------------------------- */
  /*   Actions                                          */
  /* -------------------------------------------------- */

  /** @this {SyrinscapeSidebar} */
  static async #onStopAll() {
    await syrinscapeControl.utils.stopAll();
  }

  /** @this {SyrinscapeSidebar} */
  static async #onLinkPlaying() {
    const live = liveExaltedScene();
    const playing = playingMoodIds();
    if (!live.key || !playing.length) return;
    await setExaltedLink(live, playing);
    ui.notifications.info(game.i18n.format("SYRINSCAPE.Sidebar.Linked", {
      scene: live.name, mood: playing.map(moodLabel).join(", "),
    }));
  }

  /**
   * @this {SyrinscapeSidebar}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #onEditScene(event, target) {
    const { key, name } = target.closest("li").dataset;
    await openExaltedLinkDialog({ key, name });
  }

  /**
   * @this {SyrinscapeSidebar}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #onPlayScene(event, target) {
    const { key, name } = target.closest("li").dataset;
    // A manual play starts the moods even during combat.
    await playExaltedLink({ key, name }, { force: true, remember: false });
  }

  /**
   * @this {SyrinscapeSidebar}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #onToggleMood(event, target) {
    await syrinscapeControl.utils.toggleMood(target.closest("li").dataset.id);
  }

  /** @this {SyrinscapeSidebar} */
  static #onOpenBrowser() {
    if (!syrinscapeControl.storage?.soundData) {
      ui.notifications.error("SYRINSCAPE.BROWSER.WARNING.cached", { localize: true });
      return;
    }
    ui.syrinscapeBrowser.render({ force: true });
  }

  /**
   * @this {SyrinscapeSidebar}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onToggleSection(event, target) {
    const section = target.closest("[data-section]");
    const id = section.dataset.section;
    const collapsed = !this.#collapsed.delete(id);
    if (collapsed) this.#collapsed.add(id);
    section.classList.toggle("collapsed", collapsed);
    const icon = target.querySelector(".toggle");
    icon?.classList.toggle("fa-chevron-down", collapsed);
    icon?.classList.toggle("fa-chevron-up", !collapsed);
  }
}

/* -------------------------------------------------- */

/**
 * Hide list rows that don't match every word of the query.
 * @param {NodeListOf<HTMLElement>} rows
 * @param {string} query
 */
function filterRows(rows, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  for (const row of rows) row.hidden = !words.every(w => row.dataset.search?.includes(w));
}

/* -------------------------------------------------- */

/**
 * Set the Syrinscape volume of this client, when it has its own volume.
 * @param {number} value                  Between 0 and 1.
 * @param {object} [options]
 * @param {boolean} [options.save=true]   Store the value in the client setting.
 */
export function setSyrinscapeVolume(value, { save = true } = {}) {
  if (!Number.isFinite(value)) return;
  try {
    syrinscapeControl.utils.setVolume(value).catch(err => console.warn("Syrinscape Controller | Could not set the volume.", err));
  } catch (err) {
    console.warn("Syrinscape Controller | Could not set the volume.", err);
  }
  if (save) game.settings.set(moduleId, "volume", value);
  for (const input of document.querySelectorAll("input[name=syrinscapeVolume]")) {
    if (input.valueAsNumber !== value) input.value = value;
  }
}

/* -------------------------------------------------- */

/**
 * Make a slider set the Syrinscape volume: live while dragging, saved on release.
 * @param {HTMLInputElement|null} slider
 */
function bindVolumeSlider(slider) {
  slider?.addEventListener("input", () => setSyrinscapeVolume(slider.valueAsNumber, { save: false }));
  slider?.addEventListener("change", () => setSyrinscapeVolume(slider.valueAsNumber));
}

/* -------------------------------------------------- */

/**
 * Add a Syrinscape slider below the Environment slider of the playlist directory,
 * so players can set the Syrinscape volume too.
 * @param {foundry.applications.api.ApplicationV2} app
 * @param {HTMLElement} html
 */
function onRenderPlaylistDirectory(app, html) {
  if (!game.settings.get(moduleId, "ownVolume") || html.querySelector(".syrinscape-playlist-volume")) return;
  const ambient = html.querySelector("[name=globalAmbientVolume]");
  const row = ambient?.closest("li") ?? ambient?.parentElement;
  if (!row) return;

  // Copy Foundry's own Environment row, so the label, speaker icon and slider line up with the others.
  const own = row.cloneNode(true);
  own.classList.add("syrinscape-playlist-volume");
  for (const el of [own, ...own.querySelectorAll("*")]) {
    for (const attr of ["data-action", "id", "for", "data-tooltip", "aria-label"]) el.removeAttribute(attr);
  }
  const label = own.querySelector("label") ?? own.querySelector(".label, span");
  if (label) label.textContent = i18n("VolumeLabel");
  const value = game.settings.get(moduleId, "volume");
  const old = own.querySelector("[name=globalAmbientVolume]");
  const slider = document.createElement("input");
  slider.type = "range";
  slider.name = "syrinscapeVolume";
  slider.min = "0";
  slider.max = "1";
  slider.step = "0.05";
  slider.value = String(value);
  slider.className = old.className;
  slider.ariaLabel = i18n("Volume");
  old.replaceWith(slider);
  row.after(own);

  bindVolumeSlider(slider);
  // Stop Foundry's own volume handlers from treating this slider as one of theirs.
  for (const type of ["input", "change"]) slider.addEventListener(type, event => event.stopPropagation());
}

/* -------------------------------------------------- */

/**
 * Register the sidebar tab, the volume settings and the hooks that keep the tab current.
 * Must run before Foundry builds the user interface.
 */
export function registerSidebar() {
  CONFIG.ui.syrinscape = SyrinscapeSidebar;

  // Put the tab just before the settings tab.
  const settings = Sidebar.TABS.settings;
  delete Sidebar.TABS.settings;
  Sidebar.TABS.syrinscape = { tooltip: "SYRINSCAPE.Sidebar.Title", icon: "fa-solid fa-tree-palm", gmOnly: true };
  if (settings) Sidebar.TABS.settings = settings;

  Hooks.once("init", () => {
    game.settings.register(moduleId, "ownVolume", {
      name: "SYRINSCAPE.Sidebar.OwnVolumeName",
      hint: "SYRINSCAPE.Sidebar.OwnVolumeHint",
      type: new foundry.data.fields.BooleanField(),
      scope: "world",
      config: true,
      default: true,
      requiresReload: true,
    });
    game.settings.register(moduleId, "volume", {
      type: new foundry.data.fields.NumberField({ min: 0, max: 1, step: 0.05, initial: 0.5 }),
      scope: "client",
      config: false,
      default: 0.5,
    });
  });

  // Players never see the tab.
  Hooks.on("renderSidebar", (app, html) => {
    if (game.user.isGM) return;
    const button = html.querySelector("nav [data-tab=syrinscape]");
    (button?.closest("li") ?? button)?.remove();
  });

  // One debounced render for all triggers, and only on the GM's client, where the tab exists.
  const rerender = foundry.utils.debounce(() => {
    if (game.user.isGM && ui.syrinscape?.rendered) ui.syrinscape.render();
  }, 200);
  const onSetting = setting => {
    const key = setting.key ?? "";
    if ([SOUNDSET_SETTING, SOUNDSET_KNOWN_SETTING].some(k => key === `${moduleId}.${k}`)) ui.syrinscape?.clearMoodCache();
    if (key.startsWith(`${moduleId}.`) || key.startsWith("exalted-scenes.")) rerender();
  };
  Hooks.on("syrinscapeMoodChanged", () => ui.syrinscape?.refreshPlaying());
  Hooks.on("syrinscapeLiveSceneChanged", rerender);
  const onCatalog = () => {
    ui.syrinscape?.clearMoodCache();
    rerender();
  };
  Hooks.on("syrinscapeControl.soundDataReady", onCatalog);
  Hooks.on("syrinscapeControl.soundSetsReady", onCatalog);
  Hooks.on("createSetting", onSetting);
  Hooks.on("updateSetting", onSetting);
  Hooks.on("renderPlaylistDirectory", onRenderPlaylistDirectory);
}
