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
   * @returns {string}
   */
  #section(id, icon, title, body) {
    const collapsed = this.#collapsed.has(id);
    return `<section class="syrinscape-section ${collapsed ? "collapsed" : ""}" data-section="${id}">
      <h3 data-action="toggleSection"><i class="fa-solid ${icon}" inert></i> ${esc(title)}
        <i class="fa-solid ${collapsed ? "fa-chevron-down" : "fa-chevron-up"} toggle" inert></i></h3>
      <div class="syrinscape-section-body">${body}</div>
    </section>`;
  }

  /* -------------------------------------------------- */

  /**
   * @param {object} context
   * @returns {string}
   */
  #nowPlayingHTML(context) {
    const label = context.playing.length
      ? context.playing.map(id => esc(moodLabel(id))).join("<br>")
      : `<span class="idle">${i18n("NothingPlaying")}</span>`;
    const volume = context.ownVolume
      ? `<label class="syrinscape-volume"><i class="fa-solid fa-volume-high" inert></i>
          <input type="range" name="syrinscapeVolume" min="0" max="1" step="0.05" value="${context.volume}"
            data-tooltip="${i18n("Volume")}"></label>`
      : `<p class="hint">${i18n("VolumeShared")}</p>`;
    const body = `<div class="syrinscape-now-playing-box">${label}</div>
      ${volume}
      <div class="syrinscape-buttons">
        <button type="button" data-action="stopAll"><i class="fa-solid fa-stop" inert></i> ${i18n("StopAll")}</button>
        <button type="button" data-action="launchPlayer" data-tooltip="${i18n("LaunchPlayerHint")}">
          <i class="fa-solid fa-tree-palm" inert></i> ${i18n("LaunchPlayer")}</button>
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
    const moods = ids => ids.length ? ids.map(id => esc(moodLabel(id))).join(", ") : `<span class="idle">${i18n("NoLink")}</span>`;

    let liveBox;
    if (live.key) {
      liveBox = `<div class="syrinscape-live">
        <div class="name"><i class="fa-solid fa-tower-broadcast" inert></i> ${esc(live.name)}</div>
        <div class="moods">${moods(liveMoods)}</div>
        <div class="syrinscape-buttons">
          <button type="button" data-action="linkPlaying" ${playing.length ? "" : "disabled"}
            data-tooltip="${i18n("LinkPlayingHint")}"><i class="fa-solid fa-link" inert></i> ${i18n("LinkPlaying")}</button>
          <button type="button" data-action="editLive"><i class="fa-solid fa-pen" inert></i> ${i18n("Edit")}</button>
        </div>
      </div>`;
    } else {
      liveBox = `<p class="hint">${i18n("NoLiveScene")}</p>`;
    }

    const scenes = findExaltedScenes();
    const rows = scenes.map(({ key, name }) => {
      const link = links[key] ?? Object.values(links).find(l => l?.name === name);
      const ids = link?.moods ?? [];
      return `<li data-key="${esc(key)}" data-name="${esc(name)}" data-search="${esc(`${name} ${ids.map(moodLabel).join(" ")}`.toLowerCase())}"
        class="${ids.length ? "linked" : ""}">
        <a data-action="editScene" class="scene"><span class="name">${esc(name)}</span>
          <span class="moods">${moods(ids)}</span></a>
        ${ids.length ? `<a data-action="playScene" data-tooltip="${i18n("PlayLinked")}"><i class="fa-solid fa-play" inert></i></a>` : ""}
      </li>`;
    }).join("");
    const linked = scenes.filter(s => (links[s.key] ?? Object.values(links).find(l => l?.name === s.name))?.moods?.length).length;

    const body = `${liveBox}
      <div class="syrinscape-buttons">
        <button type="button" data-action="bulkLink"><i class="fa-solid fa-layer-group" inert></i> ${i18n("BulkLink")}</button>
        <button type="button" data-action="manager"><i class="fa-solid fa-list" inert></i> ${i18n("AllLinks")}</button>
      </div>
      <input type="search" name="sceneSearch" value="${esc(this.#sceneQuery)}" placeholder="${i18n("SceneSearch")}">
      <p class="hint">${game.i18n.format("SYRINSCAPE.Sidebar.SceneCount", { linked, total: scenes.length })}</p>
      <ul class="syrinscape-es-scenes">${rows}</ul>`;
    return this.#section("exalted", "fa-film", i18n("Exalted"), body);
  }

  /* -------------------------------------------------- */

  /**
   * @param {object} context
   * @returns {string}
   */
  #moodsHTML(context) {
    const body = context.hasData
      ? `<input type="search" name="moodSearch" value="${esc(this.#moodQuery)}" placeholder="${i18n("MoodSearch")}">
        <ul class="syrinscape-mood-list">${this.#moodRowsHTML()}</ul>
        <button type="button" data-action="openBrowser"><i class="fa-solid fa-file-audio" inert></i> ${i18n("OpenBrowser")}</button>`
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
        <a data-action="toggleMood"><i class="fa-solid ${playing ? "fa-stop" : "fa-play"}" inert></i> ${esc(label)}</a></li>`;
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
    const body = `<div class="syrinscape-buttons stacked">
      <button type="button" data-action="refresh"><i class="fa-solid fa-rotate" inert></i> ${i18n("Refresh")}</button>
      <button type="button" data-action="soundsetFilter"><i class="fa-solid fa-filter" inert></i> ${i18n("SoundsetFilter")}</button>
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
      box.innerHTML = playing.length
        ? playing.map(id => esc(moodLabel(id))).join("<br>")
        : `<span class="idle">${i18n("NothingPlaying")}</span>`;
    }
    const linkButton = this.element.querySelector("[data-action=linkPlaying]");
    if (linkButton) linkButton.disabled = !playing.length;
    for (const li of this.element.querySelectorAll(".syrinscape-mood-list li[data-id]")) {
      const on = playing.includes(li.dataset.id);
      li.classList.toggle("playing", on);
      const icon = li.querySelector("i");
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
  const row = ambient?.closest("li, .form-group, .volume, div");
  if (!row) return;
  const own = document.createElement(row.tagName);
  own.className = `${row.className} syrinscape-playlist-volume`;
  own.innerHTML = `<label><i class="fa-solid fa-tree-palm" inert></i> ${i18n("VolumeLabel")}</label>
    <input type="range" name="syrinscapeVolume" min="0" max="1" step="0.05" value="${game.settings.get(moduleId, "volume")}">`;
  row.after(own);
  const input = own.querySelector("input");
  input.addEventListener("input", () => setSyrinscapeVolume(input.valueAsNumber, { save: false }));
  input.addEventListener("change", () => setSyrinscapeVolume(input.valueAsNumber));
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
      default: false,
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
