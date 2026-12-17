import { moduleId } from "./constants.mjs";
import {
  EXALTED_SETTING, liveExaltedScene, moodLabel, moodOptions, openExaltedLinkDialog,
  openSoundsetFilterDialog, parseMoodIds, playLinkedMoods, setExaltedLink,
} from "./scene-moods.mjs";
import { findExaltedScenes, openBulkLinkDialog, openMoodLinksManager } from "./mood-links.mjs";

const { AbstractSidebarTab, Sidebar } = foundry.applications.sidebar;

const esc = value => foundry.utils.escapeHTML?.(String(value ?? "")) ?? String(value ?? "");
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
      refresh: SyrinscapeSidebar.#onRefresh,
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

  /* -------------------------------------------------- */

  /** @inheritdoc */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const playing = parseMoodIds(syrinscapeControl.storage?.playingMoods ?? []);
    const live = liveExaltedScene();
    const links = game.settings.get(moduleId, EXALTED_SETTING) ?? {};
    const liveLink = live.key ? (links[live.key] ?? Object.values(links).find(l => live.name && (l?.name === live.name))) : null;
    return Object.assign(context, {
      isGM: game.user.isGM,
      hasData: !!syrinscapeControl.storage?.soundData,
      playing,
      live,
      liveMoods: liveLink?.moods ?? [],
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

    const volume = html.querySelector("input[name=syrinscapeVolume]");
    volume?.addEventListener("input", () => setSyrinscapeVolume(volume.valueAsNumber, { save: false }));
    volume?.addEventListener("change", () => setSyrinscapeVolume(volume.valueAsNumber));

    const sceneSearch = html.querySelector("input[name=sceneSearch]");
    sceneSearch?.addEventListener("input", () => {
      this.#sceneQuery = sceneSearch.value;
      filterRows(html.querySelectorAll(".syrinscape-es-scenes li"), this.#sceneQuery);
    });
    if (sceneSearch) filterRows(html.querySelectorAll(".syrinscape-es-scenes li"), this.#sceneQuery);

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
    const linkOf = (key, name) => links[key] ?? Object.values(links).find(l => name && (l?.name === name));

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
    let linked = 0;
    const rows = scenes.map(({ key, name }) => {
      const ids = linkOf(key, name)?.moods ?? [];
      if (ids.length) linked++;
      const search = `${name} ${ids.map(moodLabel).join(" ")}`.toLowerCase();
      return `<li data-key="${esc(key)}" data-name="${esc(name)}" data-search="${esc(search)}"
        class="${ids.length ? "linked" : ""} ${key === live.key ? "live" : ""}">
        <a data-action="editScene" class="scene">
          <span class="name">${esc(name)}</span>
          <span class="moods">${ids.length ? ids.map(id => esc(moodLabel(id))).join(", ") : i18n("NoLink")}</span>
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
    const all = moodOptions().filter(o => words.every(w => o.label.toLowerCase().includes(w)));
    const rows = all.slice(0, MOOD_LIMIT).map(({ value, label }) => {
      const playing = syrinscapeControl.storage?.isPlaying(value);
      return `<li data-id="${value}" class="${playing ? "playing" : ""}">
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
    const playing = parseMoodIds(syrinscapeControl.storage?.playingMoods ?? []);
    const box = this.element.querySelector(".syrinscape-now-playing-box");
    if (box) {
      box.innerHTML = SyrinscapeSidebar.#moodNames(playing, "NothingPlaying");
      box.closest(".syrinscape-card")?.classList.toggle("active", !!playing.length);
    }
    const linkButton = this.element.querySelector("[data-action=linkPlaying]");
    if (linkButton) linkButton.disabled = !playing.length;
    for (const li of this.element.querySelectorAll(".syrinscape-mood-list li[data-id]")) {
      const on = playing.includes(li.dataset.id);
      li.classList.toggle("playing", on);
      const icon = li.querySelector(".play i");
      icon?.classList.toggle("fa-stop", on);
      icon?.classList.toggle("fa-play", !on);
    }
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
    const playing = parseMoodIds(syrinscapeControl.storage?.playingMoods ?? []);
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
    const links = game.settings.get(moduleId, EXALTED_SETTING) ?? {};
    const link = links[key] ?? Object.values(links).find(l => l?.name === name);
    if (link?.moods?.length) await playLinkedMoods(link.moods, { stopOthers: link.stopOthers ?? true, force: true });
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

  /** @this {SyrinscapeSidebar} */
  static async #onRefresh() {
    const refresh = await foundry.applications.api.DialogV2.confirm({
      window: { title: "SYRINSCAPE.BROWSER.REFRESHDATA.title" },
      content: `<p>${game.i18n.localize("SYRINSCAPE.BROWSER.REFRESHDATA.content")}</p>`,
      position: { width: 400 },
    });
    if (!refresh) return;
    await syrinscapeControl.storage.initializeSoundData(true);
    await syrinscapeControl.storage.loadSoundSets(true);
  }

  /**
   * @this {SyrinscapeSidebar}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onToggleSection(event, target) {
    const id = target.closest("[data-section]").dataset.section;
    if (this.#collapsed.has(id)) this.#collapsed.delete(id);
    else this.#collapsed.add(id);
    this.render();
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
    syrinscape.player.audioSystem.setLocalVolume(value);
    syrinscape.config.lastLocalVolume = value;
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

  slider.addEventListener("input", () => setSyrinscapeVolume(slider.valueAsNumber, { save: false }));
  slider.addEventListener("change", () => setSyrinscapeVolume(slider.valueAsNumber));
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

  const rerender = () => {
    if (ui.syrinscape?.rendered) ui.syrinscape.render();
  };
  Hooks.on("syrinscapeMoodChanged", () => ui.syrinscape?.refreshPlaying());
  Hooks.on("syrinscapeLiveSceneChanged", rerender);
  Hooks.on("syrinscapeControl.soundDataReady", rerender);
  const onSetting = foundry.utils.debounce(setting => {
    if (setting.key?.startsWith(`${moduleId}.`) || setting.key?.startsWith("exalted-scenes.")) rerender();
  }, 300);
  Hooks.on("createSetting", onSetting);
  Hooks.on("updateSetting", onSetting);
  Hooks.on("renderPlaylistDirectory", onRenderPlaylistDirectory);
}
