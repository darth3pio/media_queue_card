# Media Queue Card

A Tile-styled Home Assistant Lovelace card featuring a track-focused Now Playing header, adaptive accent coloring, embedded Tile card features, and an interactive drag-and-drop queue.

## Previews

| Music Assistant | Feishin (`feishin_ha`) | Generic `media_player` |
| :---: | :---: | :---: |
| ![Music Assistant Preview](https://github.com/darth3pio/media_queue_card/blob/main/assets/preview1.png) | ![Feishin Preview](https://github.com/darth3pio/media_queue_card/blob/main/assets/preview2.png) | ![Generic Media Player Preview](https://github.com/darth3pio/media_queue_card/blob/main/assets/preview3.png) |
| Windowed live queue with direct album art, locked active/played tracks, and `mass_queue` drag-and-drop editing. | Full tracklist sync with companion entities, custom rating/playlist/search features, and live queue reordering. | Clean Now Playing hero with embedded Tile controls when the player does not expose a queue. |

## Features
- **Track-Focused Now Playing Hero**: Displays album artwork, live playback status, track title, artist, album, and a subtle radial accent glow—with configurable tap actions (`more-info`, `toggle`, or `none`).
- **Adaptive Accent Coloring**: Automatically extracts a vibrant accent color from the currently playing album cover, falls back to player/integration accent attributes (such as Feishin), or uses your active Home Assistant theme color.
- **Embedded Tile Features**: Host built-in Home Assistant Tile features (`media-player-playback`, `media-player-volume-slider`, `media-player-volume-buttons`) alongside custom features (`custom:media-queue-seek-feature` and `feishin_ha` features) inside a single card.
- **Multi-Backend Queue Support**:
  - **Feishin (`feishin_ha`)**: Auto-discovers companion queue sensor, select, and button entities for full tracklist viewing, tap-to-jump, drag-and-drop reordering, removal, and queue clearing.
  - **Music Assistant**: Uses native `music_assistant.get_queue` to display a fast windowed queue centered on the active track with direct album artwork. Automatically unlocks tap-to-jump, removal, and drag-and-drop reordering on upcoming tracks when [Music Assistant Queue Actions (`mass_queue`)](https://github.com/droans/mass_queue) is installed.
  - **Generic `media_player`**: Renders the Now Playing hero and configured Tile features cleanly for any standard `media_player` entity.
- **Visual UI Editor**: Configure your media player entity, queue header title, accent color source, tap action, and drag-and-drop embedded Tile features without editing YAML.

## Installation

### HACS (Recommended)
1. Open **HACS → Frontend** in Home Assistant.
2. Click the **⋮** menu in the top-right corner and select **Custom repositories**.
3. Add `https://github.com/darth3pio/media_queue_card` with category **Dashboard**.
4. Search for **Media Queue Card**, click **Download**, and reload your browser.

### Manual Installation
1. Download `media-queue-card.js` and place it in `/config/www/media-queue-card.js`.
2. Go to **Settings → Dashboards → ⋮ → Resources** and add `/local/media-queue-card.js` as a **JavaScript Module**.
3. Hard-refresh your browser (`Ctrl+Shift+R`).