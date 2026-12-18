# Syrinscape Controller (Scene Moods fork)

Play [Syrinscape](https://syrinscape.com) moods and one-shots inside Foundry VTT, and let your scenes pick the music for you.

This is a fork of [Syrinscape Controller](https://github.com/MetaMorphic-Digital/syrinscape-control) by MetaMorphic Digital, which is itself a successor to Wojtek Polak's [SyrinControl](https://foundryvtt.com/packages/fvtt-syrin-control). Everything the original does still works. On top of that, this fork adds:

- **Moods for scenes:** activating a Foundry scene starts its moods.
- **Moods for [Exalted Scenes](https://foundryvtt.com/packages/exalted-scenes):** broadcasting an Exalted Scene starts its moods.
- **Combat music:** combat starts its own moods, and ending combat brings the scene's music back.
- **Smooth scene changes:** only the moods that don't belong to the new scene stop.
- **Link manager:** see every link in one place, link many scenes to moods at once with bulk link, and export or import your links as a backup.
- **Bug fixes and quality of life:** toggling hotbar macros, a search field in the browser, fewer console errors, and lighter loading for players.

Everything runs in the browser. You don't need to install any extra software.

---

## Contents

1. [Requirements](#requirements)
2. [Installation](#installation)
3. [First setup](#first-setup)
4. [The Syrinscape sidebar tab](#the-syrinscape-sidebar-tab)
5. [Moods for Foundry scenes](#moods-for-foundry-scenes)
6. [Moods for Exalted Scenes](#moods-for-exalted-scenes)
7. [Combat music](#combat-music)
8. [The link manager](#the-link-manager)
9. [Browser, playlists and macros](#browser-playlists-and-macros)
10. [Settings](#settings)
11. [Macro and console API](#macro-and-console-api)
12. [Troubleshooting](#troubleshooting)
13. [Credits and license](#credits-and-license)

---

## Requirements

- Foundry VTT **v14** (build 14.364 or newer).
- A Syrinscape account with an active subscription, and your Syrinscape **auth token**.
- Optional: [Exalted Scenes](https://foundryvtt.com/packages/exalted-scenes) (by Wand & Widgets), if you want moods for Exalted Scenes.

It works the same with any game system and on The Forge, self-hosted Foundry or the desktop app.

## Installation

Install from this manifest URL:

```
https://github.com/V3rotti/syrinscape-control/releases/latest/download/module.json
```

- **Foundry:** Setup → Add-on Modules → Install Module → paste the URL into "Manifest URL" → Install.
- **The Forge:** Bazaar → Install via manifest → paste the URL.

Then enable **Syrinscape Controller** in your world under Game Settings → Manage Modules.

> **Note:** this fork uses the same module ID as the original (`syrinscape-control`). It replaces the original if that's installed, and your token, playlists and macros keep working. Updates then come from this fork. Don't install both side by side.

## First setup

1. **Copy your token.** On [syrinscape.com/account/auth-token](https://syrinscape.com/account/auth-token/), copy your token. In Foundry, open Game Settings → Configure Settings → Syrinscape Controller, paste it into **Auth Token**, and save. Foundry reloads.

   ![Auth token setting](/assets/settings.png)

2. **Load your sounds.** Open the **Syrinscape** tab (palm tree) in the sidebar and click **Browser**. The first time, the module fetches your catalog of moods and one-shots. This can take a moment.

   ![Playlist tab](/assets/playlist-tab.png)

3. **Refresh after changes.** After you create new moods or soundsets on Syrinscape, or add them to your account, click **Refresh Listing** in the browser. Syrinscape asks that you don't do this more than about once a week.

4. **Optional: limit the mood picker to your own soundsets.** Under Configure Settings → Syrinscape Controller → **Mood picker soundsets → Choose soundsets**, tick the soundsets you actually use, for example the ones in your Syrinscape campaign. From then on, the mood pickers only offer those moods instead of the whole catalog. Leave everything unticked to offer all moods.

5. **Players** don't need to do anything. They hear the music in their own browser as soon as they've clicked once in Foundry, which is the browser's audio unlock. They don't need a Syrinscape account.

## The Syrinscape sidebar tab

GMs get a **Syrinscape** tab (palm tree icon) in the right sidebar with everything in one place:

- **Now playing:** the mood Syrinscape plays, also when you started it from a Stream Deck or the Syrinscape app. Stop all, the Syrinscape volume, the full browser and the Syrinscape web player.
- **Exalted Scenes:** the live scene with Play, Link playing and Edit, and a filterable list of all scenes. See [Moods for Exalted Scenes](#moods-for-exalted-scenes).
- **Moods:** a quick search over your moods with play and stop.
- **Tools:** Refresh listing and the mood picker soundset filter. The full Syrinscape Browser opens from the Browser button under Now playing.

### The catalog is saved on the server

The list of your soundsets and moods is saved as a file on the Foundry server (on the Forge: in your Assets Library, folder `syrinscape-control/<world>`), and each GM browser keeps a copy. When you open the world on another computer, it loads the newer file by itself, so you only press **Refresh listing** after you created or changed something in Syrinscape. The file contains no Syrinscape token, and players never download it.

### Own Syrinscape volume

Syrinscape has its own volume slider by default (setting **Own Syrinscape volume**), separate from Foundry's **Environment** volume: it shows in the Syrinscape tab and, for players, below the Environment slider in the playlists tab. Each player sets their own volume.

## Moods for Foundry scenes

Open a scene's configuration (right-click the scene → Configure). The **Basics** tab now has a **Syrinscape** section:

- **Moods to play:** type part of a mood or soundset name, pick a mood from the list and press Enter. You can add several moods, and remove one with the ×.
- **Stop other moods first:** whether other moods stop before these start (see [Scene change](#settings)).
- **Combat moods:** see [Combat music](#combat-music).

When you **activate** the scene, its moods start for everyone. Moods that are already playing don't restart, so jumping back and forth between two scenes with the same music doesn't interrupt it.

## Moods for Exalted Scenes

Everything for Exalted Scenes is in the **Exalted Scenes** block of the [Syrinscape tab](#the-syrinscape-sidebar-tab):

- **Live scene:** the scene that is broadcast right now and its moods. **Play** starts its moods, **Link playing** links whatever plays right now to it (for example a mood you started from a Stream Deck), and **Edit** opens the mood picker for it. From then on, broadcasting that scene starts its moods.
- **Scene list:** all your Exalted Scenes with their moods. Filter by **Linked** (default), **Unlinked** or **All**, search by scene or mood name, click a scene to edit its link, or press ▶ to play its moods.
- **Bulk link** and the [link manager](#the-link-manager) sit next to the search field.

## Combat music

When combat starts in the combat tracker, the module plays combat moods:

1. the scene's own **Combat moods** (in the scene configuration), or, if it has none,
2. the **default combat moods** (set in the link manager).

When combat ends (End Combat), the combat moods stop and the moods that played before return. If you switch scenes during combat, the music stays on combat, and after the fight the music of the *new* scene plays.

If no combat moods are set, combat doesn't change the music. You can turn the whole feature off with the **Combat music** setting.

## The link manager

Open it from Configure Settings → Syrinscape Controller → **Mood links → Manage mood links**, or from the list button in the Exalted Scenes dock. It shows:

- **Bulk link:** lists every Exalted Scene and Foundry scene with its current mood. Filter by name or show only scenes without a link, tick the scenes, choose a mood (grouped by soundset), and click "Link ticked". Repeat for the next group, then click "Save links". "Remove link from ticked" clears links the same way.
- **Export / Import:** saves all links as a JSON file, including Exalted Scene links, Foundry scene links, default combat moods and the soundset filter. Import adds the links from such a file, and imported links replace existing ones for the same scene. Use it as a backup, or to bring your links into another world.
- **Default combat moods:** pick them and click "Save combat moods".
- **Exalted Scenes:** every linked Exalted Scene, with ✎ (edit without broadcasting) and 🗑 (remove).
- **Foundry scenes:** every scene with moods. ✎ opens its configuration.

## Browser, playlists and macros

These work as in the original module, with a few improvements.

- **Syrinscape Browser** (Syrinscape tab → Browser): moods and one-shots in two tabs, filters on the left, and a new **search field** for names and soundsets that filters as you type. Click the speaker icon to play, and click it again to stop. The icons now update correctly when a mood is replaced by another.

  ![Syrinscape browser](/assets/syrinscape-browser.png)

- **Playlists:** "Create Playlist" in the browser, tick sounds, then confirm. Moods and one-shots become a normal Foundry playlist.
- **Hotbar macros:** drag the grip on the left of an entry onto your hotbar, or right-click it and choose Create Macro. Macros **toggle**: the first click starts the sound and the second stops it. They are stored in a "Syrinscape" macro folder.
- **Syrinscape website:** a button in the Ambient Sounds scene controls opens the Syrinscape web player for mixing.

  ![Website button](/assets/website.png)

## Settings

All of these are under Configure Settings → Syrinscape Controller.

| Setting | What it does |
|---|---|
| **Auth Token** | Your Syrinscape token. Required. |
| **Mood picker soundsets** | Which soundsets the mood pickers offer. None ticked means all. Soundsets you create after saving the filter are offered until you save it again. |
| **Own Syrinscape volume** | Gives Syrinscape its own volume slider instead of following the Environment volume. Needs a reload. On by default. |
| **Mood links** | Opens the link manager. |
| **Combat music** | Play combat moods when combat starts and return to the scene's moods when it ends. On by default. |
| **Scene change** | **Smooth** (default): only moods from other soundsets stop, moods within the same soundset crossfade, and one-shots finish. **Hard cut**: everything stops before the new moods start. |
| **Log Exalted Scenes broadcasts** | Writes what Exalted Scenes sends to the console. Only needed for troubleshooting. Saved per browser. |

## Macro and console API

Everything is available under `syrinscapeControl` and can be used in script macros:

```js
// Playback
syrinscapeControl.utils.playMood(1234567);
syrinscapeControl.utils.stopMood(1234567);
syrinscapeControl.utils.toggleMood(1234567);
syrinscapeControl.utils.playElement(7654321);
syrinscapeControl.utils.toggleElement(7654321);
syrinscapeControl.utils.stopAll();
syrinscapeControl.utils.setVolume(0.8);

// Play several moods like a scene link would (stops other moods first)
syrinscapeControl.scenes.playLinkedMoods(["m:1234567", "m:2345678"]);

// Windows
syrinscapeControl.scenes.openManager();
syrinscapeControl.scenes.openExaltedLinkDialog();
syrinscapeControl.scenes.openBulkLinkDialog();
syrinscapeControl.scenes.openSoundsetFilterDialog();

// Backup
syrinscapeControl.scenes.exportLinks();
syrinscapeControl.scenes.importLinks();
```

Mood and element IDs are the numbers in Syrinscape's remote-control links. A macro created from the browser also contains the ID.

The module also fires the hook `syrinscapeControl.soundDataReady` when the GM's catalog has loaded.

## Troubleshooting

**No sound at all.** Check that the token is set (an error appears at startup if not) and that you have clicked once into Foundry, which the browser needs to allow audio. Ambient volume in Foundry's audio settings also controls Syrinscape's volume.

**My own soundsets or new moods are missing.** Click **Refresh Listing** in the Syrinscape Browser.

**The mood list is empty.** The catalog hasn't loaded yet in this browser. Open the Syrinscape Browser once, and it loads by itself.

**The Exalted Scenes button says no scene was broadcast.** The module only knows about broadcasts since the last reload. Broadcast the scene again, then click the button.

**Bulk link shows no Exalted Scenes.** Exalted Scenes doesn't publish an API, so the module looks for scenes in its stored data. If that fails, run `syrinscapeControl.scenes.debugExaltedStorage()` in the console (F12) and [open an issue](https://github.com/V3rotti/syrinscape-control/issues) with a screenshot of the output.

**Exalted Scene links stopped working after an Exalted Scenes update.** Turn on **Log Exalted Scenes broadcasts**, broadcast a scene, and include the logged payload in an issue.

**Where is my catalog stored?** In the GM's browser (IndexedDB), not in the world, so players don't download it when they join. On a new computer or browser it's fetched once automatically. Worlds that used the original module move their stored catalog over on the first load.

## Credits and license

- Original module: [Syrinscape Controller](https://github.com/MetaMorphic-Digital/syrinscape-control) by MetaMorphic Digital (Zhell), MIT license.
- Inspired by [SyrinControl](https://github.com/frondeus/fvtt-syrin-control) by Wojtek Polak (Frondeus).
- `lib/player.js` and `lib/integration.js` are Syrinscape's own web player libraries, bundled as in the original module.
- Fork additions by V3rotti, also under the MIT license (see [LICENSE](LICENSE)).

Syrinscape is a trademark of Syrinscape Pty Ltd. Exalted Scenes is made by Wand & Widgets. This fork isn't affiliated with either of them.
