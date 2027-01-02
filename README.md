<p align="center">
  <img src="assets/icon.png" alt="Media Queue Card" width="128" />
</p>

<h1 align="center">Media Queue Card</h1>

<p align="center">
  A Home Assistant Tile-styled Now Playing card with embedded Tile features, dynamic cover-art accent colours, multi-speaker switching, and interactive queue management.
</p>

---

## ✨ Features

* **Tile-Styled Now Playing Hero:**
  * Supports **Horizontal** and **Vertical** content layouts with native Home Assistant `ha-ripple` feedback and configurable tap actions (`more-info`, `toggle`, or `none`).
  * **Adaptive Cover Art Aspect Ratios:** Automatically adjusts between `1:1` square album covers, `2:3` portrait movie/TV posters, and `16:9` widescreen stills—falling back to the active speaker's dynamic `<ha-state-icon>` when idle or without artwork.
  * **Rich Media Metadata:** Displays track/artist/album for music, `Library • Rating` for movies, `Series • SxxExx • Library • Rating` for TV episodes, `Show • Live TV` for live broadcasts, and station metadata for internet radio.
* **Dynamic Accent Colour Engine:**
  * **Auto (`Album → Player → Theme`):** Extracts a vibrant, contrast-tuned accent colour directly from the active cover art, falling back to the player entity's reported accent colour (such as Feishin) or your active Home Assistant theme.
  * Also supports locked **Album Cover**, **Player Accent**, and **Home Assistant Theme** modes.
* **Embedded Tile Features & Universal Seek Bar:**
  * Includes a built-in **Universal Seek Bar** (`custom:media-queue-seek-feature`) with live scrub timestamp tooltip, clickable remaining-time toggle, and automatic `M:SS` / `H:MM:SS` formatting for long-form media.
  * Full native Home Assistant Tile feature editor support with sub-feature customization and visual/YAML (`{}`) toggling.
  * Automatically collapses incompatible or empty features with zero blank spacing and falls back to default playback controls (such as Power) when customized playback controls do not apply to an idle device.
  * Built-in **Feishin** features (`Rating & Favourite`, `Playlist Selector`, and `Search & Queue`) appear automatically on Feishin entities.
* **Multi-Speaker Switcher & Linked Player Groups:**
  * Cycle seamlessly between multiple configured speakers (`<` `>`) with persistent per-card memory across browser and Companion App refreshes.
  * **Linked Player Groups (`linked_groups`):** Group related entities (such as multi-server Plex client entities or Music Assistant + Sonos pairs) so whichever entity is actively playing takes over automatically, complete with a quick-flip button to open the linked sibling entity's `more-info` dialog.
* **Interactive Queue Management:**
  * Supports **Feishin** (`feishin_ha`), **Music Assistant** (including optional off-LAN HTTPS cover art and `mass_queue` actions), and **Sonos** fallback queues.
  * 50-track sliding window centered around the current track with lazy-loaded thumbnails, smooth auto-scroll to the active track, tap-to-play, drag-and-drop reordering, track removal, and two-step queue clearing.

---

## 📸 Screenshots

| Preview 1 | Preview 2 | Preview 3 |
| :---: | :---: | :---: |
| ![Preview 1](assets/preview1.png) | ![Preview 2](assets/preview2.png) | ![Preview 3](assets/preview3.png) |

---

## 📦 Installation

### Option 1: HACS (Recommended)

1. Open **HACS → Frontend** in Home Assistant.
2. Click the three-dot menu (`⋮`) in the top right → **Custom repositories**.
3. Add `https://github.com` with category **Dashboard** (or **Lovelace**).
4. Search for **Media Queue Card**, click **Download**, and reload your browser or Companion App.

### Option 2: Manual Installation

1. Download `media-queue-card.js` from the [latest release](https://github.com).
2. Copy `media-queue-card.js` into your Home Assistant `/config/www/` directory.
3. Go to **Settings → Dashboards → Resources** (`⋮` → **Resources**) and add:
   * **URL:** `/local/media-queue-card.js`
   * **Resource type:** `JavaScript Module`
4. Refresh your browser cache.

---

## ⚙️ Configuration

**Media Queue Card** includes a full visual configuration editor—click **Add Card → Media Queue Card** in any dashboard to configure everything through the UI, or use YAML below.

### Configuration Options

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `entity` | `string` | *Required** | Primary `media_player` entity ID (used when a single speaker is configured). |
| `entities` | `list` | `[]` | List of `media_player` entity IDs to cycle through with the `<` `>` switcher. |
| `name` | `string` | `Up Next` | Custom heading displayed above the queue list. |
| `color` | `string` | `auto` | Accent colour mode: `auto`, `album`, `player`, `primary`, or any CSS/theme colour. |
| `layout` | `string` | `horizontal` | Hero layout style: `horizontal` or `vertical`. |
| `tap_action` | `object` | `{ action: "more-info" }` | Tap behaviour on the Now Playing area (`more-info`, `toggle`, or `none`). |
| `features` | `list` | `[]` | List of built-in Home Assistant Tile features or custom features to embed. |
| `linked_groups` | `list` | `[]` | List of `media_player` entity groups that act as a single logical player (e.g., multi-server Plex clients or MA ↔ Sonos pairs). |
| `ma_url` | `string` | — | Optional external HTTPS URL for your Music Assistant instance to load queue cover art off-LAN. |
| `ma_token` | `string` | — | Optional Music Assistant long-lived access token to authenticate off-LAN `/imageproxy/` artwork. |

*\*Either `entity` or `entities` must be provided.*

---

## 🧩 Supported Integrations & Features

| Integration | Queue Viewing | Tap-to-Play | Remove / Clear | Drag Reorder | Extra Features |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Feishin (`feishin_ha`)** | ✅ | ✅ | ✅ | ✅ | Rating & Favourite, Playlist Selector, Search & Queue |
| **Music Assistant** | ✅ | ✅* | ✅* | ✅* | Off-LAN HTTPS artwork proxy (`ma_url` + `ma_token`), automatic Sonos fallback |
| **Sonos** | ✅ | ✅ | ✅ | — | Automatic bidirectional fallback with Music Assistant |
| **Plex / Generic `media_player`** | — | — | — | — | Adaptive movie/TV/Live TV artwork & metadata, Universal Seek Bar, Linked Groups |

*\*Requires Music Assistant Queue Actions (`mass_queue`) enabled in Home Assistant for track-level play, remove, and reorder actions.*

---

## 📄 License

This project is licensed under the GNU General Public License v3.0 — see the [LICENSE](LICENSE) file for details.
