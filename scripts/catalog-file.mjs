import { moduleId } from "./constants.mjs";

/**
 * The Syrinscape catalog as a JSON file on the Foundry server (or in the Forge assets library),
 * so every GM computer gets the same catalog without its own refresh. The world setting
 * CATALOG_SETTING only holds the file's path and a version stamp, so players download nothing.
 */

/** The world setting with `{ source, path, version }` of the catalog file. */
export const CATALOG_SETTING = "catalogFile";

/* -------------------------------------------------- */

/**
 * Where files go: the Forge assets library on the Forge, else the user data folder.
 * @returns {string}
 */
function fileSource() {
  return globalThis.ForgeVTT?.usingTheForge ? "forgevtt" : "data";
}

/* -------------------------------------------------- */

/**
 * The FilePicker class of this Foundry version.
 * @returns {typeof foundry.applications.apps.FilePicker}
 */
function picker() {
  return foundry.applications.apps.FilePicker.implementation;
}

/* -------------------------------------------------- */

/**
 * Remove every string that contains the Syrinscape token. The remote control links carry it,
 * and a file on the server can be fetched by anyone who knows its address.
 * @param {any} value
 * @param {string} token
 * @returns {any}
 */
function stripToken(value, token) {
  if (!token) return value;
  if (typeof value === "string") return value.includes(token) ? undefined : value;
  if (Array.isArray(value)) return value.map(v => stripToken(v, token)).filter(v => v !== undefined);
  if (value && (typeof value === "object")) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const clean = stripToken(v, token);
      if (clean !== undefined) out[k] = clean;
    }
    return out;
  }
  return value;
}

/* -------------------------------------------------- */

/**
 * Create the folder for the catalog, one level at a time. Existing folders are fine.
 * @param {string} source
 * @param {string} path
 */
async function ensureFolder(source, path) {
  let current = "";
  for (const part of path.split("/")) {
    current = current ? `${current}/${part}` : part;
    try {
      await picker().createDirectory(source, current, {});
    } catch {
      // Exists already, or the server refused; the upload reports real problems.
    }
  }
}

/* -------------------------------------------------- */

/**
 * Upload the catalog and point the world setting at it.
 * @param {{bulkData: object, soundsetInfo: object[]}} catalog
 * @returns {Promise<number|null>}    The new version stamp, or null if the upload failed.
 */
export async function uploadCatalog(catalog) {
  try {
    const source = fileSource();
    const folder = `${moduleId}/${game.world.id}`;
    await ensureFolder(source, folder);
    const version = Date.now();
    const clean = stripToken({ version, ...catalog }, syrinscape.config?.token ?? game.settings.get(moduleId, "authToken"));
    const file = new File([JSON.stringify(clean)], "catalog.json", { type: "application/json" });
    const result = await picker().upload(source, folder, file, {}, { notify: false });
    const path = result?.path;
    if (!path) throw new Error("The server returned no path.");
    await game.settings.set(moduleId, CATALOG_SETTING, { source, path, version });
    return version;
  } catch (err) {
    console.warn("Syrinscape Controller | Could not save the catalog on the server. It stays in this browser only.", err);
    return null;
  }
}

/* -------------------------------------------------- */

/**
 * Download the catalog file the world setting points at.
 * @returns {Promise<{version: number, bulkData: object, soundsetInfo: object[]}|null>}
 */
export async function downloadCatalog() {
  const { path, version } = game.settings.get(moduleId, CATALOG_SETTING) ?? {};
  if (!path) return null;
  try {
    const url = new URL(path, window.location.href);
    url.searchParams.set("v", String(version));
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    return foundry.utils.isEmpty(data?.bulkData) ? null : data;
  } catch (err) {
    console.warn("Syrinscape Controller | Could not load the catalog from the server.", err);
    return null;
  }
}

/* -------------------------------------------------- */

/**
 * Register the world setting.
 */
export function registerCatalogSetting() {
  game.settings.register(moduleId, CATALOG_SETTING, {
    type: new foundry.data.fields.ObjectField(),
    scope: "world",
    config: false,
    default: {},
  });
}
