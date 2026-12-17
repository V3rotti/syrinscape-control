import { moduleId } from "./constants.mjs";
import { cacheGet, cacheSet } from "./cache.mjs";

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
   * The catalog lives in the GM's browser (IndexedDB), not in a world setting.
   * @param {boolean} [reset=false] Whether to re-download the bulk data and reset the available lists.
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

    // not awaiting so this can run in parallel
    this.loadSoundSets(reset);

    // Always empty the legacy world setting. World settings are sent to every client on load,
    // so a catalog left there makes each player download it on every reload.
    const legacy = await this.#takeLegacySetting("bulkData", {});

    /** @type {Record<string, object>|undefined} */
    let data = reset ? null : await cacheGet("bulkData");

    if (foundry.utils.isEmpty(data) && !reset && legacy) {
      data = legacy;
      await cacheSet("bulkData", data);
    }

    if (foundry.utils.isEmpty(data)) {
      const rawData = await syrinscapeControl.sound.bulkData();
      if (!rawData) return false;
      data = rawData.reduce((acc, e) => {
        acc[e.id] = e;
        return acc;
      }, {});
      await cacheSet("bulkData", data);
      ui.notifications.success("SYRINSCAPE.BulkDataRequest.Success", { localize: true });
    }

    this.#bulk = data;
    this.#collection = null;
    this.#initialized = true;
    if (reset) this.#resetBrowser();
    Hooks.callAll("syrinscapeControl.soundDataReady", this);
    return true;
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
   * Loads up soundset data.
   * @param {boolean} [reset=false]   Whether to reload the list of soundsets.
   */
  async loadSoundSets(reset = false) {
    if (!game?.ready) {
      Hooks.once("ready", () => this.loadSoundSets(reset));
      return;
    }
    if (!game.user?.isActiveGM) return;

    if (this.#soundsetData && !reset) {
      throw new Error("The soundsets have already been initialized!");
    }

    // See initializeSoundData: the legacy world setting is emptied in any case.
    const legacy = await this.#takeLegacySetting("soundsetInfo", []);

    let data = reset ? null : await cacheGet("soundsetInfo");
    if (foundry.utils.isEmpty(data) && !reset && legacy) {
      data = legacy;
      await cacheSet("soundsetInfo", data);
    }
    if (foundry.utils.isEmpty(data)) {
      await syrinscape.config.init();
      data = await syrinscapeControl.sound.listSoundSets();
      await cacheSet("soundsetInfo", data);
    }

    this.#soundsetData = data;
    this.#soundsets = null;
    if (ui.syrinscapeBrowser?.rendered) ui.syrinscapeBrowser.render();
    Hooks.callAll("syrinscapeControl.soundSetsReady", this);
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
