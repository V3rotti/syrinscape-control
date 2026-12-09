# Syrinscape Controller

A spiritual successor to Wojtek Polak's (Frondeus) [SyrinControl](https://foundryvtt.com/packages/fvtt-syrin-control), this module allows you to control and play syrinscape elements within Foundry. This module works entirely within your browser running Foundry and does not require installing or running any third party software.

### How to use

To be able to play sounds from Syrinscape, you will need your personal authentication token to allow third party applications like Foundry to fetch them.

You can grab your authentication token at https://syrinscape.com/account/auth-token/. Then paste it into the game settings seen here:

![image](/assets/settings.png)

After this is done, move to the Playlist tab and open the Syrinscape Browser.

![image](/assets/playlist-tab.png)
![image](/assets/syrinscape-browser.png)

Here you will be able to fetch your data from Syrinscape directly. It is recommended you only do this once there is a new update on the website or when you have created new moods you wish to make available in Foundry.

You may need to refresh (F5) your browser after fetching the data such that it is stored correctly.

Afterwards, you should be able to see all your available, owned moods and one-shots and be able to play them at will.

### Playlists

The Syrinscape browser acccessed through the Playlist tab allows you to create custom playlists. Simply click the "Create Playlist" button in the browser (not in the Playlist tab), select the sounds you want, then finalize.

### Macros

To the left of each mood or one-shot in the browser is a draggable element. You can drag this onto your hotbar to create a utility macro for playing this single sound. Good for on-demand sound effects!

To reduce clutter, all macros created this way are stored in an automatically generated folder named "Syrinscape" in your macro directory to the right.

### Website

A tool is added to the AmbientSound canvas layer in left-side controls. This takes you to the Syrinscape website for direct customization.

![image](/assets/website.png)

## Additions in this fork

### Moods for scenes

Open a scene's configuration. Its Ambience tab has a **Syrinscape** section where you pick one or more moods by name. When you activate the scene, those moods start. With "Stop other sounds first" ticked, everything else stops before they start. Moods that already play are not restarted.

### Moods for Exalted Scenes

If [Exalted Scenes](https://foundryvtt.com/packages/exalted-scenes) is active, its GM live dock gets a **Syrinscape mood** button. Broadcast a scene, click the button, pick the moods and save. From then on, broadcasting that scene starts its moods. The same window lists your other links so you can remove them.

From a macro: `syrinscapeControl.scenes.openExaltedLinkDialog()`.

### Only your own soundsets in the picker

In the module settings, **Mood picker soundsets → Choose soundsets** lets you tick the soundsets the mood picker offers, for example the ones in your Syrinscape campaign. Tick none to offer every mood.

### Combat music

Each scene's Syrinscape section also has **Combat moods**. When combat starts, those moods play (or the default combat moods, if the scene has none). When combat ends, the scene's moods come back. Turn this off with the "Combat music" module setting.

### Scene changes

The "Scene change" module setting decides what happens to the music already playing. **Smooth** (default) only stops moods from other soundsets, so moods in the same soundset crossfade and one-shots finish. **Hard cut** stops everything first.

### Managing links

**Module settings → Mood links → Manage mood links** (or the list button next to "Syrinscape mood" in the Exalted Scenes dock) opens a window with:

- all Exalted Scene and Foundry scene links, to edit or remove them without showing the scene,
- the default combat moods,
- **Auto-link by name**: suggests a mood for every Exalted Scene that has no link yet, based on matching names, for you to check and confirm,
- **Export** and **Import** of all links as a JSON file, as a backup or for another world.

### Syrinscape catalog stays with the GM

The catalog of your Syrinscape moods and elements used to be saved as a world setting, which every player downloaded when they joined. It now lives in the GM's browser (IndexedDB). Existing data moves over by itself the first time the GM loads the world. On a new browser or computer the GM's client fetches it again once.

### Smaller fixes

- Hotbar macros now toggle: a second click stops the sound.
- The browser has a search field for names and soundsets.
- Switching moods updates the play/stop icons in the browser.
- Player clients no longer throw errors when a one-shot ends.
- The session id now syncs to player clients when it changes.
