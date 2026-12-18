import { moduleId } from "./constants.mjs";
import { cacheGet, cacheSet } from "./cache.mjs";
import { CATALOG_SETTING, downloadCatalog, uploadCatalog } from "./catalog-file.mjs";

/** @import { SyrinCollection } from "./api.mjs" */

/**
 * @typedef {object} SoundsetData
 * @property {number} _id         Internal id of the sound set.
 * @property {string} name        Name used by elements.
 * @property {string} fullName    Human-readable label of the sound set.
 * @property {string} url         The url of the sound set.
 * @property {string} uuid        The uuid of the sound set.
 */

export default class SyrinscapeStorage {
  /**
   * Has sound data been initialized?
   * @type {boolean}
   */
  #initialized = false;

  /* -------------------------------------------------- */

  /**
   * Has sound data been initialized?
   * @type {boolean}
   */
  get initialized() {
    return this.#initialized;
  }

  /* -------------------------------------------------- */

  /**
   * Cached collection.
   * @type {SyrinCollection}
   */
  #collection = null;

  /* -------------------------------------------------- */

  /**
   * The raw catalog, keyed by entry id. Only loaded for the active GM.
   * @type {Record<string, object>|null}
   */
  #bulk = null;

  /* -------------------------------------------------- */

  /**
   * The raw soundset list. Only loaded for the active GM.
   * @type {object[]|null}
   */
  #soundsetData = null;

  /* -------------------------------------------------- */

  /**
   * Read a legacy world setting and clear it, so players stop downloading it on login.
   * @param {string} key        The setting key.
   * @param {any} empty         The empty value to store afterwards.
   * @returns {Promise<any>}    The legacy value, or null.
   */
  async #takeLegacySetting(key, empty) {
    const value = game.settings.get(moduleId, key);
    if (foundry.utils.isEmpty(value)) return null;
    await game.settings.set(moduleId, key, empty);
    return value;
  }

  /* -------------------------------------------------- */

  /**
   * Perform initialization of sound data.
   * The catalog is kept in a file on the server (see catalog-file.mjs) and copied into the GM's
   * browser (IndexedDB). A browser whose copy is older than the server file loads the file again,
   * so switching between computers needs no refresh. Nothing of it is in a world setting.
   * @param {boolean} [reset=false] Whether to re-download everything from Syrinscape.
   * @returns {Promise<boolean|void>}   Whether initialization was successful.
   */
  async initializeSoundData(reset = false) {
    if (!game?.ready) {
      Hooks.once("ready", () => this.initializeSoundData(reset));
      return;
    }
    if (!game.user?.isActiveGM) return;

    if (this.#initialized && !reset) {
      throw new Error("The sound data has already been initialized!");
    }

    // Always empty the legacy world settings. World settings are sent to every client on load,
    // so a catalog left there makes each player download it on every reload.
    const legacyBulk = await this.#takeLegacySetting("bulkData", {});
    const legacySets = await this.#takeLegacySetting("soundsetInfo", []);

    let bulk = null;
    let sets = null;
    let upload = reset;

    if (!reset) {
      const file = game.settings.get(moduleId, CATALOG_SETTING) ?? {};
      bulk = await cacheGet("bulkData");
      sets = await cacheGet("soundsetInfo");
      const localVersion = await cacheGet("catalogVersion");

      // Another computer saved a newer catalog: use it.
      if (file.path && ((file.version !== localVersion) || foundry.utils.isEmpty(bulk))) {
        const remote = await downloadCatalog();
        if (remote) {
          bulk = remote.bulkData;
          sets = remote.soundsetInfo ?? sets;
          await this.#storeLocal(bulk, sets, file.version);
        }
      }

      if (foundry.utils.isEmpty(bulk) && legacyBulk) bulk = legacyBulk;
      if (foundry.utils.isEmpty(sets) && legacySets) sets = legacySets;

      // A catalog that only lives in this browser is put on the server once.
      if (!file.path && !foundry.utils.isEmpty(bulk)) upload = true;
    }

    if (foundry.utils.isEmpty(bulk)) {
      const rawData = await syrinscapeControl.sound.bulkData();
      if (!rawData) return false;
      bulk = rawData.reduce((acc, e) => {
        acc[e.id] = e;
        return acc;
      }, {});
      upload = true;
      ui.notifications.success("SYRINSCAPE.BulkDataRequest.Success", { localize: true });
    }
    if (foundry.utils.isEmpty(sets)) {
      await syrinscape.config.init();
      sets = await syrinscapeControl.sound.listSoundSets();
      upload = true;
    }

    if (upload) {
      const version = await uploadCatalog({ bulkData: bulk, soundsetInfo: sets });
      await this.#storeLocal(bulk, sets, version);
    }

    this.#bulk = bulk;
    this.#collection = null;
    this.#soundsetData = sets;
    this.#soundsets = null;
    this.#initialized = true;
    if (reset) this.#resetBrowser();
    else if (ui.syrinscapeBrowser?.rendered) ui.syrinscapeBrowser.render();
    Hooks.callAll("syrinscapeControl.soundDataReady", this);
    return true;
  }

  /* -------------------------------------------------- */

  /**
   * Keep the catalog in this browser.
   * @param {object} bulk
   * @param {object[]} sets
   * @param {number|null} version   The version of the server file it matches.
   */
  async #storeLocal(bulk, sets, version) {
    await cacheSet("bulkData", bulk);
    await cacheSet("soundsetInfo", sets);
    await cacheSet("catalogVersion", version ?? null);
  }

  /* -------------------------------------------------- */

  /**
   * Replace the browser so it picks up the new data without a page reload.
   */
  #resetBrowser() {
    const wasOpen = ui.syrinscapeBrowser?.rendered;
    ui.syrinscapeBrowser?.close();
    ui.syrinscapeBrowser = new CONFIG.ui.syrinscapeBrowser();
    if (wasOpen) ui.syrinscapeBrowser.render({ force: true });
  }

  /* -------------------------------------------------- */

  /**
   * Stored collection.
   * @type {SyrinCollection}
   */
  get soundData() {
    if (!this.#initialized || !this.#bulk) return null;
    if (this.#collection) return this.#collection;

    const collection = new syrinscapeControl.utils.SyrinCollection();
    for (const [id, object] of Object.entries(this.#bulk)) {
      collection.set(id, object);
    }
    return this.#collection = collection;
  }

  /* -------------------------------------------------- */

  /**
   * Private collection.
   * @type {foundry.utils.Collection<number, SoundsetData> | null}
   */
  #soundsets = null;

  /* -------------------------------------------------- */

  /**
   * A reference to the soundsets information.
   * @type {foundry.utils.Collection<number, SoundsetData>}
   */
  get soundSets() {
    if (this.#soundsets) return this.#soundsets;
    const collection = new foundry.utils.Collection();
    if (!this.#soundsetData) return collection;
    for (const soundset of this.#soundsetData) {
      collection.set(soundset.id, {
        _id: soundset.id,
        name: soundset.name,
        fullName: soundset.full_name,
        url: soundset.url,
        uuid: soundset.uuid,
      });
    }
    return this.#soundsets = collection;
  }

  /* -------------------------------------------------- */
  /*   Tracked playing sounds                           */
  /* -------------------------------------------------- */

  /**
   * All playing sounds.
   * @type {Map<number, object>}
   */
  #playing = new Map();

  /* -------------------------------------------------- */

  /**
   * Ids of all playing elements.
   * @type {Set<number>}
   */
  #playingElements = new Set();

  /* -------------------------------------------------- */

  /**
   * Ids of all playing samples.
   * @type {Set<number>}
   */
  #playingSamples = new Set();

  /* -------------------------------------------------- */

  /**
   * Ids of all playing moods.
   * @remark Not currently used.
   * @type {Set<number>}
   */
  #playingMoods = new Set();

  /* -------------------------------------------------- */

  /**
   * Track a new sound as being actively playing.
   * @param {string} type       The sound type (element, sample, mood).
   * @param {object} details    Sound data.
   */
  _addPlaying(type, details) {
    // Partial updates may not include a primary element ID
    if (!details.elementId) return;
    this.#playing.set(details.elementId, details);
    switch (type) {
      case "sample":
        this.#playingSamples.add(details.elementId);
        break;
      case "element":
        this.#playingElements.add(details.elementId);
        break;
      case "mood": {
        // Only one mood at a time
        for (const previous of this.#playingMoods) {
          if (previous == details.elementId) continue;
          this.#playing.delete(previous);
          this._togglePlayIcons(previous, false);
        }
        const changed = !this.#playingMoods.has(details.elementId) || (this.#playingMoods.size !== 1);
        this.#playingMoods.clear();
        this.#playingMoods.add(details.elementId);
        this._togglePlayIcons(details.elementId, true);
        if (changed) Hooks.callAll("syrinscapeMoodChanged", this.playingMoods);
        break;
      }
    }
  }

  /* -------------------------------------------------- */

  /**
   * Ids of the moods currently tracked as playing.
   * @type {Array<number|string>}
   */
  get playingMoods() {
    return Array.from(this.#playingMoods);
  }

  /* -------------------------------------------------- */

  /**
   * Remove a playing sound from the tracking once it is stopped.
   * @param {string} type             The sound type (element, sample, mood).
   * @param {object|"ALL"} details    Sound data.
   */
  _removePlaying(type, details) {
    this.#playing.delete(details.elementId);
    switch (type) {
      case "sample":
        this.#playingSamples.delete(details.elementId);
        // Cancel one shots after they expire
        // Only the active GM has the sound data and may update playlists.
        if (!game.user?.isActiveGM) break;
        if (this.soundData?.get(`e:${details.elementId}`)?.sub_type === "oneshot") {
          for (const list of game.playlists) {
            // Using == because Syrinscape passes back strings
            const matches = list.sounds.filter(s => s.getFlag(moduleId, "soundId") == details.elementId);
            if (matches.length) list.updateEmbeddedDocuments("PlaylistSound", matches.map(s => ({ _id: s.id, playing: false })));
          }
        }
        break;
      case "element":
        this.#playingElements.delete(details.elementId);
        break;
      case "mood":
        if (details === "ALL") {
          for (const id of this.#playing.keys()) this._togglePlayIcons(id, false);
          this.#playing.clear();
          this.#playingMoods.clear();
          this.#playingElements.clear();
          this.#playingSamples.clear();
          Hooks.callAll("syrinscapeMoodChanged", []);
        } else {
          // Ids arrive as numbers from the socket and as strings from the API.
          const match = [...this.#playingMoods].find(id => String(id) === String(details.elementId));
          if (match === undefined) break;
          this.#playingMoods.delete(match);
          this.#playing.delete(match);
          this._togglePlayIcons(match, false);
          Hooks.callAll("syrinscapeMoodChanged", this.playingMoods);
        }
        break;
    }
  }

  /* -------------------------------------------------- */

  /**
   * Is this mood, sample, element currently playing?
   * @param {string|number} elementId   The id of the sound.
   * @returns {boolean}                 Whether the sound is playing.
   */
  isPlaying(elementId) {
    const id = (typeof elementId === "number") ? elementId : parseInt(elementId.split(":").at(-1));
    return this.#playing.has(id) || this.#playing.has(String(id));
  }

  /* -------------------------------------------------- */

  /**
   * Toggle icon on an element when it starts or stops playing.
   * @param {number} id               The id of the element.
   * @param {boolean} [state=true]    Whether the element is playing.
   */
  _togglePlayIcons(id, state = true) {
    const element = document.getElementById(`syrinscape-element-${id}`);
    if (!element) return;
    element.classList.toggle("fa-volume-high", !state);
    element.classList.toggle("fa-stop", state);
  }
}

/* -------------------------------------------------- */

Hooks.once("init", () => {
  const stg = syrinscapeControl.storage = new SyrinscapeStorage();
  stg.initializeSoundData();

  syrinscape.events.startSample.addListener(event => {
    stg._addPlaying("sample", event.detail);
    stg._togglePlayIcons(event.detail.elementId);
  });
  syrinscape.events.stopSample.addListener(event => {
    stg._removePlaying("sample", event.detail);
    stg._togglePlayIcons(event.detail.elementId, false);
  });

  syrinscape.events.startElement.addListener(event => {
    stg._addPlaying("element", event.detail);
    stg._togglePlayIcons(event.detail.elementId);
  });
  syrinscape.events.stopElement.addListener(event => {
    stg._removePlaying("element", event.detail);
    stg._togglePlayIcons(event.detail.elementId, false);
  });

  // Doing it for moods is different.
  syrinscape.player.socketSystem.onMessage.addListener(({ message, params }) => {
    if (CONFIG.debug.audio) console.debug(message, params);
    switch (message) {
      case "send_full":
      case "send_partial":
        stg._addPlaying("mood", { ...params, elementId: params.mood_pk });
        break;
      case "stop_all":
        stg._removePlaying("mood", "ALL");
    }
  });
});
