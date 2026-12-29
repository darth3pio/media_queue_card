# Media Queue Card

A Tile-styled Home Assistant Lovelace card featuring a track-focused Now Playing header, embedded Tile card features, and an interactive drag-and-drop queue.

## Supported Backends
- **Feishin (`feishin_ha`)**: Auto-discovers companion queue sensor, select, and button entities for zero-config playback, reordering, removal, and clearing.
- **Music Assistant**: Fetches the live queue via `music_assistant.get_queue` and supports track jumping, drag-and-drop reordering, removal, and clearing.
- **Generic `media_player`**: Renders the Now Playing hero (`entity_picture`, title, artist, album) and any configured Tile card features.