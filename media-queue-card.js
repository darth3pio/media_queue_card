// Media Queue Card (custom:media-queue-card)
// Supports Feishin (feishin_ha), Music Assistant, and generic media_player entities.

// Central tuning constants ("One Ring to rule them all")
const CARD_TUNING = {
  queueWindowSize: 50,     // Max tracks rendered in the queue list at once
  queueLookbehind: 5,      // Played tracks kept visible above the current track
  queueSettleDelayMs: 300, // Delay before re-fetching queue after play/clear
  errorToastMs: 5000,      // Auto-dismiss duration for error banners
  clearConfirmMs: 3000,    // Timeout before "Confirm?" resets back to "Clear"
};

const getQueueWindow = (currentIdx) => {
  const safeIdx = Math.max(0, Number(currentIdx) || 0);
  const offset = Math.max(0, safeIdx - CARD_TUNING.queueLookbehind);
  return { offset, limit: CARD_TUNING.queueWindowSize };
};

const isFeishinPlayer = (stateObj) =>
  Boolean(
    stateObj &&
      stateObj.entity_id?.startsWith("media_player.") &&
      (stateObj.attributes?.app_name === "Feishin" ||
        "track_loaded" in (stateObj.attributes || {}))
  );

const isMusicAssistantPlayer = (stateObj) =>
  Boolean(
    stateObj &&
      stateObj.entity_id?.startsWith("media_player.") &&
      (stateObj.attributes?.app_id === "music_assistant" ||
        "mass_player_type" in (stateObj.attributes || {}) ||
        "active_queue" in (stateObj.attributes || {}))
  );

const findSiblingEntity = (hass, mediaPlayerEntityId, domain, suffix) => {
  const entitySuffixMap = {
    "_queue_select": "_queue_track",
    "_queue_move_source": "_move_track_source",
    "_queue_move_target": "_move_track_target",
    "_remove_selected": "_remove_selected_track",
    "_search": "_search_library",
    "_search_text": "_search_library",
  };
  const resolvedSuffix = entitySuffixMap[suffix] || suffix;

  const entities = hass.entities || {};
  const playerEntry = entities[mediaPlayerEntityId];
  if (playerEntry?.device_id) {
    const deviceEntities = Object.values(entities).filter(
      (e) =>
        e.device_id === playerEntry.device_id &&
        e.entity_id.startsWith(`${domain}.`)
    );
    const exact = deviceEntities.find((e) =>
      e.entity_id.endsWith(resolvedSuffix)
    );
    if (exact) return exact.entity_id;
  }

  const base = mediaPlayerEntityId.replace(/^media_player\./, "");
  return Object.keys(hass.states).find(
    (id) => id.startsWith(`${domain}.${base}`) && id.endsWith(resolvedSuffix)
  );
};

const getPlayerEntityAccent = (hass, stateObj) => {
  const isDark = Boolean(hass?.themes?.darkMode);
  return (
    (isDark
      ? stateObj?.attributes?.accent_color_dark
      : stateObj?.attributes?.accent_color_light) || null
  );
};

const resolveUiColor = (uiColor) => {
  if (!uiColor) return null;
  if (Array.isArray(uiColor) && uiColor.length === 3) {
    return `rgb(${uiColor[0]}, ${uiColor[1]}, ${uiColor[2]})`;
  }
  if (typeof uiColor === "string") {
    if (uiColor === "primary") return "var(--primary-color)";
    return uiColor.startsWith("#") || uiColor.startsWith("rgb")
      ? uiColor
      : `var(--${uiColor}-color, var(--primary-color))`;
  }
  return null;
};

const getFallbackAccent = (hass, stateObj, colorConfig = "auto") => {
  const mode = colorConfig || "auto";
  const playerAccent = getPlayerEntityAccent(hass, stateObj);

  if (mode === "player") {
    return playerAccent || "var(--primary-color)";
  }
  if (mode === "auto" || mode === "album") {
    return (mode === "auto" ? playerAccent : null) || "var(--primary-color)";
  }
  // Specific ui_color chosen (e.g. "primary", "accent", "red", etc.)
  return resolveUiColor(mode) || "var(--primary-color)";
};

const albumAccentCache = new Map();

const extractAlbumAccent = (artUrl, isDark = true) => {
  if (!artUrl) return Promise.resolve(null);
  const cacheKey = `${isDark ? "d" : "l"}:${artUrl}`;
  if (albumAccentCache.has(cacheKey)) {
    return Promise.resolve(albumAccentCache.get(cacheKey));
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        let bestColor = null;
        let bestScore = -1;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 180) continue;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const delta = max - min;
          const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

          // Skip near-black, near-white, and muddy grey pixels
          if (lum < 0.14 || lum > 0.88 || delta < 28) continue;

          const sat = max === 0 ? 0 : delta / max;
          // Prefer rich saturation and balanced brightness for UI controls
          const lumTarget = isDark ? 0.58 : 0.42;
          const score = sat * 2.2 - Math.abs(lum - lumTarget);

          if (score > bestScore) {
            bestScore = score;
            bestColor = [r, g, b];
          }
        }

        if (!bestColor) {
          albumAccentCache.set(cacheKey, null);
          resolve(null);
          return;
        }

        // Gently boost luminance in dark mode or deepen in light mode for crisp contrast
        let [r, g, b] = bestColor;
        const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        if (isDark && lum < 0.42) {
          const boost = 0.42 / Math.max(0.1, lum);
          r = Math.min(255, Math.round(r * boost));
          g = Math.min(255, Math.round(g * boost));
          b = Math.min(255, Math.round(b * boost));
        } else if (!isDark && lum > 0.62) {
          const scale = 0.52 / lum;
          r = Math.round(r * scale);
          g = Math.round(g * scale);
          b = Math.round(b * scale);
        }

        const hex = `rgb(${r}, ${g}, ${b})`;
        albumAccentCache.set(cacheKey, hex);
        resolve(hex);
      } catch {
        albumAccentCache.set(cacheKey, null);
        resolve(null);
      }
    };
    img.onerror = () => {
      albumAccentCache.set(cacheKey, null);
      resolve(null);
    };
    img.src = artUrl;
  });
};

let tileHelpersPromise = null;
const ensureTileFeaturesLoaded = (hass, entityId) => {
  if (!tileHelpersPromise && window.loadCardHelpers) {
    tileHelpersPromise = window.loadCardHelpers().then(async (helpers) => {
      if (helpers?.createCardElement) {
        const tileEl = await helpers.createCardElement({
          type: "tile",
          entity: entityId || "media_player.placeholder",
          features: [
            { type: "media-player-playback" },
            { type: "media-player-volume-slider" },
          ],
        });
        if (tileEl?.constructor?.getConfigElement) {
          await tileEl.constructor.getConfigElement();
        }
        return tileEl;
      }
    });
  }
  return tileHelpersPromise;
};

const BASE_FEATURE_STYLES = `
  :host { display: block; width: 100%; }
  .pill {
    display: flex;
    align-items: center;
    width: 100%;
    height: var(--feature-height, 42px);
    border-radius: var(--feature-border-radius, 12px);
    background: color-mix(in srgb, var(--primary-text-color) 8%, transparent);
    box-sizing: border-box;
  }
  .seek-pill {
    padding: 0 12px;
    gap: 10px;
    position: relative;
    user-select: none;
    touch-action: none;
  }
  .disabled { opacity: 0.45; pointer-events: none; }
`;

class BaseMediaFeature extends HTMLElement {
  setConfig(config) { this._config = config; }
  set hass(hass) { this._hass = hass; this._render(); }
  set context(context) { this._context = context; this._render(); }
  set stateObj(stateObj) { this._stateObj = stateObj; this._render(); }
  _getStateObj() {
    const id = this._context?.entity_id || this._stateObj?.entity_id;
    return id ? this._hass?.states[id] : this._stateObj;
  }
}

class MediaQueueSeekFeature extends BaseMediaFeature {
  static getStubConfig() {
    return { type: "custom:media-queue-seek-feature" };
  }

  connectedCallback() {
    this._timer = setInterval(() => this._tick(), 500);
  }

  disconnectedCallback() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  _formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const s = Math.floor(sec);
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const pad = (n) => (n < 10 ? `0${n}` : `${n}`);
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
  }

  _formatEndTime(pos, duration) {
    if (!Number.isFinite(duration) || duration <= 0) return "0:00";
    if (this._showRemaining) {
      const rem = Math.max(0, Math.ceil(duration - pos));
      return `-${this._formatTime(rem)}`;
    }
    return this._formatTime(duration);
  }

  _computePosition(stateObj) {
    const duration = Number(stateObj.attributes?.media_duration || 0);
    const basePos = Number(stateObj.attributes?.media_position || 0);
    const updatedAt = stateObj.attributes?.media_position_updated_at;

    if (stateObj.state === "playing" && updatedAt) {
      const elapsed = (Date.now() - Date.parse(updatedAt)) / 1000;
      const live = basePos + Math.max(0, elapsed);
      return duration > 0 ? Math.min(duration, live) : live;
    }
    return basePos;
  }

  _render() {
    if (!this._hass) return;
    const stateObj = this._getStateObj();
    if (!stateObj) return;

    const duration = Number(stateObj.attributes?.media_duration || 0);
    const hasDuration = duration > 0;
    const accent = getFallbackAccent(this._hass, stateObj, "player");

    if (!this.shadowRoot) {
      this._showRemaining = false;
      this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `
        <style>
          :host { display: block; width: 100%; }
          .seek-pill {
            display: flex;
            align-items: center;
            width: 100%;
            height: var(--feature-height, 42px);
            border-radius: var(--feature-border-radius, 12px);
            background: color-mix(in srgb, var(--primary-text-color) 8%, transparent);
            box-sizing: border-box;
            padding: 0 12px;
            gap: 10px;
            position: relative;
            user-select: none;
            touch-action: none;
          }
          .disabled { opacity: 0.45; pointer-events: none; }
          .time {
            font-size: 11px;
            font-weight: 500;
            font-variant-numeric: tabular-nums;
            color: var(--secondary-text-color);
            flex-shrink: 0;
            min-width: 36px;
          }
          .time.end {
            text-align: right;
            cursor: pointer;
            border-radius: 6px;
            padding: 4px 2px;
          }
          .slider-wrap {
            position: relative;
            flex: 1 1 0;
            min-width: 0;
            height: 100%;
            display: flex;
            align-items: center;
          }
          .scrub-tooltip {
            position: absolute;
            bottom: calc(100% + 4px);
            left: 0;
            transform: translateX(-50%) scale(0.9);
            background: var(--ha-card-background, var(--card-background-color, #1c1c1c));
            color: var(--primary-text-color);
            border: 1px solid var(--divider-color, rgba(255, 255, 255, 0.12));
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.28);
            border-radius: 8px;
            padding: 3px 8px;
            font-size: 11px;
            font-weight: 600;
            font-variant-numeric: tabular-nums;
            white-space: nowrap;
            pointer-events: none;
            opacity: 0;
            transition: opacity 0.12s ease, transform 0.12s ease;
            z-index: 10;
          }
          .scrub-tooltip.visible {
            opacity: 1;
            transform: translateX(-50%) scale(1);
          }
          input[type="range"] {
            -webkit-appearance: none;
            appearance: none;
            width: 100%;
            height: 6px;
            border-radius: 3px;
            background: rgba(var(--rgb-primary-text-color, 150, 150, 150), 0.18);
            outline: none;
            cursor: pointer;
            margin: 0;
          }
          input[type="range"]::-webkit-slider-thumb {
            -webkit-appearance: none;
            appearance: none;
            width: 14px;
            height: 14px;
            border-radius: 50%;
            background: #ffffff;
            box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
            cursor: pointer;
          }
          input[type="range"]::-moz-range-thumb {
            width: 14px;
            height: 14px;
            border: none;
            border-radius: 50%;
            background: #ffffff;
            box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
            cursor: pointer;
          }
        </style>
        <div class="seek-pill">
          <span class="time start">0:00</span>
          <div class="slider-wrap">
            <div class="scrub-tooltip">0:00 / 0:00</div>
            <input type="range" min="0" max="100" step="1" value="0" aria-label="Seek position" />
          </div>
          <span class="time end" role="button" tabindex="0" title="Toggle remaining time">0:00</span>
        </div>
      `;

      const slider = this.shadowRoot.querySelector("input[type='range']");
      const tooltip = this.shadowRoot.querySelector(".scrub-tooltip");
      const startLabel = this.shadowRoot.querySelector(".time.start");
      const endLabel = this.shadowRoot.querySelector(".time.end");

      endLabel.addEventListener("click", (e) => {
        e.stopPropagation();
        this._showRemaining = !this._showRemaining;
        endLabel.textContent = this._formatEndTime(Number(slider.value), Number(slider.max));
      });

      const showTooltip = (val, max) => {
        const pct = max > 0 ? Math.min(1, Math.max(0, val / max)) : 0;
        const thumbRadius = 7;
        const trackWidth = slider.clientWidth || 100;
        tooltip.style.left = `${thumbRadius + pct * (trackWidth - thumbRadius * 2)}px`;
        tooltip.textContent = `${this._formatTime(val)} / ${this._formatTime(max)}`;
        tooltip.classList.add("visible");
      };

      slider.addEventListener("click", (e) => e.stopPropagation());
      slider.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        this._dragging = true;
        showTooltip(Number(slider.value), Number(slider.max));
      });
      slider.addEventListener("input", (e) => {
        e.stopPropagation();
        const val = Number(slider.value);
        const max = Number(slider.max);
        startLabel.textContent = this._formatTime(val);
        endLabel.textContent = this._formatEndTime(val, max);
        this._updateFill(slider, val, max);
        showTooltip(val, max);
      });
      slider.addEventListener("change", (e) => {
        e.stopPropagation();
        const targetSec = Number(slider.value);
        this._dragging = false;
        tooltip.classList.remove("visible");
        const targetEntity = this._getStateObj()?.entity_id;
        if (targetEntity) {
          this._hass.callService("media_player", "media_seek", {
            entity_id: targetEntity,
            seek_position: targetSec,
          });
        }
      });
      window.addEventListener("pointerup", () => {
        if (this._dragging) {
          this._dragging = false;
          tooltip.classList.remove("visible");
        }
      });
    }

    const pill = this.shadowRoot.querySelector(".seek-pill");
    const slider = this.shadowRoot.querySelector("input[type='range']");
    const endLabel = this.shadowRoot.querySelector(".time.end");

    pill.style.setProperty("--mq-fallback-accent", accent);
    pill.classList.toggle("disabled", !hasDuration);

    if (hasDuration) {
      slider.max = Math.floor(duration);
      const pos = this._dragging ? Number(slider.value) : this._computePosition(stateObj);
      endLabel.textContent = this._formatEndTime(pos, duration);
      this._tick();
    } else {
      slider.max = 100;
      slider.value = 0;
      this.shadowRoot.querySelector(".time.start").textContent = "0:00";
      endLabel.textContent = this._showRemaining ? "-0:00" : "0:00";
      this._updateFill(slider, 0, 100);
    }
  }

  _tick() {
    if (!this.shadowRoot || !this._hass || this._dragging) return;
    const stateObj = this._getStateObj();
    if (!stateObj) return;
    const duration = Number(stateObj.attributes?.media_duration || 0);
    if (duration <= 0) return;

    const pos = this._computePosition(stateObj);
    const slider = this.shadowRoot.querySelector("input[type='range']");
    slider.value = Math.floor(pos);
    this.shadowRoot.querySelector(".time.start").textContent = this._formatTime(pos);
    this.shadowRoot.querySelector(".time.end").textContent = this._formatEndTime(pos, duration);
    this._updateFill(slider, pos, duration);
  }

  _updateFill(slider, val, max) {
    const pct = max > 0 ? Math.min(100, Math.max(0, (val / max) * 100)) : 0;
    slider.style.background = `linear-gradient(to right, var(--mq-accent, var(--feature-color, var(--mq-fallback-accent, var(--primary-color)))) ${pct}%, rgba(150, 150, 150, 0.22) ${pct}%)`;
  }
}

class FeishinRatingFavoriteFeature extends BaseMediaFeature {
  static getStubConfig() { return { type: "custom:feishin-rating-favorite-feature" }; }

  _render() {
    if (!this._hass) return;
    const stateObj = this._getStateObj();
    if (!stateObj) return;

    this._currentRating = Number(stateObj.attributes?.rating || 0);
    const isFav = Boolean(stateObj.attributes?.is_favorite);
    const trackLoaded = Boolean(stateObj.attributes?.track_loaded);
    const fallbackAccent = getFallbackAccent(this._hass, stateObj, "player");

    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `
        <style>
          ${BASE_FEATURE_STYLES}
          .row { display: flex; gap: var(--feature-button-spacing, 10px); width: 100%; height: var(--feature-height, 42px); }
          .stars-pill { flex: 1 1 0; min-width: 0; justify-content: space-between; padding: 0 4px; }
          .star-btn {
            flex: 1 1 0; min-width: 0; height: 100%; background: none; border: none; padding: 0;
            cursor: pointer; display: flex; align-items: center; justify-content: center;
            color: var(--disabled-text-color, #9e9e9e); transition: transform 0.12s ease, color 0.12s ease;
          }
          .star-btn:hover { transform: scale(1.18); }
          .star-btn.filled { color: var(--amber-color, #ffc107); }
          .star-btn.preview { color: var(--amber-color, #ffc107); opacity: 0.7; }
          .star-btn ha-icon { --mdc-icon-size: min(20px, 5vw); }
          .fav-btn {
            width: var(--feature-height, 42px); flex-shrink: 0; border: none; cursor: pointer;
            justify-content: center; color: var(--primary-text-color);
            transition: background 0.15s ease, color 0.15s ease, transform 0.12s ease;
          }
          .fav-btn:hover { transform: scale(1.06); }
          .fav-btn.active {
            color: var(--mq-accent, var(--feature-color, var(--feishin-fallback-accent, var(--primary-color))));
            background: color-mix(in srgb, var(--mq-accent, var(--feature-color, var(--feishin-fallback-accent, var(--primary-color)))) 18%, transparent);
          }
          .fav-btn ha-icon { --mdc-icon-size: 20px; }
        </style>
        <div class="row">
          <div class="pill stars-pill" role="radiogroup" aria-label="Track rating">
            ${[1, 2, 3, 4, 5].map((s) => `<button type="button" class="star-btn" data-star="${s}"><ha-icon icon="mdi:star-outline"></ha-icon></button>`).join("")}
          </div>
          <button type="button" class="pill fav-btn" title="Favourite"><ha-icon icon="mdi:heart-outline"></ha-icon></button>
        </div>
      `;

      const bar = this.shadowRoot.querySelector(".stars-pill");
      this.shadowRoot.querySelectorAll(".star-btn").forEach((btn) => {
        const starVal = Number(btn.dataset.star);
        btn.addEventListener("mouseenter", () => {
          this._hoverRating = starVal;
          this._paintStars(starVal, true);
        });
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const newRating = starVal === this._currentRating ? 0 : starVal;
          this._currentRating = newRating;
          this._paintStars(newRating, false);
          const numEntity = findSiblingEntity(this._hass, this._getStateObj()?.entity_id, "number", "_rating");
          if (numEntity) this._hass.callService("number", "set_value", { entity_id: numEntity, value: newRating });
        });
      });
      bar.addEventListener("mouseleave", () => {
        this._hoverRating = null;
        this._paintStars(this._currentRating, false);
      });
      this.shadowRoot.querySelector(".fav-btn").addEventListener("click", (e) => {
        e.stopPropagation();
        const swEntity = findSiblingEntity(this._hass, this._getStateObj()?.entity_id, "switch", "_favorite");
        if (swEntity) this._hass.callService("switch", "toggle", { entity_id: swEntity });
      });
    }

    const favBtn = this.shadowRoot.querySelector(".fav-btn");
    this.shadowRoot.querySelector(".row").classList.toggle("disabled", !trackLoaded);
    favBtn.style.setProperty("--feishin-fallback-accent", fallbackAccent);
    favBtn.classList.toggle("active", isFav);
    favBtn.querySelector("ha-icon").setAttribute("icon", isFav ? "mdi:heart" : "mdi:heart-outline");
    this._paintStars(this._currentRating, false);

    if (this._hoverRating != null) {
      this._paintStars(this._hoverRating, true);
    } else {
      this._paintStars(this._currentRating, false);
    }
  }

  _paintStars(targetRating, isPreview) {
    this.shadowRoot?.querySelectorAll(".star-btn").forEach((btn) => {
      const isLit = Number(btn.dataset.star) <= targetRating;
      btn.classList.toggle("filled", isLit && !isPreview);
      btn.classList.toggle("preview", isLit && isPreview);
      btn.querySelector("ha-icon").setAttribute("icon", isLit ? "mdi:star" : "mdi:star-outline");
    });
  }
}

class FeishinPlaylistFeature extends BaseMediaFeature {
  static getStubConfig() { return { type: "custom:feishin-playlist-feature" }; }

  _getPlaylistSelectId() {
    const playerId = this._getStateObj()?.entity_id;
    if (!playerId || !this._hass) return null;
    return (
      findSiblingEntity(this._hass, playerId, "select", "_playlist") ||
      findSiblingEntity(this._hass, playerId, "select", "_play_playlist") ||
      null
    );
  }

  _render() {
    if (!this._hass) return;
    const stateObj = this._getStateObj();
    if (!stateObj) return;

    const attrPlaylists = Array.isArray(stateObj.attributes?.playlists)
      ? stateObj.attributes.playlists
      : [];
    const selectEntityId = !attrPlaylists.length ? this._getPlaylistSelectId() : null;
    const selectOptions = selectEntityId
      ? (this._hass.states[selectEntityId]?.attributes?.options || []).filter(Boolean)
      : [];

    const items = attrPlaylists.length
      ? attrPlaylists.map((p) => ({ value: p.id, label: p.name }))
      : selectOptions.map((opt) => ({ value: opt, label: opt }));

    const serialized = JSON.stringify({ items, useSelect: Boolean(selectEntityId) });

    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `
        <style>
          ${BASE_FEATURE_STYLES}
          .select-wrap { position: relative; width: 100%; display: flex; align-items: center; }
          select {
            appearance: none; -webkit-appearance: none; border: none; padding: 0 36px 0 14px;
            color: var(--primary-text-color); font-family: inherit; font-size: 13px; font-weight: 500;
            cursor: pointer; outline: none;
          }
          select option {
            background: var(--card-background-color, #1c1c1c);
            color: var(--primary-text-color);
          }
          .chevron {
            position: absolute; right: 10px; pointer-events: none;
            color: var(--secondary-text-color); --mdc-icon-size: 20px;
          }
        </style>
        <div class="select-wrap">
          <select class="pill" aria-label="Play Feishin Playlist"></select>
          <ha-icon class="chevron" icon="mdi:chevron-down"></ha-icon>
        </div>
      `;
      const selectEl = this.shadowRoot.querySelector("select");
      selectEl.addEventListener("click", (e) => e.stopPropagation());
      selectEl.addEventListener("change", (e) => {
        e.stopPropagation();
        const chosen = e.target.value;
        if (!chosen) return;
        const targetSelect = this._getPlaylistSelectId();
        if (!Array.isArray(this._getStateObj()?.attributes?.playlists) && targetSelect) {
          this._hass.callService("select", "select_option", {
            entity_id: targetSelect,
            option: chosen,
          });
        } else {
          this._hass.callService("feishin", "play_media", {
            entity_id: this._getStateObj()?.entity_id,
            media_type: "playlist",
            media_id: chosen,
            play_type: "now",
          });
        }
        selectEl.value = "";
      });
    }

    if (this._lastPlaylists !== serialized) {
      this._lastPlaylists = serialized;
      this.shadowRoot.querySelector("select").innerHTML =
        `<option value="">Play playlist...</option>` +
        items.map((p) => `<option value="${p.value}">${p.label}</option>`).join("");
    }
  }
}

class FeishinSearchFeature extends BaseMediaFeature {
  static getStubConfig() { return { type: "custom:feishin-search-feature" }; }

  _render() {
    if (!this._hass) return;
    const stateObj = this._getStateObj();
    if (!stateObj) return;

    const results = stateObj.attributes?.search_results || [];
    const serialized = JSON.stringify(results);

    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `
        <style>
          ${BASE_FEATURE_STYLES}
          .wrap { display: flex; flex-direction: column; gap: var(--feature-gap, 12px); width: 100%; }
          .row { display: flex; gap: var(--feature-button-spacing, 10px); height: var(--feature-height, 42px); }
          input, select {
            flex: 1 1 0; min-width: 0; border: none; padding: 0 12px;
            color: var(--primary-text-color); font-family: inherit; font-size: 13px; outline: none;
          }
          select {
            appearance: none; -webkit-appearance: none; padding-right: 30px;
            background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://w3.org' viewBox='0 0 24 24' fill='%239e9e9e'><path d='M7.41 8.58L12 13.17l4.59-4.59L18 10l-6 6-6-6 1.41-1.42Z'/></svg>");
            background-repeat: no-repeat; background-position: right 8px center; background-size: 18px;
          }
          select option {
            background: var(--card-background-color, #1c1c1c);
            color: var(--primary-text-color);
          }
          .icon-btn {
            width: var(--feature-height, 42px); height: var(--feature-height, 42px); border: none;
            border-radius: var(--feature-border-radius, 12px); background: var(--secondary-background-color);
            color: var(--primary-text-color); cursor: pointer; display: flex; align-items: center;
            justify-content: center; flex-shrink: 0;
          }
          .icon-btn:hover { background: var(--divider-color); }
          .hidden { display: none; }
        </style>
        <div class="wrap">
          <div class="row">
            <input class="pill" type="text" placeholder="Search Feishin..." />
            <button type="button" class="icon-btn search-btn" title="Search"><ha-icon icon="mdi:magnify"></ha-icon></button>
          </div>
          <div class="row results-row hidden">
            <select class="pill results-select"></select>
            <button type="button" class="icon-btn play-btn" title="Play Now"><ha-icon icon="mdi:play"></ha-icon></button>
            <button type="button" class="icon-btn queue-btn" title="Add to Queue"><ha-icon icon="mdi:playlist-plus"></ha-icon></button>
          </div>
        </div>
      `;

      const input = this.shadowRoot.querySelector("input");
      const resultsSelect = this.shadowRoot.querySelector(".results-select");
      const runSearch = () => {
        const term = input.value.trim();
        const textEntity = term && findSiblingEntity(this._hass, this._getStateObj()?.entity_id, "text", "_search");
        if (textEntity) this._hass.callService("text", "set_value", { entity_id: textEntity, value: term });
      };
      const triggerSelected = (playType) => {
        const val = resultsSelect.value;
        const idx = val.indexOf(":");
        if (!val || idx === -1) return;
        this._hass.callService("feishin", "play_media", {
          entity_id: this._getStateObj()?.entity_id,
          media_type: val.slice(0, idx),
          media_id: val.slice(idx + 1),
          play_type: playType,
        });
      };

      input.addEventListener("click", (e) => e.stopPropagation());
      input.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") runSearch(); });
      resultsSelect.addEventListener("click", (e) => e.stopPropagation());
      this.shadowRoot.querySelector(".search-btn").addEventListener("click", (e) => { e.stopPropagation(); runSearch(); });
      this.shadowRoot.querySelector(".play-btn").addEventListener("click", (e) => { e.stopPropagation(); triggerSelected("now"); });
      this.shadowRoot.querySelector(".queue-btn").addEventListener("click", (e) => { e.stopPropagation(); triggerSelected("last"); });
    }

    if (this._lastResults !== serialized) {
      this._lastResults = serialized;
      this.shadowRoot.querySelector(".results-row").classList.toggle("hidden", results.length === 0);
      this.shadowRoot.querySelector(".results-select").innerHTML = results
        .map((r) => `<option value="${r.key}">${r.label}</option>`)
        .join("");
    }
  }
}

const getMediaIconForType = (type) => {
  const t = String(type || "").toLowerCase();
  if (t.includes("album")) return "mdi:album";
  if (t.includes("artist")) return "mdi:account-music";
  if (t.includes("playlist")) return "mdi:playlist-music";
  if (t.includes("radio") || t.includes("station")) return "mdi:radio";
  if (t.includes("podcast") || t.includes("audiobook")) return "mdi:podcast";
  if (t.includes("movie") || t.includes("tv") || t.includes("episode")) return "mdi:movie-open";
  return "mdi:music-note";
};

const formatMediaTypeBadge = (type) => {
  const t = String(type || "").toLowerCase();
  if (!t) return "";
  if (t.includes("album")) return "Album";
  if (t.includes("artist")) return "Artist";
  if (t.includes("playlist")) return "Playlist";
  if (t.includes("radio")) return "Radio";
  if (t.includes("podcast")) return "Podcast";
  if (t.includes("track") || t.includes("music")) return "Track";
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const rankFuzzyResults = (items, query) => {
  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]/gi, ""))
    .filter((t) => t.length >= 2);
  if (!tokens.length) return items;

  const scored = items.map((item) => {
    const title = (item.title || "").toLowerCase();
    const sub = (item.subtitle || "").toLowerCase();
    const hay = `${title} ${sub} ${(item.album || "").toLowerCase()}`;
    let matchedTokens = 0;
    let score = 0;

    for (const tok of tokens) {
      if (hay.includes(tok)) {
        matchedTokens += 1;
        score += title.includes(tok) ? 4 : 2;
        if (title === tok || sub === tok) score += 3;
      }
    }
    if (title.includes(query.toLowerCase())) score += 6;
    return { item, matchedTokens, score };
  });

  const fullMatches = scored.filter((s) => s.matchedTokens === tokens.length);
  const pool = fullMatches.length > 0 ? fullMatches : scored.filter((s) => s.matchedTokens > 0);
  const finalPool = pool.length > 0 ? pool : scored;

  return finalPool
    .sort((a, b) => b.matchedTokens - a.matchedTokens || b.score - a.score)
    .map((s) => s.item);
};

const searchMediaForPlayer = async (hass, stateObj, query, { libraryOnly = true, cardConfig = {} } = {}) => {
  const playerId = stateObj.entity_id;
  const tokens = query
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 3);

  if (isMusicAssistantPlayer(stateObj)) {
    let entryId = hass?.entities?.[playerId]?.config_entry_id || null;
    if (!entryId) {
      try {
        const entries = await hass.callWS({ type: "config_entries/get", domain: "music_assistant" });
        entryId = entries?.[0]?.entry_id || null;
      } catch {
        entryId = null;
      }
    }
    if (!entryId) return [];

    const maUrl = (cardConfig?.ma_url || "").trim().replace(/\/+$/, "");
    const maToken = (cardConfig?.ma_token || "").trim();

    const runMaTerm = async (term) => {
      const res = await hass.callService(
        "music_assistant",
        "search",
        { config_entry_id: entryId, name: term, library_only: libraryOnly, limit: 10 },
        undefined,
        false,
        true
      );
      const data = res?.response || res || {};
      const buckets = [
        { key: "tracks", type: "track" },
        { key: "albums", type: "album" },
        { key: "playlists", type: "playlist" },
        { key: "artists", type: "artist" },
        { key: "radio", type: "radio" },
      ];
      const listOut = [];
      for (const { key, type } of buckets) {
        const list = Array.isArray(data[key]) ? data[key] : [];
        for (const item of list.slice(0, 6)) {
          const rawImg = item?.image || item?.album?.image || item?.metadata?.images?.[0] || null;
          const art = rewriteMaImageUrl(rawImg, maUrl, maToken);
          const artistStr = Array.isArray(item.artists)
            ? item.artists.map((a) => a.name || a).join(", ")
            : item.artist || "";
          listOut.push({
            backend: "music_assistant",
            id: item.uri || item.item_id,
            mediaType: item.media_type || type,
            title: item.name || "Unknown",
            subtitle: artistStr || formatMediaTypeBadge(type),
            album: item.album?.name || "",
            badge: formatMediaTypeBadge(item.media_type || type),
            art,
          });
        }
      }
      return listOut;
    };

    let rawItems = await runMaTerm(query);
    if (rawItems.length < 3 && tokens.length > 1) {
      const extraBatches = await Promise.all(tokens.slice(0, 3).map((t) => runMaTerm(t)));
      const seen = new Set(rawItems.map((i) => i.id));
      for (const batch of extraBatches) {
        for (const it of batch) {
          if (it.id && !seen.has(it.id)) {
            seen.add(it.id);
            rawItems.push(it);
          }
        }
      }
    }
    return rankFuzzyResults(rawItems, query).slice(0, 18);
  }

  if (isFeishinPlayer(stateObj)) {
    try {
      const wsRes = await hass.callWS({
        type: "media_player/search_media",
        entity_id: playerId,
        search_query: query,
      });
      const resultList = Array.isArray(wsRes?.result) ? wsRes.result : [];
      const mapped = resultList.map((item) => {
        const badge = formatMediaTypeBadge(item.media_content_type || item.media_class);
        const rawTitle = String(item.title || "Unknown");
        const parts = rawTitle.split(" - ");
        const isTrackOrAlbum =
          (item.media_content_type === "track" || item.media_content_type === "album") &&
          parts.length >= 2;
        const cleanTitle = isTrackOrAlbum
          ? parts.slice(1).join(" - ").replace(/\s*\([^)]+\)\s*$/, "")
          : rawTitle;
        const cleanSub = isTrackOrAlbum ? parts[0] : "";
        return {
          backend: "feishin",
          id: item.media_content_id,
          mediaType: item.media_content_type || "track",
          title: cleanTitle || rawTitle,
          subtitle: cleanSub && cleanSub.toLowerCase() !== badge.toLowerCase() ? cleanSub : "",
          badge,
          art: item.thumbnail || null,
        };
      });
      return rankFuzzyResults(mapped, query).slice(0, 18);
    } catch {
      // Fallback to text entity + strict change check (never return stale prevJson)
      const textEntity = findSiblingEntity(hass, playerId, "text", "_search");
      if (!textEntity) return [];
      const prevJson = JSON.stringify(hass?.states?.[playerId]?.attributes?.search_results || []);
      await hass.callService("text", "set_value", { entity_id: textEntity, value: query });
      for (let attempt = 0; attempt < 20; attempt++) {
        await new Promise((r) => setTimeout(r, 150));
        const cur = hass?.states?.[playerId]?.attributes?.search_results || [];
        const curJson = JSON.stringify(cur);
        if (curJson !== prevJson) {
          return rankFuzzyResults(
            cur.map((r) => {
              const key = String(r.key || "");
              const sep = key.indexOf(":");
              const mediaType = sep !== -1 ? key.slice(0, sep) : "track";
              const mediaId = sep !== -1 ? key.slice(sep + 1) : key;
              const rawLabel = String(r.label || "Unknown").replace(/^\[(Album|Track|Playlist|Artist|Radio)\]\s*/i, "");
              const parts = rawLabel.split(" — ");
              const badge = formatMediaTypeBadge(mediaType);
              const sub = parts.slice(1).join(" — ");
              return {
                backend: "feishin",
                id: mediaId,
                mediaType,
                title: parts[0] || rawLabel,
                subtitle: sub && sub.toLowerCase() !== badge.toLowerCase() ? sub : "",
                badge,
                art: r.image_url || r.imageUrl || r.art || null,
              };
            }),
            query
          ).slice(0, 18);
        }
      }
      return [];
    }
  }

  try {
    const res = await hass.callWS({
      type: "media_player/search_media",
      entity_id: playerId,
      search_query: query,
    });
    const resultList = Array.isArray(res?.result) ? res.result : [];
    const mapped = resultList.slice(0, 18).map((item) => {
      let art = item.thumbnail || null;
      if (art && art.startsWith("/") && hass?.hassUrl) {
        art = hass.hassUrl(art);
      }
      return {
        backend: "generic",
        id: item.media_content_id,
        mediaType: item.media_content_type || "music",
        title: item.title || "Unknown",
        subtitle: formatMediaTypeBadge(item.media_content_type || item.media_class),
        badge: formatMediaTypeBadge(item.media_content_type || item.media_class),
        art,
      };
    });
    return rankFuzzyResults(mapped, query);
  } catch {
    return [];
  }
};

class FeishinQueueProvider {
  constructor(hass, playerId) {
    this.hass = hass;
    this.playerId = playerId;
    this.supportsQueue = true;
    this.canEdit = true;
  }

  _getSensor() {
    const sensorId = findSiblingEntity(this.hass, this.playerId, "sensor", "_queue");
    return sensorId ? this.hass.states[sensorId] : null;
  }

  async fetchQueue() {
    const sensor = this._getSensor();
    const currentIndex = Number(sensor?.attributes?.queue_index || 0);
    const total = Number(sensor?.state || 0);
    const raw = sensor?.attributes?.items || [];

    const currentIdx = currentIndex > 0 ? currentIndex - 1 : 0;
    const { offset, limit } = getQueueWindow(currentIdx);
    const slice = raw.slice(offset, offset + limit);

    const items = slice.map((item, sliceIdx) => {
      const absIdx = offset + sliceIdx;
      return {
        uid: item.unique_id,
        queueNumber: absIdx + 1,
        title: item.title || "Unknown Track",
        artist: item.artist || "Unknown Artist",
        art: item.image_url || item.imageUrl || item.art || null,
        isCurrent: absIdx + 1 === currentIndex,
        locked: false,
        origLabel: `${absIdx + 1}. ${item.title || "Unknown Track"} — ${item.artist || "Unknown Artist"}`,
      };
    });

    return { items, total: total || raw.length };
  }

  async playItem(item) {
    const queueSelect = findSiblingEntity(this.hass, this.playerId, "select", "_queue_select");
    if (!queueSelect) return;
    await this.hass.callService("select", "select_option", {
      entity_id: queueSelect,
      option: item.origLabel,
    });
  }

  async clearQueue() {
    const clearBtn = findSiblingEntity(this.hass, this.playerId, "button", "_clear_queue");
    if (!clearBtn) return;
    await this.hass.callService("button", "press", { entity_id: clearBtn });
  }

  async applyEdits(serverItems, targetOrder, removedUids) {
    const srcSelect = findSiblingEntity(this.hass, this.playerId, "select", "_queue_move_source");
    const dstSelect = findSiblingEntity(this.hass, this.playerId, "select", "_queue_move_target");
    const moveBeforeBtn = findSiblingEntity(this.hass, this.playerId, "button", "_move_before_target");
    const removeBtn = findSiblingEntity(this.hass, this.playerId, "button", "_remove_selected");

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const labelFor = (list, uid) => {
      const idx = list.findIndex((x) => x.uid === uid);
      if (idx === -1) return null;
      const item = list[idx];
      return `${idx + 1}. ${item.title || "Unknown Track"} — ${item.artist || "Unknown Artist"}`;
    };

    let working = [...serverItems];
    let lastError = null;

    if (removedUids?.size > 0) {
      for (const uid of removedUids) {
        const currentLabel = labelFor(working, uid);
        if (currentLabel && srcSelect && removeBtn) {
          try {
            await this.hass.callService("select", "select_option", {
              entity_id: srcSelect,
              option: currentLabel,
            });
            await this.hass.callService("button", "press", { entity_id: removeBtn });
            working = working.filter((x) => x.uid !== uid);
            await sleep(150);
          } catch (err) {
            lastError = err?.message || "Failed to remove track.";
          }
        }
      }
    }

    for (let i = 0; i < targetOrder.length; i++) {
      const wantedUid = targetOrder[i].uid;
      const currentIdx = working.findIndex((x) => x.uid === wantedUid);
      if (currentIdx === -1 || currentIdx === i) continue;

      if (srcSelect && dstSelect && moveBeforeBtn) {
        const anchorUid = working[i].uid;
        const srcLabel = labelFor(working, wantedUid);
        const dstLabel = labelFor(working, anchorUid);
        if (!srcLabel || !dstLabel) continue;

        try {
          await this.hass.callService("select", "select_option", {
            entity_id: srcSelect,
            option: srcLabel,
          });
          await this.hass.callService("select", "select_option", {
            entity_id: dstSelect,
            option: dstLabel,
          });
          await this.hass.callService("button", "press", { entity_id: moveBeforeBtn });

          const [moved] = working.splice(currentIdx, 1);
          working.splice(i, 0, moved);
          await sleep(450);
        } catch (err) {
          lastError = err?.message || "Failed to reorder track.";
        }
      }
    }

    return lastError;
  }
}

const maArtCache = new Map();

const rewriteMaImageUrl = (rawUrl, maUrl, maToken) => {
  if (!rawUrl) return null;
  let url = typeof rawUrl === "string" ? rawUrl : rawUrl.path || rawUrl.url || null;
  if (!url) return null;
  if (url.includes("/imageproxy/") && url.includes("size=0")) {
    url = url.replace("size=0", "size=256");
  }
  if (maUrl && url.includes("/imageproxy/")) {
    try {
      const parsed = new URL(url, maUrl);
      const base = new URL(maUrl.replace(/\/+$/, ""));
      parsed.protocol = base.protocol;
      parsed.host = base.host;
      parsed.port = base.port || "";
      if (maToken) {
        parsed.searchParams.set("token", maToken);
      }
      return parsed.toString();
    } catch {
      return url;
    }
  }
  return url;
};

class MusicAssistantQueueProvider {
  constructor(hass, playerId, config = {}) {
    this.hass = hass;
    this.playerId = playerId;
    this.maUrl = (config?.ma_url || "").trim().replace(/\/+$/, "");
    this.maToken = (config?.ma_token || "").trim();
    this.hasMassQueue = Boolean(hass?.services?.mass_queue);
    this.supportsQueue = true;
    this.canEdit = this.hasMassQueue;
  }

  _extractImage(item, media) {
    const img =
      item?.image ||
      item?.media_image ||
      media?.image ||
      media?.album?.image ||
      media?.metadata?.images?.[0] ||
      media?.album?.metadata?.images?.[0] ||
      media?.album?.discart_image;
    return rewriteMaImageUrl(img, this.maUrl, this.maToken);
  }

  _mapCoreMaItem(item, isCurrent = false, queueNumber = null, locked = false) {
    if (!item) return null;
    const media = item.media_item || item;
    const artists = Array.isArray(media.artists)
      ? media.artists.map((a) => a.name || a).join(", ")
      : media.artist || item.artist || "";
    const title =
      media.name ||
      (item.name && item.name.includes(" - ")
        ? item.name.split(" - ").slice(1).join(" - ")
        : item.name) ||
      "Unknown Track";
    const isRadioItem = media.media_type === "radio";
    const resolvedArtist =
      artists ||
      (isRadioItem ? item.stream_title || "Live Radio" : "") ||
      (item.name && item.name.includes(" - ")
        ? item.name.split(" - ")[0]
        : "Unknown Artist");

    return {
      uid: item.queue_item_id || item.uri || title,
      queueIndex: typeof queueNumber === "number" ? queueNumber - 1 : null,
      queueNumber,
      title,
      artist: resolvedArtist,
      art: this._extractImage(item, media),
      isCurrent,
      locked,
    };
  }

  async _fetchCoreQueue(limit = 0, offset = 0) {
    const serviceData = limit > 0 ? { limit, offset } : {};
    const coreRes = await this.hass.callService(
      "music_assistant",
      "get_queue",
      serviceData,
      { entity_id: this.playerId },
      false,
      true
    );
    const coreResp = coreRes?.response || coreRes || {};
    return (
      coreResp[this.playerId] ||
      Object.values(coreResp).find((v) => v && typeof v === "object") ||
      {}
    );
  }

  async fetchQueue() {
    const playerState = this.hass?.states[this.playerId];
    const rawPic =
      playerState?.attributes?.entity_picture_local ||
      playerState?.attributes?.entity_picture ||
      null;
    const activePicture =
      rawPic && rawPic.startsWith("/") && this.hass?.hassUrl
        ? this.hass.hassUrl(rawPic)
        : rawPic;

    try {
      const meta = await this._fetchCoreQueue(0, 0);
      const currentIdx = Number(meta?.current_index ?? 0);
      const totalCount = typeof meta?.items === "number" ? meta.items : 0;
      const currentId = meta?.current_item?.queue_item_id || null;
      const { offset, limit } = getQueueWindow(currentIdx);

      const paged = await this._fetchCoreQueue(limit, offset);
      if (Array.isArray(paged.queue_items) && paged.queue_items.length > 0) {
        const items = paged.queue_items
          .map((it, idx) => {
            const absIdx = offset + idx;
            const isCurrent = Boolean(currentId && it.queue_item_id === currentId);
            const mapped = this._mapCoreMaItem(it, isCurrent, absIdx + 1, !(absIdx > currentIdx));
            if (mapped && isCurrent && activePicture) {
              mapped.art = activePicture;
            }
            return mapped;
          })
          .filter(Boolean);
        return {
          items,
          total: totalCount || items.length,
          meta,
          artPromise: this._resolveMissingArt(paged.queue_items, items),
        };
      }

      const currentItem = this._mapCoreMaItem(meta.current_item, true, currentIdx + 1, true);
      if (currentItem && activePicture) {
        currentItem.art = activePicture;
      }
      const nextId = meta?.next_item?.queue_item_id || null;
      const nextItem =
        nextId && nextId !== currentId
          ? this._mapCoreMaItem(meta.next_item, false, currentIdx + 2, false)
          : null;
      const fallbackItems = [currentItem, nextItem].filter(Boolean);
      return { items: fallbackItems, total: totalCount || fallbackItems.length, meta };
    } catch (err) {
      console.warn("MediaQueueCard: Music Assistant queue error:", err);
      return { items: [], total: 0 };
    }
  }

  async _getMaConfigEntryId() {
    if (this._maConfigEntryId) return this._maConfigEntryId;
    const direct = this.hass?.entities?.[this.playerId]?.config_entry_id;
    if (direct) {
      this._maConfigEntryId = direct;
      return direct;
    }
    try {
      const entries = await this.hass.callWS({
        type: "config_entries/get",
        domain: "music_assistant",
      });
      const id = entries?.[0]?.entry_id || null;
      if (id) this._maConfigEntryId = id;
      return id;
    } catch {
      return null;
    }
  }

  async _resolveMissingArt(rawItems, mappedItems) {
    const configEntryId = await this._getMaConfigEntryId();
    if (!configEntryId) return false;

    let changed = false;
    for (const [i, mapped] of mappedItems.entries()) {
      const raw = rawItems[i];
      if (!mapped || mapped.art || !raw) continue;

      const media = raw.media_item || raw;
      const cacheKey = media.album?.uri || media.uri || `${mapped.artist}|${mapped.title}`;

      if (maArtCache.has(cacheKey)) {
        const cached = maArtCache.get(cacheKey);
        if (cached) {
          mapped.art = cached;
          changed = true;
        }
        continue;
      }

      const primaryArtist =
        mapped.artist && mapped.artist !== "Unknown Artist"
          ? mapped.artist.split(/\s*[;/,&]\s*/)[0].trim()
          : undefined;

      try {
        let res = await this.hass.callService(
          "music_assistant",
          "search",
          {
            config_entry_id: configEntryId,
            name: mapped.title,
            ...(primaryArtist ? { artist: primaryArtist } : {}),
            media_type: ["track"],
            library_only: true,
            limit: 1,
          },
          undefined,
          false,
          true
        );
        let tracks = res?.response?.tracks || res?.tracks || [];
        if (!tracks.length && primaryArtist) {
          res = await this.hass.callService(
            "music_assistant",
            "search",
            {
              config_entry_id: configEntryId,
              name: mapped.title,
              media_type: ["track"],
              library_only: true,
              limit: 1,
            },
            undefined,
            false,
            true
          );
          tracks = res?.response?.tracks || res?.tracks || [];
        }
        const img = this._extractImage(tracks[0], tracks[0]);
        maArtCache.set(cacheKey, img || "");
        if (img) {
          mapped.art = img;
          changed = true;
        }
      } catch {
        maArtCache.set(cacheKey, "");
      }
    }
    return changed;
  }

  _formatMassQueueError(err, fallback) {
    const msg = err?.message || "";
    if (msg.includes("runtime_data")) {
      return "Enable Music Assistant Queue Actions to edit queue.";
    }
    return msg || fallback;
  }

  async playItem(item) {
    if (this.hasMassQueue && this.hass.services.mass_queue.play_queue_item) {
      try {
        await this.hass.callService(
          "mass_queue",
          "play_queue_item",
          { entity: this.playerId, queue_item_id: item.uid },
          undefined,
          false
        );
      } catch (err) {
        throw new Error(this._formatMassQueueError(err, "Unable to play selected track."));
      }
    }
  }

  async clearQueue() {
    await this.hass.callService("media_player", "clear_playlist", {
      entity_id: this.playerId,
    });
  }

  async applyEdits(serverItems, targetOrder, removedUids) {
    if (!this.hasMassQueue) return null;
    const mqServices = this.hass.services.mass_queue;
    let working = [...serverItems];
    let lastError = null;

    if (removedUids?.size > 0 && mqServices.remove_queue_item) {
      for (const uid of removedUids) {
        try {
          await this.hass.callService(
            "mass_queue",
            "remove_queue_item",
            { entity: this.playerId, queue_item_id: uid },
            undefined,
            false
          );
          working = working.filter((x) => x.uid !== uid);
        } catch (err) {
          lastError = this._formatMassQueueError(
            err,
            "Some tracks cannot be removed (already played, playing, or up next)."
          );
        }
      }
    }

    for (const [i, wantedItem] of targetOrder.entries()) {
      const wantedUid = wantedItem.uid;
      let currentIdx = working.findIndex((x) => x.uid === wantedUid);
      if (currentIdx === -1 || currentIdx === i) continue;
      try {
        while (currentIdx > i && mqServices.move_queue_item_up) {
          await this.hass.callService(
            "mass_queue",
            "move_queue_item_up",
            { entity: this.playerId, queue_item_id: wantedUid },
            undefined,
            false
          );
          const [moved] = working.splice(currentIdx, 1);
          currentIdx -= 1;
          working.splice(currentIdx, 0, moved);
        }
        while (i > currentIdx && mqServices.move_queue_item_down) {
          await this.hass.callService(
            "mass_queue",
            "move_queue_item_down",
            { entity: this.playerId, queue_item_id: wantedUid },
            undefined,
            false
          );
          const [moved] = working.splice(currentIdx, 1);
          currentIdx += 1;
          working.splice(currentIdx, 0, moved);
        }
      } catch (err) {
        lastError = this._formatMassQueueError(
          err,
          "Some tracks cannot be moved (already played, playing, or up next)."
        );
      }
    }
    return lastError;
  }
}

const isSonosPlayer = (hass, entityId) => {
  const st = hass?.states?.[entityId];
  if (!st || !entityId.startsWith("media_player.")) return false;
  const regPlatform = hass?.entities?.[entityId]?.platform;
  return (
    regPlatform === "sonos" ||
    "sonos_group" in (st.attributes || {}) ||
    "queue_position" in (st.attributes || {})
  );
};

const getLinkedGroups = (config) => {
  const groups = [];
  if (Array.isArray(config?.linked_groups)) {
    config.linked_groups.forEach((g) => {
      const list = Array.isArray(g)
        ? g.filter(Boolean)
        : Array.isArray(g?.entities)
        ? g.entities.filter(Boolean)
        : [];
      if (list.length > 1) groups.push(list);
    });
  }
  if (config?.linked_players && typeof config.linked_players === "object") {
    Object.entries(config.linked_players).forEach(([k, v]) => {
      const extras = Array.isArray(v)
        ? v.filter(Boolean)
        : typeof v === "string" && v
        ? [v]
        : [];
      if (k && extras.length) groups.push([k, ...extras]);
    });
  }
  return groups;
};

const resolveLinkedTarget = (hass, primaryId, config = null) => {
  if (!hass?.states || !primaryId) return { targetId: primaryId, linkedSiblingId: null };
  const primaryState = hass.states[primaryId];
  const isActiveState = (st) => st && (st.state === "playing" || st.state === "paused");

  // 1. Explicit Linked Player Group containing primaryId
  const group = getLinkedGroups(config).find((g) => g.includes(primaryId));
  if (group) {
    const validMembers = group.filter((id) => Boolean(hass.states[id]));
    const activeMember = validMembers.find((id) => isActiveState(hass.states[id]));
    const targetId =
      activeMember || (hass.states[primaryId] ? primaryId : validMembers[0]) || primaryId;
    const siblingId = validMembers.find((id) => id !== targetId) || null;
    return { targetId, linkedSiblingId: siblingId };
  }

  // 2. Automatic MA <-> Sonos metadata match when no explicit group is configured
  if (!primaryState || !isActiveState(primaryState)) {
    return { targetId: primaryId, linkedSiblingId: null };
  }

  const isMa = isMusicAssistantPlayer(primaryState);
  const isSonos = !isMa && isSonosPlayer(hass, primaryId);
  if (!isMa && !isSonos) {
    return { targetId: primaryId, linkedSiblingId: null };
  }

  const targetDomain = isMa ? "sonos" : "music_assistant";
  const srcAttrs = primaryState.attributes || {};
  const srcTitle = (srcAttrs.media_title || "").trim().toLowerCase();
  const srcArtist = (srcAttrs.media_artist || "").trim().toLowerCase();
  const srcAlbum = (srcAttrs.media_album_name || "").trim().toLowerCase();
  const srcContentId = String(srcAttrs.media_content_id || "").trim();

  const candidates = Object.keys(hass.states).filter((id) => {
    if (!id.startsWith("media_player.") || id === primaryId) return false;
    const st = hass.states[id];
    if (!isActiveState(st)) return false;
    return targetDomain === "sonos" ? isSonosPlayer(hass, id) : isMusicAssistantPlayer(st);
  });

  let matched = null;
  if (srcContentId && srcContentId.length >= 8) {
    matched = candidates.find((id) => {
      const candId = String(hass.states[id]?.attributes?.media_content_id || "").trim();
      return candId && (candId.includes(srcContentId) || srcContentId.includes(candId));
    });
  }
  if (!matched && srcTitle && srcArtist) {
    matched = candidates.find((id) => {
      const attrs = hass.states[id]?.attributes || {};
      return (
        (attrs.media_title || "").trim().toLowerCase() === srcTitle &&
        (attrs.media_artist || "").trim().toLowerCase() === srcArtist
      );
    });
  }
  if (!matched && srcAlbum && srcArtist) {
    matched = candidates.find((id) => {
      const attrs = hass.states[id]?.attributes || {};
      return (
        (attrs.media_album_name || "").trim().toLowerCase() === srcAlbum &&
        (attrs.media_artist || "").trim().toLowerCase() === srcArtist
      );
    });
  }
  if (!matched && srcTitle) {
    matched = candidates.find((id) => {
      const attrs = hass.states[id]?.attributes || {};
      return (attrs.media_title || "").trim().toLowerCase() === srcTitle;
    });
  }

  return { targetId: primaryId, linkedSiblingId: matched || null };
};

class SonosQueueProvider {
  constructor(hass, sonosEntityId) {
    this.hass = hass;
    this.playerId = sonosEntityId;
    this.supportsQueue = Boolean(hass?.services?.sonos?.get_queue);
    this.canEdit = Boolean(hass?.services?.sonos?.remove_from_queue);
    this.canReorder = false;
  }

  async fetchQueue() {
    if (!this.supportsQueue) return { items: [], total: 0 };
    try {
      const stateObj = this.hass.states[this.playerId];
      const currentPos = Number(stateObj?.attributes?.queue_position || 0);
      const rawPic =
        stateObj?.attributes?.entity_picture_local ||
        stateObj?.attributes?.entity_picture ||
        null;
      const activePicture =
        rawPic && rawPic.startsWith("/") && this.hass?.hassUrl
          ? this.hass.hassUrl(rawPic)
          : rawPic;

      const res = await this.hass.callService(
        "sonos",
        "get_queue",
        {},
        { entity_id: this.playerId },
        false,
        true
      );
      const resp = res?.response || res || {};
      const rawList = Array.isArray(resp[this.playerId])
        ? resp[this.playerId]
        : Object.values(resp).find((v) => Array.isArray(v)) || [];

      const total = Number(stateObj?.attributes?.queue_size || rawList.length);
      if (!rawList.length) return { items: [], total: 0 };

      let currentIdx = currentPos > 0 ? currentPos - 1 : -1;
      if (currentIdx === -1 && stateObj?.attributes?.media_title) {
        currentIdx = rawList.findIndex(
          (it) => it.media_title === stateObj.attributes.media_title
        );
      }
      const { offset, limit } = getQueueWindow(currentIdx);
      const slice = rawList.slice(offset, offset + limit);

      const items = slice.map((it, sliceIdx) => {
        const absIdx = offset + sliceIdx;
        const isCurrent = absIdx === currentIdx;
        return {
          uid: `sonos:${absIdx}:${it.media_content_id || it.media_title || absIdx}`,
          queueIndex: absIdx,
          queueNumber: absIdx + 1,
          title: it.media_title || "Unknown Track",
          artist: it.media_artist || "Unknown Artist",
          art: isCurrent ? activePicture : null,
          isCurrent,
          locked: false,
        };
      });

      return { items, total };
    } catch (err) {
      console.warn("MediaQueueCard: Sonos queue fallback error:", err);
      return { items: [], total: 0 };
    }
  }

  async playItem(item) {
    if (this.hass.services.sonos?.play_queue) {
      await this.hass.callService("sonos", "play_queue", {
        entity_id: this.playerId,
        queue_position: item.queueIndex,
      });
    }
  }

  async clearQueue() {
    await this.hass.callService("media_player", "clear_playlist", {
      entity_id: this.playerId,
    });
  }

  async applyEdits(serverItems, targetOrder, removedUids) {
    if (!removedUids?.size || !this.hass.services.sonos?.remove_from_queue) {
      return targetOrder.length !== serverItems.length
        ? null
        : "Sonos integration does not support drag reordering.";
    }

    const indicesToRemove = serverItems
      .filter((it) => removedUids.has(it.uid))
      .map((it) => it.queueIndex)
      .sort((a, b) => b - a);

    for (const qIdx of indicesToRemove) {
      await this.hass.callService(
        "sonos",
        "remove_from_queue",
        { queue_position: qIdx },
        { entity_id: this.playerId }
      );
    }
    return null;
  }
}

class GenericPlayerProvider {
  constructor() {
    this.supportsQueue = false;
  }
  async fetchQueue() {
    return { items: [], total: 0 };
  }
}

const getConfiguredEntities = (config) => {
  if (!config) return [];
  const list = Array.isArray(config.entities)
    ? config.entities.filter(Boolean)
    : [];
  if (config.entity && !list.includes(config.entity)) {
    return [config.entity, ...list];
  }
  return list.length ? list : config.entity ? [config.entity] : [];
};

class MediaQueueCard extends HTMLElement {
  static getStubConfig(hass) {
    const players = Object.keys(hass?.states || {}).filter((id) =>
      id.startsWith("media_player.")
    );
    const preferred =
      players.find((id) => isFeishinPlayer(hass.states[id])) ||
      players.find((id) => isMusicAssistantPlayer(hass.states[id])) ||
      players[0] ||
      "";

    return {
      type: "custom:media-queue-card",
      entity: preferred,
      features: [
        { type: "media-player-playback" },
        { type: "media-player-volume-slider" },
        { type: "custom:media-queue-seek-feature" },
      ],
    };
  }

  static getConfigElement() {
    return document.createElement("media-queue-card-editor");
  }

  _getStorageKey(config = this._config) {
    const list = getConfiguredEntities(config);
    return list.length ? `mq-active-player:${list.join(",")}` : null;
  }

  setConfig(config) {
    const list = getConfiguredEntities(config);
    if (!list.length) {
      throw new Error("Please define at least one media_player entity");
    }
    this._config = config;

    let savedIdx = -1;
    try {
      const key = this._getStorageKey(config);
      const savedEntity = key ? localStorage.getItem(key) : null;
      if (savedEntity) {
        savedIdx = list.indexOf(savedEntity);
      }
    } catch {
      // Ignore storage access restrictions
    }

    if (savedIdx !== -1) {
      this._activePlayerIndex = savedIdx;
    } else if (
      typeof this._activePlayerIndex !== "number" ||
      this._activePlayerIndex >= list.length
    ) {
      this._activePlayerIndex = 0;
    }
  }

  _getActiveEntityId() {
    const list = getConfiguredEntities(this._config);
    if (!list.length) return "";
    const idx = Math.max(0, Math.min(this._activePlayerIndex || 0, list.length - 1));
    return list[idx];
  }

  _cyclePlayer(delta) {
    const list = getConfiguredEntities(this._config);
    if (list.length <= 1) return;
    this._activePlayerIndex =
      ((this._activePlayerIndex || 0) + delta + list.length) % list.length;
    try {
      const key = this._getStorageKey();
      if (key) {
        localStorage.setItem(key, list[this._activePlayerIndex]);
      }
    } catch {
      // Ignore storage access restrictions
    }
    this._activeFallbackProvider = null;
    this._oppositeEntityId = null;
    this._pendingMoreInfoTarget = null;
    if (this._altInfoBtn) {
      this._altInfoBtn.style.display = "none";
    }
    this._stagedItems = null;
    this._removedUids = null;
    this._lastQueueFetchSig = null;
    this._lastSignature = null;
    this._lastFeatSig = null;
    this._lastArt = "";
    this._extractedAccent = null;
    this._searchResults = [];
    this._renderSearchResults();
    this._setBottomTab("queue");
    this._resetClearBtn();
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  getCardSize() {
    return 6;
  }

  _createFeatureElement(featureConfig) {
    const rawType = featureConfig?.type || "";
    const tag = rawType.startsWith("custom:")
      ? rawType.slice(7)
      : `hui-${rawType}-card-feature`;

    const el = document.createElement(tag);
    el._mqConfig = featureConfig;
    if (typeof el.setConfig === "function") {
      el.setConfig(featureConfig);
    }
    return el;
  }

  _showError(message) {
    if (!this._errorEl || !message) return;
    this._errorEl.textContent = message;
    this._errorEl.style.display = "block";
    clearTimeout(this._errorTimer);
    this._errorTimer = setTimeout(() => {
      if (this._errorEl) this._errorEl.style.display = "none";
    }, CARD_TUNING.errorToastMs);
  }

  _getProvider(stateObj) {
    if (this._activeFallbackProvider) {
      return this._activeFallbackProvider;
    }
    if (isFeishinPlayer(stateObj)) {
      return new FeishinQueueProvider(this._hass, stateObj.entity_id);
    }
    if (isMusicAssistantPlayer(stateObj)) {
      return new MusicAssistantQueueProvider(this._hass, stateObj.entity_id, this._config);
    }
    if (isSonosPlayer(this._hass, stateObj.entity_id)) {
      return new SonosQueueProvider(this._hass, stateObj.entity_id);
    }
    return new GenericPlayerProvider();
  }

  async _refreshQueue(stateObj) {
    const isMa = isMusicAssistantPlayer(stateObj);
    const isSonos = !isMa && isSonosPlayer(this._hass, stateObj.entity_id);    

    const baseProvider = isFeishinPlayer(stateObj)
      ? new FeishinQueueProvider(this._hass, stateObj.entity_id)
      : isMa
      ? new MusicAssistantQueueProvider(this._hass, stateObj.entity_id, this._config)
      : isSonos
      ? new SonosQueueProvider(this._hass, stateObj.entity_id)
      : new GenericPlayerProvider();

    if (!baseProvider.supportsQueue && !isSonos) {
      this._activeFallbackProvider = null;
      this._oppositeEntityId = this._resolvedSiblingId || null;
      this._serverItems = [];
      this._queueTotal = 0;
      if (this._altInfoBtn) {
        if (this._oppositeEntityId) {
          const oppState = this._hass.states[this._oppositeEntityId];
          const oppLabel = isMusicAssistantPlayer(oppState)
            ? "MA"
            : isSonosPlayer(this._hass, this._oppositeEntityId)
            ? "Sonos"
            : oppState?.attributes?.media_library_title || "Alt";
          this._altInfoLabelEl.textContent = oppLabel;
          this._altInfoBtn.title = `Open ${oppState?.attributes?.friendly_name || oppLabel}`;
          this._altInfoBtn.style.display = "inline-flex";
        } else {
          this._altInfoBtn.style.display = "none";
        }
      }
      this._renderList(false);
      return;
    }
    
    const siblingId = this._resolvedSiblingId;
    const siblingState = siblingId ? this._hass.states[siblingId] : null;
    const siblingPos = siblingState?.attributes?.queue_position || "";
    const siblingQueue = siblingState?.attributes?.active_queue || "";

    const sig = `${stateObj.entity_id}|${stateObj.state}|${stateObj.attributes?.media_title}|${stateObj.attributes?.active_queue}|${stateObj.attributes?.queue_position}|${stateObj.attributes?.queue_index}|${stateObj.attributes?.queue_length}|${siblingId || ""}|${siblingPos}|${siblingQueue}`;
    if (sig === this._lastQueueFetchSig && this._serverItems) return;
    this._lastQueueFetchSig = sig;
    this._activeFallbackProvider = null;

    let result = { items: [], total: 0 };
    const maHasNoQueue = isMa && stateObj.attributes?.active_queue === null;

    if (baseProvider.supportsQueue && !maHasNoQueue) {
      result = await baseProvider.fetchQueue();
    }

    const isActive = stateObj.state === "playing" || stateObj.state === "paused";
    if (result.items.length === 0 && isActive && siblingId) {
      const fallbackProvider = isMa
        ? new SonosQueueProvider(this._hass, siblingId)
        : new MusicAssistantQueueProvider(this._hass, siblingId, this._config);

      if (fallbackProvider.supportsQueue) {
        const fallbackResult = await fallbackProvider.fetchQueue();
        if (fallbackResult.items.length > 0) {
          this._activeFallbackProvider = fallbackProvider;
          result = fallbackResult;
        }
      }
    }

    const activeProvider = this._activeFallbackProvider || baseProvider;
    const primaryTargetId = this._activeFallbackProvider?.playerId || stateObj.entity_id;
    this._oppositeEntityId =
      siblingId && siblingId !== primaryTargetId
        ? siblingId
        : siblingId && primaryTargetId === siblingId
        ? stateObj.entity_id
        : null;

    if (this._altInfoBtn) {
      if (this._oppositeEntityId) {
        const oppState = this._hass.states[this._oppositeEntityId];
        const oppLabel = isMusicAssistantPlayer(oppState)
          ? "MA"
          : isSonosPlayer(this._hass, this._oppositeEntityId)
          ? "Sonos"
          : oppState?.attributes?.media_library_title || "Alt";
        this._altInfoLabelEl.textContent = oppLabel;
        this._altInfoBtn.title = `Open ${oppState?.attributes?.friendly_name || oppLabel} (${oppLabel})`;
        this._altInfoBtn.style.display = "inline-flex";
      } else {
        this._altInfoBtn.style.display = "none";
      }
    }

    const allEntities = getConfiguredEntities(this._config);
    const showNav = allEntities.length > 1;
    if (this._playerBarEl) {
      this._playerBarEl.style.display = showNav || this._oppositeEntityId ? "flex" : "none";
      const navEl = this.shadowRoot.querySelector(".mq-player-nav");
      if (navEl) navEl.style.display = showNav ? "flex" : "none";
      if (showNav || this._oppositeEntityId) {
        this._playerNameEl.textContent =
          stateObj.attributes?.friendly_name || stateObj.entity_id;
      }
    }

    const { items, total, meta, artPromise } = result;
    this._lastMaMeta = meta || null;
    this._serverItems = items;
    this._queueTotal = total;
    this._canEdit = Boolean(activeProvider.canEdit);
    this._canReorder = activeProvider.canReorder !== false;
    if (!this._stagedItems) {
      this._renderList(true);
    }
    if (artPromise) {
      artPromise.then((updated) => {
        if (updated && !this._stagedItems) {
          this._renderList(true);
        }
      });
    }
  }

  async _playTrack(item) {
    const stateObj = this._hass?.states[this._resolvedEntityId || this._getActiveEntityId()];
    if (!stateObj) return;
    try {
      await this._getProvider(stateObj).playItem(item);
      this._lastQueueFetchSig = null;
      setTimeout(() => this._refreshQueue(stateObj), CARD_TUNING.queueSettleDelayMs);
    } catch (err) {
      this._showError(err?.message || "Unable to play selected track.");
    }
  }

  async _clearQueue() {
    if (!this._confirmClear) {
      this._confirmClear = true;
      this._clearBtn.classList.add("confirming");
      this._clearBtn.innerHTML = `
        <ha-icon icon="mdi:alert-circle-outline" style="--mdc-icon-size: 16px;"></ha-icon>
        Confirm?
      `;
      clearTimeout(this._confirmTimer);
      this._confirmTimer = setTimeout(() => this._resetClearBtn(), CARD_TUNING.clearConfirmMs);
      return;
    }

    this._resetClearBtn();
    const stateObj = this._hass?.states[this._resolvedEntityId || this._getActiveEntityId()];
    if (!stateObj) return;
    await this._getProvider(stateObj).clearQueue();
    this._lastQueueFetchSig = null;
    setTimeout(() => this._refreshQueue(stateObj), 300);
  }

  _resetClearBtn() {
    this._confirmClear = false;
    clearTimeout(this._confirmTimer);
    if (!this._clearBtn) return;
    this._clearBtn.classList.remove("confirming");
    this._clearBtn.innerHTML = `
      <ha-icon icon="mdi:notification-clear-all" style="--mdc-icon-size: 16px;"></ha-icon>
      Clear
    `;
  }

  _handleItemMoved(ev) {
    ev.stopPropagation();
    const { oldIndex, newIndex } = ev.detail;
    if (oldIndex === newIndex) return;

    const currentList = this._stagedItems || this._serverItems || [];
    if (currentList[newIndex]?.locked || currentList[oldIndex]?.locked) {
      this._showError("Already played or active tracks cannot be reordered.");
      this._lastSignature = null;
      this._renderList(true);
      return;
    }

    if (!this._stagedItems) {
      this._stagedItems = [...currentList];
      this._removedUids = new Set();
    }
    const [moved] = this._stagedItems.splice(oldIndex, 1);
    this._stagedItems.splice(newIndex, 0, moved);
    this._renderList(true);
  }

  _cancelEdits() {
    this._stagedItems = null;
    this._removedUids = null;
    this._renderList(true);
  }

  async _saveEdits() {
    if (!this._stagedItems || this._saving) return;
    const stateObj = this._hass?.states[this._resolvedEntityId || this._getActiveEntityId()];
    if (!stateObj) return;

    this._saving = true;
    this._renderList(true);

    let editError = null;
    try {
      const provider = this._getProvider(stateObj);
      editError = await provider.applyEdits(
        this._serverItems || [],
        this._stagedItems,
        this._removedUids
      );
    } finally {
      this._saving = false;
      this._stagedItems = null;
      this._removedUids = null;
      this._lastQueueFetchSig = null;
      await this._refreshQueue(stateObj);
      if (editError) {
        this._showError(editError);
      }
    }
  }

  _openMoreInfo(overrideEntityId = null) {
    const primaryTarget =
      overrideEntityId ||
      this._activeFallbackProvider?.playerId ||
      this._resolvedEntityId || this._getActiveEntityId();
    if (!primaryTarget) return;

    const action = overrideEntityId
      ? "more-info"
      : this._config?.tap_action?.action || "more-info";
    if (action === "none") return;
    if (action === "toggle") {
      this._hass.callService("media_player", "media_play_pause", {
        entity_id: primaryTarget,
      });
      return;
    }
    this._pendingMoreInfoTarget = primaryTarget;
    this.dispatchEvent(
      new CustomEvent("hass-more-info", {
        detail: { entityId: primaryTarget },
        bubbles: true,
        composed: true,
      })
    );
  }

  _buildProxyArtUrl(stateObj, rawUrl) {
    if (!stateObj?.entity_id) return rawUrl || "";
    const token = stateObj.attributes?.access_token;
    if (token) {
      const bust = encodeURIComponent(rawUrl || stateObj.attributes?.media_title || "");
      const path = `/api/media_player_proxy/${stateObj.entity_id}?token=${token}&cache=${bust}`;
      return this._hass?.hassUrl ? this._hass.hassUrl(path) : path;
    }
    return rawUrl || "";
  }

  _render() {
    if (!this._hass || !this._config) return;
    const primaryEntityId = this._getActiveEntityId();
    const { targetId: activeEntityId, linkedSiblingId } = resolveLinkedTarget(
      this._hass,
      primaryEntityId,
      this._config
    );
    this._resolvedEntityId = activeEntityId;
    this._resolvedSiblingId = linkedSiblingId;

    const primaryStateObj = this._hass.states[primaryEntityId];
    const stateObj = this._hass.states[activeEntityId] || primaryStateObj;
    if (!stateObj) return;

    ensureTileFeaturesLoaded(this._hass, activeEntityId)?.then(() => {
      if (!this._helpersReady) {
        this._helpersReady = true;
        this._render();
      }
    });

    const attrs = stateObj.attributes || {};
    const contentType = attrs.media_content_type || "";
    const maCurrentType = this._lastMaMeta?.current_item?.media_item?.media_type;
    const isRadio = Boolean(
      attrs.radio_active ||
      contentType === "radio" ||
      maCurrentType === "radio" ||
      String(attrs.media_content_id || "").includes("/radio/")
    );
    const isVideo = ["movie", "tvshow", "episode", "video", "channel"].includes(contentType);
    const isLiveTv =
      contentType === "channel" ||
      String(attrs.media_library_title || "").toLowerCase() === "live tv";
    const isPlaying = stateObj.state === "playing";
    const isPaused = stateObj.state === "paused";
    const isLoaded = Boolean(
      attrs.track_loaded || isRadio || attrs.media_title || isPlaying || isPaused
    );

    const title = isLoaded
      ? attrs.media_title || attrs.radio_station || "Unknown Track"
      : "Nothing Playing";

    const episodeTag =
      !isLiveTv && attrs.media_season != null && attrs.media_episode != null
        ? `S${String(attrs.media_season).padStart(2, "0")}E${String(attrs.media_episode).padStart(2, "0")}`
        : !isLiveTv && attrs.media_season != null
        ? `Season ${attrs.media_season}`
        : "";

    const artist = isRadio
      ? attrs.media_artist || "Live Radio"
      : isVideo
      ? [
          attrs.media_series_title,
          episodeTag,
          attrs.media_library_title,
          attrs.media_content_rating,
        ]
          .filter(Boolean)
          .join(" • ") || attrs.friendly_name || "Video"
      : attrs.media_artist ||
        (isLoaded ? "Unknown Artist" : attrs.friendly_name || "Media Player");

    const album = isVideo
      ? ""
      : attrs.media_album_name || (isRadio ? attrs.radio_station || "" : "");
    let artUrl =
      attrs.entity_picture_local ||
      attrs.entity_picture ||
      attrs.media_image_url ||
      "";
    if (artUrl.startsWith("/")) {
      artUrl = this._hass?.hassUrl ? this._hass.hassUrl(artUrl) : artUrl;
    } else if (this._config?.ma_url && artUrl.includes("/imageproxy/")) {
      artUrl = rewriteMaImageUrl(artUrl, this._config.ma_url, this._config.ma_token);
    } else {
      const isPrivateHttp =
        window.location?.protocol === "https:" &&
        /^http:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|localhost|127\.)/i.test(artUrl);
      if (isPrivateHttp) {
        artUrl = this._buildProxyArtUrl(stateObj, artUrl);
      }
    }
    const isDark = Boolean(this._hass?.themes?.darkMode);
    const accentMode = this._config.color || "auto";
    const useAlbumArt = accentMode === "auto" || accentMode === "album";
    const fallbackAccent = getFallbackAccent(this._hass, stateObj, accentMode);

    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `
        <style>
          :host { display: block; }
          ha-card {
            position: relative;
            overflow: hidden;
            padding: 16px;
            display: flex;
            flex-direction: column;
            gap: 14px;
            cursor: pointer;
            --ha-ripple-color: var(--mq-accent, var(--primary-color));
            --ha-ripple-hover-opacity: 0.04;
            --ha-ripple-pressed-opacity: 0.12;
            --feature-color: var(--mq-accent, var(--primary-color));
            --control-slider-color: var(--mq-accent, var(--primary-color));
            --state-media-player-active-color: var(--mq-accent, var(--primary-color));
            --feature-height: 42px;
            --feature-border-radius: 12px;
            --feature-button-spacing: 10px;
            --ha-card-feature-spacing: 10px;
            --feature-gap: 12px;
            background:
              radial-gradient(
                circle at top left,
                color-mix(in srgb, var(--mq-accent, var(--primary-color)) 16%, transparent),
                transparent 60%
              ),
              var(--ha-card-background, var(--card-background-color));
          }ha-card.no-action {
            cursor: default;
          }
          .mq-player-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            padding-bottom: 10px;
            border-bottom: 1px solid var(--divider-color);
          }
          .mq-player-name {
            flex: 1 1 0;
            min-width: 0;
            font-size: 13px;
            font-weight: 600;
            color: var(--mq-accent, var(--primary-color));
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .mq-player-nav {
            display: flex;
            align-items: center;
            gap: 4px;
            flex-shrink: 0;
          }
          .mq-nav-btn {
            width: 28px;
            height: 28px;
            border: none;
            border-radius: 50%;
            background: transparent;
            color: var(--secondary-text-color);
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 0;
            transition: background 0.15s ease, color 0.15s ease;
          }
          .mq-nav-btn:hover {
            color: var(--primary-text-color);
            background: rgba(150, 150, 150, 0.14);
          }
          .mq-alt-info-btn {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            height: 26px;
            padding: 0 8px;
            border: none;
            border-radius: 9999px;
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 14%, transparent);
            color: var(--mq-accent, var(--primary-color));
            font-family: inherit;
            font-size: 11px;
            font-weight: 600;
            cursor: pointer;
            flex-shrink: 0;
            transition: background 0.15s ease;
          }
          .mq-alt-info-btn:hover {
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 24%, transparent);
          }
          .np-hero {
            display: flex;
            align-items: center;
            gap: 14px;
            min-width: 0;
          }
          .np-hero:active {
            opacity: 0.8;
          }
          .np-hero.no-action {
            cursor: default;
          }
          .np-hero.vertical {
            flex-direction: column;
            text-align: center;
            gap: 10px;
            padding-top: 4px;
          }
          .np-hero.vertical .np-art-wrap {
            width: 84px;
            height: 84px;
          }
          .np-hero.vertical .np-meta {
            width: 100%;
            align-items: center;
          }
          .np-art-wrap.portrait {
            width: 50px;
          }
          .np-art-wrap.landscape {
            width: 112px;
          }
          .np-hero.vertical .np-art-wrap.portrait {
            width: 58px;
          }
          .np-hero.vertical .np-art-wrap.landscape {
            width: 136px;
          }
          .np-art-wrap {
            width: 72px;
            height: 72px;
            border-radius: 12px;
            overflow: hidden;
            flex-shrink: 0;
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 16%, var(--secondary-background-color));
            display: flex;
            align-items: center;
            justify-content: center;
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.22);
          }
          .np-art {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
          }
          .np-art-fallback {
            color: var(--mq-accent, var(--primary-color));
            --mdc-icon-size: 32px;
          }
          .np-meta {
            flex: 1 1 0;
            min-width: 0;
            display: flex;
            flex-direction: column;
            gap: 3px;
          }
          .np-source {
            font-size: 11px;
            font-weight: 600;
            letter-spacing: 0.04em;
            text-transform: uppercase;
            color: var(--mq-accent, var(--primary-color));
          }
          .np-title {
            font-size: 16px;
            font-weight: 600;
            color: var(--primary-text-color);
            line-height: 1.25;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .np-artist {
            font-size: 13px;
            font-weight: 500;
            color: var(--secondary-text-color);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .np-album {
            font-size: 12px;
            color: var(--disabled-text-color, var(--secondary-text-color));
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .mq-features {
            display: flex;
            flex-direction: column;
            gap: 12px;
            width: 100%;
          }
          .mq-features:empty { display: none; }
          .mq-section {
            display: flex;
            flex-direction: column;
            gap: 10px;
            padding-top: 14px;
            border-top: 1px solid var(--divider-color);
          }
          .mq-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 0 2px;
          }
          .mq-header-title {
            font-size: 13px;
            font-weight: 500;
            color: var(--secondary-text-color);
          }
          .mq-tabs {
            display: inline-flex;
            align-items: center;
            gap: 4px;
          }
          .mq-tab-btn {
            display: inline-flex;
            align-items: center;
            gap: 5px;
            height: 28px;
            padding: 0 10px;
            border: none;
            border-radius: 9999px;
            background: transparent;
            color: var(--secondary-text-color);
            font-family: inherit;
            font-size: 13px;
            font-weight: 500;
            cursor: pointer;
            transition: background 0.15s ease, color 0.15s ease;
          }
          .mq-tab-btn:hover {
            color: var(--primary-text-color);
            background: rgba(150, 150, 150, 0.12);
          }
          .mq-tab-btn.active {
            color: var(--mq-accent, var(--primary-color));
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 14%, transparent);
            font-weight: 600;
          }
          .mq-search-pane {
            display: none;
            flex-direction: column;
            gap: 8px;
          }
          .mq-search-bar {
            display: flex;
            align-items: center;
            gap: 6px;
            height: 38px;
            padding: 0 6px 0 12px;
            border-radius: 12px;
            background: color-mix(in srgb, var(--primary-text-color) 8%, transparent);
            box-sizing: border-box;
          }
          .mq-search-input {
            flex: 1 1 0;
            min-width: 0;
            height: 100%;
            border: none;
            background: transparent;
            color: var(--primary-text-color);
            font-family: inherit;
            font-size: 13px;
            outline: none;
          }
          .mq-search-input::placeholder {
            color: var(--secondary-text-color);
          }
          .mq-sbar-btn {
            width: 28px;
            height: 28px;
            border: none;
            border-radius: 50%;
            background: transparent;
            color: var(--secondary-text-color);
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 0;
            flex-shrink: 0;
            transition: background 0.15s ease, color 0.15s ease;
          }
          .mq-sbar-btn:hover {
            color: var(--primary-text-color);
            background: rgba(150, 150, 150, 0.16);
          }
          .mq-sbar-btn.submit {
            color: var(--mq-accent, var(--primary-color));
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 14%, transparent);
          }
          .mq-lib-btn {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            height: 24px;
            padding: 0 8px;
            border: none;
            border-radius: 9999px;
            background: transparent;
            color: var(--secondary-text-color);
            font-family: inherit;
            font-size: 11px;
            font-weight: 600;
            cursor: pointer;
            flex-shrink: 0;
            transition: background 0.15s ease, color 0.15s ease;
          }
          .mq-lib-btn.active {
            color: var(--mq-accent, var(--primary-color));
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 16%, transparent);
          }
          .mq-sres-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 0 2px;
          }
          .mq-sres-count {
            font-size: 11px;
            font-weight: 500;
            color: var(--secondary-text-color);
          }
          .mq-sres-dismiss {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            height: 24px;
            padding: 0 8px;
            border: none;
            border-radius: 9999px;
            background: transparent;
            color: var(--secondary-text-color);
            font-family: inherit;
            font-size: 11px;
            font-weight: 500;
            cursor: pointer;
          }
          .mq-sres-dismiss:hover {
            color: var(--primary-text-color);
            background: rgba(150, 150, 150, 0.16);
          }
          .mq-sres-list {
            display: flex;
            flex-direction: column;
            gap: 6px;
            max-height: 240px;
            overflow-y: auto;
            overscroll-behavior: contain;
            padding-right: 2px;
          }
          .mq-sres-row {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 6px;
            border-radius: 10px;
            background: var(--secondary-background-color);
          }
          .mq-sres-row:hover {
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 12%, var(--secondary-background-color));
          }
          .mq-sres-art-wrap {
            width: 38px;
            height: 38px;
            border-radius: 8px;
            overflow: hidden;
            flex-shrink: 0;
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 14%, transparent);
            display: flex;
            align-items: center;
            justify-content: center;
          }
          .mq-sres-art {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
          }
          .mq-sres-fallback {
            color: var(--mq-accent, var(--primary-color));
            --mdc-icon-size: 19px;
          }
          .mq-sres-meta {
            flex: 1 1 0;
            min-width: 0;
            cursor: pointer;
            display: flex;
            flex-direction: column;
            gap: 2px;
          }
          .mq-sres-title {
            font-size: 13px;
            font-weight: 500;
            color: var(--primary-text-color);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .mq-sres-sub-row {
            display: flex;
            align-items: center;
            gap: 6px;
            min-width: 0;
          }
          .mq-sres-badge {
            font-size: 10px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.03em;
            padding: 1px 5px;
            border-radius: 4px;
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 16%, transparent);
            color: var(--mq-accent, var(--primary-color));
            flex-shrink: 0;
          }
          .mq-sres-sub {
            font-size: 11px;
            color: var(--secondary-text-color);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .mq-sres-act {
            width: 28px;
            height: 28px;
            border: none;
            border-radius: 50%;
            background: transparent;
            color: var(--secondary-text-color);
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 0;
            flex-shrink: 0;
          }
          .mq-sres-act:hover {
            color: var(--mq-accent, var(--primary-color));
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 16%, transparent);
          }
          .mq-header-actions {
            display: flex;
            align-items: center;
            gap: 4px;
            flex-shrink: 0;
          }
          .mq-jump-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 4px;
            height: 28px;
            padding: 0 10px;
            border: none;
            border-radius: 9999px;
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 14%, transparent);
            color: var(--mq-accent, var(--primary-color));
            font-family: inherit;
            font-size: 12px;
            font-weight: 500;
            cursor: pointer;
            flex-shrink: 0;
            transition: background 0.15s ease;
          }
          .mq-jump-btn:hover {
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 24%, transparent);
          }
          .mq-clear-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            height: 30px;
            padding: 0 12px;
            border: none;
            border-radius: 9999px;
            background: transparent;
            color: var(--error-color, #ef5350);
            font-family: inherit;
            font-size: 12px;
            font-weight: 500;
            cursor: pointer;
            flex-shrink: 0;
            transition: background 0.15s ease;
          }
          .mq-clear-btn:hover {
            background: color-mix(in srgb, var(--error-color, #ef5350) 14%, transparent);
          }
          .mq-clear-btn.confirming {
            background: color-mix(in srgb, var(--error-color, #ef5350) 20%, transparent);
          }
          .mq-error {
            font-size: 12px;
            line-height: 1.35;
            padding: 8px 12px;
            border-radius: 10px;
            color: var(--error-color, #ef5350);
            background: color-mix(in srgb, var(--error-color, #ef5350) 14%, transparent);
          }
          ha-sortable { display: block; flex-shrink: 0; }
          .mq-list {
            display: flex;
            flex-direction: column;
            gap: 4px;
            max-height: 260px;
            overflow-y: auto;
            overscroll-behavior: contain;
            padding-right: 2px;
          }
          .mq-list::-webkit-scrollbar { width: 5px; }
          .mq-list::-webkit-scrollbar-track { background: transparent; }
          .mq-list::-webkit-scrollbar-thumb {
            background: var(--divider-color, rgba(150, 150, 150, 0.3));
            border-radius: 9999px;
          }
          .mq-empty {
            text-align: center;
            padding: 16px 8px;
            font-size: 13px;
            color: var(--secondary-text-color);
          }
          .mq-row {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 6px 8px;
            border-radius: 10px;
            background: var(--secondary-background-color);
          }
          .mq-row.current {
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 18%, transparent);
          }
          .mq-row.locked { opacity: 0.72; }
          .mq-index {
            width: 18px;
            font-size: 12px;
            font-variant-numeric: tabular-nums;
            color: var(--secondary-text-color);
            text-align: right;
            flex-shrink: 0;
          }
          .mq-row.current .mq-index,
          .mq-row.current .mq-title {
            color: var(--mq-accent, var(--primary-color));
            font-weight: 600;
          }
          .mq-art {
            width: 32px;
            height: 32px;
            border-radius: 6px;
            object-fit: cover;
            flex-shrink: 0;
          }
          .mq-meta { flex: 1 1 0; min-width: 0; cursor: pointer; }
          .mq-title {
            font-size: 13px;
            font-weight: 500;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .mq-artist {
            font-size: 11px;
            color: var(--secondary-text-color);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .mq-remove, .mq-handle {
            display: flex;
            align-items: center;
            justify-content: center;
            width: 28px;
            height: 28px;
            color: var(--secondary-text-color);
            flex-shrink: 0;
          }
          .mq-remove {
            border: none;
            background: transparent;
            padding: 0;
            cursor: pointer;
          }
          .mq-remove:hover { color: var(--error-color, #db4437); }
          .mq-handle { cursor: grab; touch-action: none; }
          .mq-footer {
            display: flex;
            justify-content: flex-end;
            align-items: center;
            gap: 8px;
            padding-top: 8px;
            border-top: 1px solid var(--divider-color);
          }
          .mq-footer button {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            height: 34px;
            padding: 0 16px;
            border: none;
            border-radius: 9999px;
            font-family: inherit;
            font-size: 13px;
            font-weight: 500;
            cursor: pointer;
          }
          .mq-cancel {
            background: transparent;
            color: var(--mq-accent, var(--primary-color));
          }
          .mq-save {
            background: color-mix(in srgb, var(--mq-accent, var(--primary-color)) 18%, transparent);
            color: var(--mq-accent, var(--primary-color));
          }
          .mq-save:disabled { opacity: 0.45; cursor: default; }
        </style>
        <ha-card>
          <ha-ripple></ha-ripple>
            <div class="mq-player-bar" style="display: none;">
              <span class="mq-player-name"></span>
              <button type="button" class="mq-alt-info-btn" style="display: none;" title="Open linked player details">
                <ha-icon icon="mdi:swap-horizontal" style="--mdc-icon-size: 14px;"></ha-icon>
                <span class="mq-alt-info-label"></span>
              </button>
              <div class="mq-player-nav">
                <button type="button" class="mq-nav-btn mq-prev-player" title="Previous speaker">
                  <ha-icon icon="mdi:chevron-left" style="--mdc-icon-size: 20px;"></ha-icon>
                </button>
                <button type="button" class="mq-nav-btn mq-next-player" title="Next speaker">
                  <ha-icon icon="mdi:chevron-right" style="--mdc-icon-size: 20px;"></ha-icon>
                </button>
              </div>
            </div>         
            <div class="np-hero">
              <div class="np-art-wrap">
                <img class="np-art" alt="" style="display: none;" />
                <ha-state-icon class="np-art-fallback"></ha-state-icon>
              </div>
              <div class="np-meta">
                <div class="np-source">Idle</div>
                <div class="np-title">Nothing Playing</div>
                <div class="np-artist"></div>
                <div class="np-album"></div>
              </div>
            </div>
          <div class="mq-features"></div>
          <div class="mq-section">
            <div class="mq-header">
              <div class="mq-tabs">
                <button type="button" class="mq-tab-btn active" data-tab="queue">
                  <span class="mq-header-title">Up Next</span>
                </button>
                <button type="button" class="mq-tab-btn" data-tab="search">
                  <ha-icon icon="mdi:magnify" style="--mdc-icon-size: 15px;"></ha-icon>
                  Search
                </button>
              </div>
              <div class="mq-header-actions">
                <button class="mq-jump-btn" type="button" style="display: none;" title="Jump to currently playing track">
                  <ha-icon icon="mdi:crosshairs-gps" style="--mdc-icon-size: 14px;"></ha-icon>
                  Current
                </button>
                <button class="mq-clear-btn" type="button">
                  <ha-icon icon="mdi:notification-clear-all" style="--mdc-icon-size: 16px;"></ha-icon>
                  Clear
                </button>
              </div>
            </div>
            <div class="mq-error" style="display: none;"></div>
            <div class="mq-queue-pane">
              <ha-sortable handle-selector=".mq-handle" rollback>
                <div class="mq-list"></div>
              </ha-sortable>
              <div class="mq-footer" style="display: none;">
                <button class="mq-cancel" type="button">Cancel</button>
                <button class="mq-save" type="button">Save</button>
              </div>
            </div>
            <div class="mq-search-pane">
              <div class="mq-search-bar">
                <ha-icon icon="mdi:magnify" style="color: var(--secondary-text-color); --mdc-icon-size: 18px; flex-shrink: 0;"></ha-icon>
                <input class="mq-search-input" type="text" placeholder="Search media..." aria-label="Search media" />
                <button type="button" class="mq-sbar-btn mq-sclear-btn" style="display: none;" title="Clear search">
                  <ha-icon icon="mdi:close" style="--mdc-icon-size: 16px;"></ha-icon>
                </button>
                <button type="button" class="mq-lib-btn active" title="Search owned library only">
                  <ha-icon icon="mdi:bookshelf" style="--mdc-icon-size: 14px;"></ha-icon>
                  Library
                </button>
                <button type="button" class="mq-sbar-btn submit mq-ssubmit-btn" title="Search">
                  <ha-icon icon="mdi:arrow-right" style="--mdc-icon-size: 18px;"></ha-icon>
                </button>
              </div>
              <div class="mq-sres-wrap" style="display: none;">
                <div class="mq-sres-header">
                  <span class="mq-sres-count"></span>
                  <button type="button" class="mq-sres-dismiss" title="Dismiss results">
                    <ha-icon icon="mdi:close" style="--mdc-icon-size: 14px;"></ha-icon>
                    Dismiss
                  </button>
                </div>
                <div class="mq-sres-list"></div>
              </div>
            </div>
          </div>
        </ha-card>
      `;

      this._cardEl = this.shadowRoot.querySelector("ha-card");
      this._playerBarEl = this.shadowRoot.querySelector(".mq-player-bar");
      this._playerNameEl = this.shadowRoot.querySelector(".mq-player-name");
      this._altInfoBtn = this.shadowRoot.querySelector(".mq-alt-info-btn");
      this._altInfoLabelEl = this.shadowRoot.querySelector(".mq-alt-info-label");
      this._altInfoBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (this._oppositeEntityId) {
          this._openMoreInfo(this._oppositeEntityId);
        }
      });
      this.shadowRoot
        .querySelector(".mq-prev-player")
        .addEventListener("click", () => this._cyclePlayer(-1));
      this.shadowRoot
        .querySelector(".mq-next-player")
        .addEventListener("click", () => this._cyclePlayer(1));
      this._artEl = this.shadowRoot.querySelector(".np-art");
      this._fallbackEl = this.shadowRoot.querySelector(".np-art-fallback");
      this._sourceEl = this.shadowRoot.querySelector(".np-source");
      this._titleEl = this.shadowRoot.querySelector(".np-title");
      this._artistEl = this.shadowRoot.querySelector(".np-artist");
      this._albumEl = this.shadowRoot.querySelector(".np-album");
      this._featuresEl = this.shadowRoot.querySelector(".mq-features");
      this._sectionEl = this.shadowRoot.querySelector(".mq-section");
      this._subEl = this.shadowRoot.querySelector(".mq-header-title");
      this._clearBtn = this.shadowRoot.querySelector(".mq-clear-btn");
      this._jumpBtn = this.shadowRoot.querySelector(".mq-jump-btn");  
      this._errorEl = this.shadowRoot.querySelector(".mq-error");
      this._listEl = this.shadowRoot.querySelector(".mq-list");

      this._listEl.addEventListener(
        "scroll",
        () => this._updateJumpBtn(),
        { passive: true }
      );

      this._footerEl = this.shadowRoot.querySelector(".mq-footer");
      this._saveBtn = this.shadowRoot.querySelector(".mq-save");
      this._activeTab = "queue";
      this._searchResults = [];
      try {
        const savedLib = localStorage.getItem("mq-search-library-only");
        this._searchLibraryOnly = savedLib === null ? true : savedLib === "true";
      } catch {
        this._searchLibraryOnly = true;
      }

      this._queuePaneEl = this.shadowRoot.querySelector(".mq-queue-pane");
      this._searchPaneEl = this.shadowRoot.querySelector(".mq-search-pane");
      this._headerActionsEl = this.shadowRoot.querySelector(".mq-header-actions");
      this._searchInputEl = this.shadowRoot.querySelector(".mq-search-input");
      this._searchClearEl = this.shadowRoot.querySelector(".mq-sclear-btn");
      this._searchLibEl = this.shadowRoot.querySelector(".mq-lib-btn");
      this._sresWrapEl = this.shadowRoot.querySelector(".mq-sres-wrap");
      this._sresCountEl = this.shadowRoot.querySelector(".mq-sres-count");
      this._sresListEl = this.shadowRoot.querySelector(".mq-sres-list");

      this._searchLibEl.classList.toggle("active", this._searchLibraryOnly);
      this._searchLibEl.addEventListener("click", (e) => {
        e.stopPropagation();
        this._searchLibraryOnly = !this._searchLibraryOnly;
        this._searchLibEl.classList.toggle("active", this._searchLibraryOnly);
        try {
          localStorage.setItem("mq-search-library-only", String(this._searchLibraryOnly));
        } catch {}
        if (this._searchInputEl.value.trim()) this._runIntegratedSearch();
      });

      this.shadowRoot.querySelectorAll(".mq-tab-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          this._setBottomTab(btn.dataset.tab);
          if (btn.dataset.tab === "search") {
            setTimeout(() => this._searchInputEl?.focus(), 30);
          }
        });
      });

      this._searchInputEl.addEventListener("click", (e) => e.stopPropagation());
      this._searchInputEl.addEventListener("input", (e) => {
        e.stopPropagation();
        this._searchClearEl.style.display = this._searchInputEl.value ? "flex" : "none";
      });
      this._searchInputEl.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") this._runIntegratedSearch();
        if (e.key === "Escape") {
          this._searchInputEl.value = "";
          this._searchClearEl.style.display = "none";
          this._searchResults = [];
          this._renderSearchResults();
        }
      });
      this._searchClearEl.addEventListener("click", (e) => {
        e.stopPropagation();
        this._searchInputEl.value = "";
        this._searchClearEl.style.display = "none";
        this._searchResults = [];
        this._renderSearchResults();
      });
      this.shadowRoot.querySelector(".mq-ssubmit-btn").addEventListener("click", (e) => {
        e.stopPropagation();
        this._runIntegratedSearch();
      });
      this.shadowRoot.querySelector(".mq-sres-dismiss").addEventListener("click", (e) => {
        e.stopPropagation();
        this._searchResults = [];
        this._renderSearchResults();
      });

      this._jumpBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const currentRow = this._listEl?.querySelector(".mq-row.current");
        if (currentRow) {
          currentRow.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      });

      this._cardEl.addEventListener("click", (e) => {
        const path = e.composedPath();
        if (
          path.includes(this._playerBarEl) ||
          path.includes(this._featuresEl) ||
          path.includes(this._sectionEl)
        ) {
          return;
        }
        e.stopPropagation();
        this._openMoreInfo();
      });
      this._cardEl.addEventListener(
        "hass-more-info",
        (e) => {
          const target =
            this._pendingMoreInfoTarget ||
            this._activeFallbackProvider?.playerId ||
            this._resolvedEntityId || this._getActiveEntityId();
          this._pendingMoreInfoTarget = null;
          if (target && e.detail?.entityId !== target) {
            e.stopPropagation();
            this.dispatchEvent(
              new CustomEvent("hass-more-info", {
                detail: { entityId: target },
                bubbles: true,
                composed: true,
              })
            );
          }
        },
        { capture: true }
      );

      const ripple = this._cardEl.querySelector("ha-ripple");
      if (ripple) {
        this._cardEl.addEventListener(
          "pointerdown",
          (e) => {
            const hasTapAction =
              (this._config?.tap_action?.action || "more-info") !== "none";
            const path = e.composedPath();
            const inInteractiveZone =
              path.includes(this._playerBarEl) ||
              path.includes(this._featuresEl) ||
              path.includes(this._sectionEl);
            ripple.disabled = !hasTapAction || inInteractiveZone;
          },
          { capture: true }
        );
      }

      const artWrapEl = this.shadowRoot.querySelector(".np-art-wrap");
      this._artEl.addEventListener("load", () => {
        const w = this._artEl.naturalWidth || 1;
        const h = this._artEl.naturalHeight || 1;
        const ratio = w / h;
        artWrapEl.classList.toggle("portrait", ratio < 0.82);
        artWrapEl.classList.toggle("landscape", ratio > 1.25);
        this._artEl.style.display = "block";
        this._fallbackEl.style.display = "none";
      });
      this._artEl.addEventListener("error", () => {
        artWrapEl.classList.remove("portrait", "landscape");
        this._artEl.style.display = "none";
        this._fallbackEl.style.display = "flex";
        const activeState = this._hass?.states[this._resolvedEntityId || this._getActiveEntityId()];
        const proxyUrl = this._buildProxyArtUrl(activeState, this._lastArt);
        if (!this._triedProxy && proxyUrl && this._artEl.src !== new URL(proxyUrl, window.location.origin).href) {
          this._triedProxy = true;
          this._artEl.src = proxyUrl;
        }
      });
      this._clearBtn.addEventListener("click", () => this._clearQueue());
      this.shadowRoot
        .querySelector("ha-sortable")
        .addEventListener("item-moved", (e) => this._handleItemMoved(e));
      this.shadowRoot
        .querySelector(".mq-cancel")
        .addEventListener("click", () => this._cancelEdits());
      this._saveBtn.addEventListener("click", () => this._saveEdits());
    }

    const allEntities = getConfiguredEntities(this._config);
    const hasMultiple = allEntities.length > 1;
    const showPlayerBar = hasMultiple || Boolean(this._oppositeEntityId);
    this._playerBarEl.style.display = showPlayerBar ? "flex" : "none";
    this.shadowRoot.querySelector(".mq-player-nav").style.display = hasMultiple ? "flex" : "none";
    if (showPlayerBar) {
      this._playerNameEl.textContent =
        primaryStateObj?.attributes?.friendly_name || attrs.friendly_name || primaryEntityId;
    }

    this._fallbackEl.hass = this._hass;
    this._fallbackEl.stateObj = stateObj;
    this._sourceEl.textContent = isRadio
      ? "Live Radio"
      : isPlaying
      ? "Now Playing"
      : isPaused
      ? "Paused"
      : attrs.friendly_name || "Idle";
    this._titleEl.textContent = title;
    this._artistEl.textContent = artist;
    this._albumEl.textContent = album;
    this._albumEl.style.display = album ? "block" : "none";

    const isVertical = this._config.layout === "vertical";
    this.shadowRoot.querySelector(".np-hero").classList.toggle("vertical", isVertical);

    const hasTapAction = (this._config?.tap_action?.action || "more-info") !== "none";
    const heroEl = this.shadowRoot.querySelector(".np-hero");
    heroEl.classList.toggle("vertical", isVertical);
    heroEl.classList.toggle("no-action", !hasTapAction);
    const rippleEl = heroEl.querySelector("ha-ripple");
    if (rippleEl) rippleEl.disabled = !hasTapAction;

    if (artUrl && isLoaded) {
      if (this._lastArt !== artUrl || this._lastColorSetting !== accentMode) {
        this._lastArt = artUrl;
        this._lastColorSetting = accentMode;
        this._triedProxy = false;
        this._artEl.style.display = "none";
        this._fallbackEl.style.display = "flex";
        this._artEl.src = artUrl;
        if (this._artEl.complete && this._artEl.naturalWidth > 0) {
          this._artEl.style.display = "block";
          this._fallbackEl.style.display = "none";
        }
        this._extractedAccent = null;

        if (useAlbumArt) {
          extractAlbumAccent(artUrl, isDark).then((extracted) => {
            const currentSetting = this._config.color || "auto";
            if (
              this._lastArt === artUrl &&
              currentSetting === accentMode &&
              extracted
            ) {
              this._extractedAccent = extracted;
              this._cardEl.style.setProperty("--mq-accent", extracted);
              this._syncSeekAccent(extracted);
            }
          });
        }
      }
    } else {
      this._lastArt = "";
      this._triedProxy = false;
      this._extractedAccent = null;
      this.shadowRoot.querySelector(".np-art-wrap")?.classList.remove("portrait", "landscape");
      this._artEl.style.display = "none";
      this._fallbackEl.style.display = "flex";
    }

    const activeAccent =
      (useAlbumArt ? this._extractedAccent : null) || fallbackAccent;
    this._cardEl.style.setProperty("--mq-accent", activeAccent);

    const isFeishin = isFeishinPlayer(stateObj);
    const activeFeatures = (
      Array.isArray(this._config.features) ? this._config.features : []
    ).filter((f) => isFeishin || !f?.type?.startsWith("custom:feishin-"));

    const featSig = JSON.stringify({
      activeFeatures,
      ready: Boolean(this._helpersReady),
    });
    if (this._lastFeatSig !== featSig) {
      this._lastFeatSig = featSig;
      this._featuresEl.innerHTML = "";
      this._featureEls = activeFeatures.map((cfg) => {
        const el = this._createFeatureElement(cfg);
        this._featuresEl.appendChild(el);
        return el;
      });
    }

    const context = { entity_id: activeEntityId };
    (this._featureEls || []).forEach((el) => {
      el.cardConfig = this._config;
      el.context = context;
      el.stateObj = stateObj;
      el.hass = this._hass;
      this._syncFeatureVisibility(el);
    });
    this._syncSeekAccent(activeAccent);

    if (this._searchInputEl) {
      this._searchInputEl.placeholder = isMusicAssistantPlayer(stateObj)
        ? "Search Music Assistant..."
        : isFeishinPlayer(stateObj)
        ? "Search Feishin..."
        : `Search ${attrs.friendly_name || "media"}...`;
    }
    if (this._searchLibEl) {
      this._searchLibEl.style.display = isMusicAssistantPlayer(stateObj) ? "inline-flex" : "none";
    }

    this._refreshQueue(stateObj);
  }

  _syncFeatureVisibility(el) {
    if (!el) return;
    const cfg = el._mqConfig;
    const isCustomPlayback =
      cfg?.type === "media-player-playback" && Array.isArray(cfg.controls);

    const checkButtons = async () => {
      if (el.updateComplete) {
        await el.updateComplete;
      }
      if (!el.shadowRoot) return;

      if (isCustomPlayback) {
        const btnCount = el.shadowRoot.querySelectorAll(
          "ha-control-button, button, [role='button']"
        ).length;

        if (btnCount === 0 && !el._mqUsingFallbackControls) {
          el._mqUsingFallbackControls = true;
          const { controls, ...fallbackCfg } = cfg;
          if (typeof el.setConfig === "function") {
            el.setConfig(fallbackCfg);
          }
          return;
        }

        el.style.display = btnCount > 0 ? "" : "none";
        return;
      }

      el.style.display = "";
      const hasHeight = el.getBoundingClientRect().height > 0;
      el.style.display = hasHeight ? "" : "none";
    };

    if (isCustomPlayback && el._mqUsingFallbackControls) {
      el._mqUsingFallbackControls = false;
      if (typeof el.setConfig === "function") {
        el.setConfig(cfg);
      }
    }

    checkButtons();

    if (el.shadowRoot && !el._mqObserver) {
      el._mqObserver = new MutationObserver(() => checkButtons());
      el._mqObserver.observe(el.shadowRoot, { childList: true, subtree: true });
    }
  }

  _syncSeekAccent(color) {
    (this._featureEls || []).forEach((el) => {
      const tag = el.tagName?.toLowerCase();
      if (tag === "media-queue-seek-feature" || tag === "media-queue-search-feature" || tag === "feishin-rating-favorite-feature") {
        el.style.setProperty("--mq-accent", color);
      }
    });
  }

  _updateJumpBtn() {
    if (!this._jumpBtn || !this._listEl) return;
    if (this._stagedItems) {
      this._jumpBtn.style.display = "none";
      return;
    }
    const currentRow = this._listEl.querySelector(".mq-row.current");
    if (!currentRow || this._listEl.scrollHeight <= this._listEl.clientHeight + 4) {
      this._jumpBtn.style.display = "none";
      return;
    }
    const listRect = this._listEl.getBoundingClientRect();
    const rowRect = currentRow.getBoundingClientRect();
    const isOffscreen =
      rowRect.bottom < listRect.top + 8 || rowRect.top > listRect.bottom - 8;
    this._jumpBtn.style.display = isOffscreen ? "inline-flex" : "none";
  }

  _setBottomTab(tab) {
    this._activeTab = tab === "search" ? "search" : "queue";
    this.shadowRoot?.querySelectorAll(".mq-tab-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === this._activeTab);
    });
    if (this._queuePaneEl) {
      this._queuePaneEl.style.display = this._activeTab === "queue" ? "block" : "none";
    }
    if (this._searchPaneEl) {
      this._searchPaneEl.style.display = this._activeTab === "search" ? "flex" : "none";
    }
    if (this._headerActionsEl) {
      this._headerActionsEl.style.display = this._activeTab === "queue" ? "flex" : "none";
    }
  }

  async _runIntegratedSearch() {
    if (!this._hass || !this._searchInputEl) return;
    const query = this._searchInputEl.value.trim();
    if (!query) return;
    const stateObj = this._hass.states[this._resolvedEntityId || this._getActiveEntityId()];
    if (!stateObj) return;

    this._sresWrapEl.style.display = "block";
    this._sresCountEl.textContent = "Searching...";
    this._sresListEl.innerHTML = "";

    try {
      this._searchResults = await searchMediaForPlayer(this._hass, stateObj, query, {
        libraryOnly: this._searchLibraryOnly,
        cardConfig: this._config,
      });
      this._renderSearchResults(query);
    } catch (err) {
      this._searchResults = [];
      this._sresCountEl.textContent = err?.message || "Search failed.";
    }
  }

  async _triggerSearchResult(item, mode) {
    const stateObj = this._hass?.states[this._resolvedEntityId || this._getActiveEntityId()];
    if (!stateObj || !item) return;
    const playerId = stateObj.entity_id;

    try {
      if (item.backend === "music_assistant") {
        await this._hass.callService("music_assistant", "play_media", {
          entity_id: playerId,
          media_id: item.id,
          media_type: item.mediaType,
          enqueue: mode === "now" ? "replace" : "add",
        });
      } else if (item.backend === "feishin") {
        await this._hass.callService("feishin", "play_media", {
          entity_id: playerId,
          media_type: item.mediaType,
          media_id: item.id,
          play_type: mode === "now" ? "now" : "last",
        });
      } else {
        await this._hass.callService("media_player", "play_media", {
          entity_id: playerId,
          media_content_id: item.id,
          media_content_type: item.mediaType,
          ...(mode === "queue" ? { enqueue: "add" } : {}),
        });
      }
      this._lastQueueFetchSig = null;
      setTimeout(() => this._refreshQueue(stateObj), CARD_TUNING.queueSettleDelayMs);
    } catch (err) {
      this._showError(err?.message || "Unable to start playback.");
    }
  }

  _renderSearchResults(lastQuery = "") {
    if (!this._sresWrapEl) return;
    const items = Array.isArray(this._searchResults) ? this._searchResults : [];
    if (!items.length && !lastQuery) {
      this._sresWrapEl.style.display = "none";
      this._sresListEl.innerHTML = "";
      return;
    }
    this._sresWrapEl.style.display = "block";
    this._sresCountEl.textContent = items.length
      ? `${items.length} result${items.length === 1 ? "" : "s"}`
      : `No results for "${lastQuery}"`;
    this._sresListEl.innerHTML = "";

    items.forEach((item) => {
      const row = document.createElement("div");
      row.className = "mq-sres-row";
      const icon = getMediaIconForType(item.mediaType);
      const artHtml = item.art
        ? `<div class="mq-sres-art-wrap">
             <img class="mq-sres-art" src="${item.art}" loading="lazy" decoding="async" alt="" />
             <ha-icon class="mq-sres-fallback" icon="${icon}" style="display: none;"></ha-icon>
           </div>`
        : `<div class="mq-sres-art-wrap"><ha-icon class="mq-sres-fallback" icon="${icon}"></ha-icon></div>`;
      const badgeHtml = item.badge ? `<span class="mq-sres-badge">${item.badge}</span>` : "";

      row.innerHTML = `
        ${artHtml}
        <div class="mq-sres-meta">
          <div class="mq-sres-title">${item.title}</div>
          <div class="mq-sres-sub-row">
            ${badgeHtml}
            <span class="mq-sres-sub">${item.subtitle || ""}</span>
          </div>
        </div>
        <button type="button" class="mq-sres-act play-now" title="Play now">
          <ha-icon icon="mdi:play" style="--mdc-icon-size: 18px;"></ha-icon>
        </button>
        <button type="button" class="mq-sres-act add-queue" title="Add to queue">
          <ha-icon icon="mdi:playlist-plus" style="--mdc-icon-size: 18px;"></ha-icon>
        </button>
      `;
      const img = row.querySelector(".mq-sres-art");
      if (img) {
        img.addEventListener("error", () => {
          img.style.display = "none";
          const fb = row.querySelector(".mq-sres-fallback");
          if (fb) fb.style.display = "flex";
        });
      }
      row.querySelector(".mq-sres-meta").addEventListener("click", (e) => {
        e.stopPropagation();
        this._triggerSearchResult(item, "now");
      });
      row.querySelector(".play-now").addEventListener("click", (e) => {
        e.stopPropagation();
        this._triggerSearchResult(item, "now");
      });
      row.querySelector(".add-queue").addEventListener("click", (e) => {
        e.stopPropagation();
        this._triggerSearchResult(item, "queue");
      });
      this._sresListEl.appendChild(row);
    });
  }

  _renderList(supportsQueue) {
    if (!this._sectionEl) return;
    const queueTabBtn = this.shadowRoot.querySelector('.mq-tab-btn[data-tab="queue"]');
    if (queueTabBtn) {
      queueTabBtn.style.display = supportsQueue ? "inline-flex" : "none";
    }
    this._sectionEl.style.display = "flex";
    if (!supportsQueue) {
      if (this._activeTab !== "search") this._setBottomTab("search");
      return;
    }

    const isEditing = Boolean(this._stagedItems);
    const items = this._stagedItems || this._serverItems || [];
    const totalLen = this._queueTotal || items.length;
    const canEdit = this._canEdit !== false;

    const sectionTitle = this._config.name || "Up Next";
    this._subEl.textContent =
      totalLen > 0 ? `${sectionTitle} (${totalLen})` : sectionTitle;
    this._clearBtn.style.display = items.length > 0 ? "inline-flex" : "none";
    this._footerEl.style.display = isEditing ? "flex" : "none";
    this._saveBtn.disabled = Boolean(this._saving);
    this._saveBtn.textContent = this._saving ? "Saving..." : "Save";

    const signature = JSON.stringify({
      items,
      isEditing,
      saving: this._saving,
      sectionTitle,
      canEdit,
    });
    if (signature === this._lastSignature) return;
    this._lastSignature = signature;

    this._listEl.innerHTML = "";
    if (items.length === 0) {
      this._listEl.innerHTML = `<div class="mq-empty">Queue is empty</div>`;
      return;
    }

    items.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "mq-row";
      if (!isEditing && item.isCurrent) {
        row.classList.add("current");
      } else if (item.locked) {
        row.classList.add("locked");
      }

      const rowEditable = canEdit && !item.locked;
      const handleHtml =
        rowEditable && this._canReorder !== false
          ? `<div class="mq-handle" title="Drag to reorder">
               <ha-icon icon="mdi:drag-horizontal-variant" style="--mdc-icon-size: 20px;"></ha-icon>
             </div>`
          : "";
      const editHtml = rowEditable
        ? `
          <button class="mq-remove" type="button" title="Remove from queue">
            <ha-icon icon="mdi:close" style="--mdc-icon-size: 16px;"></ha-icon>
          </button>
          ${handleHtml}
        `
        : "";

      const artHtml = item.art
        ? `<img class="mq-art" src="${item.art}" loading="lazy" decoding="async" onerror="this.style.display='none'" alt="" />`
        : "";

      row.innerHTML = `
        <span class="mq-index">${item.queueNumber ?? idx + 1}</span>
        ${artHtml}
        <div class="mq-meta" title="Play track">
          <div class="mq-title">${item.title}</div>
          <div class="mq-artist">${item.artist}</div>
        </div>
        ${editHtml}
      `;

      row.querySelector(".mq-meta").addEventListener("click", () => {
        if (!isEditing) {
          this._playTrack(item);
        }
      });

      row.querySelector(".mq-remove")?.addEventListener("click", () => {
        if (!this._stagedItems) {
          this._stagedItems = [...(this._serverItems || [])];
          this._removedUids = new Set();
        }
        const [removed] = this._stagedItems.splice(idx, 1);
        if (removed?.uid) {
          this._removedUids.add(removed.uid);
        }
        this._renderList(true);
      });

      this._listEl.appendChild(row);
    });

    if (!isEditing) {
      const currentRow = this._listEl.querySelector(".mq-row.current");
      const currentUid = items.find((i) => i.isCurrent)?.uid || null;
      if (currentRow && this._lastScrolledUid !== currentUid) {
        this._lastScrolledUid = currentUid;
        currentRow.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }
    requestAnimationFrame(() => this._updateJumpBtn());
  }
}

const AVAILABLE_FEATURES = [
  { value: "media-player-playback", label: "Playback Controls (Prev / Play / Next)" },
  { value: "media-player-volume-slider", label: "Volume Slider" },
  { value: "media-player-volume-buttons", label: "Volume Buttons" },
  { value: "custom:media-queue-seek-feature", label: "Universal Seek Bar" },
  { value: "custom:feishin-rating-favorite-feature", label: "Feishin Rating & Favourite" },
  { value: "custom:feishin-playlist-feature", label: "Feishin Playlist Selector" },
  { value: "custom:feishin-search-feature", label: "Feishin Search & Queue" },
];

const COLOR_CHOICES = [
  { value: "auto", label: "Auto (Album → Player → Theme)", icon: "mdi:auto-fix", helper: "Extracts accent colour from the album cover, falling back to player or theme." },
  { value: "album", label: "Album Cover", icon: "mdi:album", helper: "Extracts accent colour from the playing album cover." },
  { value: "player", label: "Player Accent (e.g. Feishin)", icon: "mdi:palette-outline", helper: "Uses the player integration's reported accent colour when available." },
  { value: "primary", label: "Home Assistant Theme", dot: "var(--primary-color, #03a9f4)", helper: "Matches your active Home Assistant theme primary colour." },
];

const TAP_ACTIONS = [
  { value: "more-info", label: "More info" },
  { value: "toggle", label: "Play / Pause (Toggle)" },
  { value: "none", label: "Nothing" },
];

const getFeatureElementClass = (type) => {
  if (!type) return null;
  const tag = type.startsWith("custom:")
    ? type.slice(7)
    : `hui-${type}-card-feature`;
  return customElements.get(tag) || null;
};

const isFeatureConfigurable = (type) => {
  const cls = getFeatureElementClass(type);
  if (!cls) return false;
  return (
    typeof cls.getConfigElement === "function" ||
    typeof cls.getConfigForm === "function"
  );
};

class MediaQueueCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = { ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._entityForm) this._entityForm.hass = hass;
    if (this._nameForm) this._nameForm.hass = hass;
    if (this._interactionsForm) this._interactionsForm.hass = hass;
    if (this._addFeatureForm) this._addFeatureForm.hass = hass;
    if (this._maForm) this._maForm.hass = hass;
  }

  _emitConfig(newConfig) {
    this._config = newConfig;
    this.dispatchEvent(
      new CustomEvent("config-changed", {
        detail: { config: newConfig },
        bubbles: true,
        composed: true,
      })
    );
  }

  _getFeatureLabel(type) {
    return AVAILABLE_FEATURES.find((f) => f.value === type)?.label || type;
  }

  disconnectedCallback() {
    this._setDialogTabsVisible(true);
  }

  _setDialogTabsVisible(visible) {
    let node = this.getRootNode()?.host;
    while (node) {
      const tabBar = node.shadowRoot?.querySelector(
        "ha-tab-group, [role='tablist'], mwc-tab-bar"
      );
      if (tabBar) {
        tabBar.style.display = visible ? "" : "none";
        break;
      }
      node = node.getRootNode()?.host;
    }
  }

  _renderColorOptions() {
    const list = this.shadowRoot?.querySelector(".color-menu-list");
    if (!list) return;
    const current = this._config?.color || "auto";

    list.innerHTML = "";
    COLOR_CHOICES.forEach((choice) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "color-option";
      if (choice.value === current) btn.classList.add("selected");

      const swatchHtml = choice.dot
        ? `<span class="color-dot" style="background: ${choice.dot};"></span>`
        : `<ha-icon class="color-icon" icon="${choice.icon}"></ha-icon>`;

      btn.innerHTML = `${swatchHtml}<span class="color-label">${choice.label}</span>`;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const next = { ...this._config };
        if (choice.value === "auto") {
          delete next.color;
        } else {
          next.color = choice.value;
        }
        this._colorMenuOpen = false;
        this._emitConfig(next);
        this._render();
      });
      list.appendChild(btn);
    });
  }

  _render() {
    if (!this.shadowRoot) {
      this._colorMenuOpen = false;
      this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `
        <style>
          :host {
            display: flex;
            flex-direction: column;
            gap: 16px;
          }
          .main-editor {
            display: flex;
            flex-direction: column;
            gap: 16px;
          }
          .sub-header {
            display: flex;
            align-items: center;
            gap: 8px;
            padding-bottom: 12px;
            margin-bottom: 14px;
            border-bottom: 1px solid var(--divider-color, rgba(255, 255, 255, 0.14));
            font-size: 16px;
            font-weight: 500;
            color: var(--primary-text-color);
          }
          .sub-header-title {
            flex: 1;
          }
          .sub-back-btn,
          .sub-code-btn {
            border: none;
            background: transparent;
            color: var(--primary-text-color);
            cursor: pointer;
            padding: 6px;
            display: flex;
            align-items: center;
            justify-content: center;
            border-radius: 50%;
          }
          .sub-back-btn:hover,
          .sub-code-btn:hover {
            background: rgba(150, 150, 150, 0.14);
          }
          ha-expansion-panel {
            --expansion-panel-summary-padding: 0 16px;
            --expansion-panel-content-padding: 0;
            border-radius: 12px;
          }
          ha-expansion-panel[expanded] {
            --expansion-panel-content-padding: 12px 16px 16px;
            overflow: visible;
          }
          .panel-header {
            display: flex;
            align-items: center;
            gap: 12px;
            font-size: 14px;
            font-weight: 500;
            color: var(--primary-text-color);
          }
          .panel-header ha-icon {
            color: var(--secondary-text-color);
          }
          .appearance-stack {
            display: flex;
            flex-direction: column;
            gap: 12px;
          }
          .color-trigger {
            width: 100%;
            display: flex;
            align-items: center;
            gap: 12px;
            padding: 10px 14px;
            border-radius: 8px;
            border: 1px solid var(--divider-color, rgba(255, 255, 255, 0.16));
            background: var(--secondary-background-color);
            color: var(--primary-text-color);
            font-family: inherit;
            cursor: pointer;
            text-align: left;
            box-sizing: border-box;
          }
          .color-trigger:hover {
            border-color: var(--primary-text-color);
          }
          .color-trigger-meta {
            flex: 1;
            min-width: 0;
            display: flex;
            flex-direction: column;
            gap: 1px;
          }
          .color-trigger-caption {
            font-size: 11px;
            color: var(--secondary-text-color);
          }
          .color-trigger-value {
            font-size: 14px;
            font-weight: 500;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .color-control {
            position: relative;
          }
          .color-dot {
            width: 20px;
            height: 20px;
            border-radius: 50%;
            flex-shrink: 0;
          }
          .color-icon {
            width: 20px;
            height: 20px;
            color: var(--secondary-text-color);
            flex-shrink: 0;
            --mdc-icon-size: 20px;
          }
          .color-trigger.open {
            border-radius: 8px 8px 0 0;
            border-bottom-color: transparent;
          }
          .color-menu {
            position: absolute;
            top: 100%;
            left: 0;
            right: 0;
            z-index: 100;
            border-radius: 0 0 12px 12px;
            border: 1px solid var(--divider-color, rgba(255, 255, 255, 0.14));
            background: var(--card-background-color, #1c1c1c);
            box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
            overflow: hidden;
          }
          .color-menu-list {
            display: flex;
            flex-direction: column;
            padding: 4px 0;
          }
          .color-option {
            display: flex;
            align-items: center;
            gap: 12px;
            padding: 9px 14px;
            border: none;
            background: transparent;
            color: var(--primary-text-color);
            font-family: inherit;
            font-size: 14px;
            cursor: pointer;
            text-align: left;
          }
          .color-option:hover {
            background: rgba(150, 150, 150, 0.12);
          }
          .color-option.selected {
            background: color-mix(in srgb, var(--primary-color) 18%, transparent);
            font-weight: 600;
          }
          .color-helper {
            font-size: 12px;
            line-height: 1.35;
            color: var(--secondary-text-color);
            padding: 4px 4px 0;
          }
          .layout-section {
            display: flex;
            flex-direction: column;
            gap: 8px;
          }
          .layout-heading {
            font-size: 13px;
            font-weight: 500;
            color: var(--primary-text-color);
          }
          .layout-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 10px;
          }
          .layout-card {
            display: flex;
            flex-direction: column;
            gap: 10px;
            padding: 12px;
            border-radius: 12px;
            border: 1px solid var(--divider-color, rgba(255, 255, 255, 0.16));
            background: var(--secondary-background-color);
            color: var(--primary-text-color);
            font-family: inherit;
            cursor: pointer;
            text-align: left;
          }
          .layout-card.selected {
            border-color: var(--primary-color);
            background: color-mix(in srgb, var(--primary-color) 14%, var(--secondary-background-color));
          }
          .layout-card-top {
            display: flex;
            align-items: center;
            gap: 8px;
            font-size: 13px;
            font-weight: 500;
          }
          .layout-radio {
            width: 16px;
            height: 16px;
            border-radius: 50%;
            border: 2px solid var(--secondary-text-color);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            box-sizing: border-box;
            flex-shrink: 0;
          }
          .layout-card.selected .layout-radio {
            border-color: var(--primary-color);
          }
          .layout-card.selected .layout-radio::after {
            content: "";
            width: 8px;
            height: 8px;
            border-radius: 50%;
            background: var(--primary-color);
          }
          .layout-diagram {
            height: 54px;
            border-radius: 8px;
            background: rgba(0, 0, 0, 0.24);
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            padding: 8px;
            box-sizing: border-box;
          }
          .layout-diagram.vertical {
            flex-direction: column;
            gap: 5px;
          }
          .diag-art {
            width: 22px;
            height: 22px;
            border-radius: 5px;
            background: var(--secondary-text-color);
            opacity: 0.75;
            flex-shrink: 0;
          }
          .diag-lines {
            display: flex;
            flex-direction: column;
            gap: 4px;
            width: 44px;
          }
          .layout-diagram.vertical .diag-lines {
            align-items: center;
          }
          .diag-line {
            height: 4px;
            border-radius: 2px;
            background: var(--secondary-text-color);
            opacity: 0.65;
            width: 100%;
          }
          .diag-line.short {
            width: 65%;
            opacity: 0.45;
          }
          .diag-bar.half {
            width: 42%;
            height: 14px;
          }
          .feature-list {
            display: flex;
            flex-direction: column;
            gap: 8px;
            margin-bottom: 12px;
          }
          .feature-row {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 6px 10px;
            border-radius: 10px;
            background: var(--secondary-background-color);
          }
          .drag-handle {
            cursor: grab;
            color: var(--secondary-text-color);
            display: flex;
            align-items: center;
            touch-action: none;
          }
          .feature-name {
            flex: 1;
            font-size: 13px;
            font-weight: 500;
            color: var(--primary-text-color);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .edit-btn,
          .remove-btn {
            border: none;
            background: transparent;
            color: var(--secondary-text-color);
            cursor: pointer;
            padding: 4px;
            display: flex;
            align-items: center;
            border-radius: 50%;
          }
          .remove-btn:hover {
            color: var(--error-color, #db4437);
            background: rgba(219, 68, 55, 0.12);
          }
          .edit-btn:hover {
            color: var(--primary-color);
            background: color-mix(in srgb, var(--primary-color) 14%, transparent);
          }
          .linked-stack {
            display: flex;
            flex-direction: column;
            gap: 12px;
          }
          .linked-helper {
            font-size: 12px;
            line-height: 1.35;
            color: var(--secondary-text-color);
          }
          .linked-list {
            display: flex;
            flex-direction: column;
            gap: 16px;
          }
        </style>      
        <div class="main-editor">
        <ha-expansion-panel outlined>
          <div slot="header" class="panel-header">
            <ha-icon icon="mdi:palette"></ha-icon>
            <span>Appearance</span>
          </div>
          <div class="appearance-stack">
            <div class="name-slot"></div>
            <div class="color-picker-wrap">
              <div class="color-control">
                <button type="button" class="color-trigger">
                  <span class="trigger-swatch"></span>
                  <div class="color-trigger-meta">
                    <span class="color-trigger-caption">Colour</span>
                    <span class="color-trigger-value">Auto (Album → Player → Theme)</span>
                  </div>
                  <ha-icon icon="mdi:menu-down" style="color: var(--secondary-text-color);"></ha-icon>
                </button>
                <div class="color-menu" style="display: none;">
                  <div class="color-menu-list"></div>
                </div>
              </div>
              <div class="color-helper"></div>
            </div>
            <div class="layout-section">
              <div class="layout-heading">Content layout</div>
              <div class="layout-grid">
                <button type="button" class="layout-card" data-layout="horizontal">
                  <div class="layout-card-top">
                    <span class="layout-radio"></span>
                    <span>Horizontal</span>
                  </div>
                  <div class="layout-diagram">
                    <div class="diag-art"></div>
                    <div class="diag-lines">
                      <div class="diag-line"></div>
                      <div class="diag-line short"></div>
                    </div>
                  </div>
                </button>
                <button type="button" class="layout-card" data-layout="vertical">
                  <div class="layout-card-top">
                    <span class="layout-radio"></span>
                    <span>Vertical</span>
                  </div>
                  <div class="layout-diagram vertical">
                    <div class="diag-art"></div>
                    <div class="diag-lines">
                      <div class="diag-line"></div>
                      <div class="diag-line short"></div>
                    </div>
                  </div>
                </button>
              </div>
            </div>
          </div>
        </ha-expansion-panel>
        <ha-expansion-panel outlined>
          <div slot="header" class="panel-header">
            <ha-icon icon="mdi:gesture-tap"></ha-icon>
            <span>Interactions</span>
          </div>
          <div class="interactions-slot"></div>
        </ha-expansion-panel>
        <ha-expansion-panel outlined>
          <div slot="header" class="panel-header">
            <ha-icon icon="mdi:list-box"></ha-icon>
            <span>Features</span>
          </div>
          <div class="features-slot">
            <div class="native-features-slot"></div>
            <div class="fallback-features-slot">
              <ha-sortable handle-selector=".drag-handle">
                <div class="feature-list"></div>
              </ha-sortable>
              <div class="add-feature-slot"></div>
            </div>
          </div>
        </ha-expansion-panel>
        <ha-expansion-panel outlined class="ma-panel" style="display: none;">
          <div slot="header" class="panel-header">
            <ha-icon icon="mdi:music-box-multiple"></ha-icon>
            <span>Music Assistant (Optional)</span>
          </div>
          <div class="ma-slot"></div>
        </ha-expansion-panel>
        <ha-expansion-panel outlined class="linked-panel" style="display: none;">
          <div slot="header" class="panel-header">
            <ha-icon icon="mdi:link-variant"></ha-icon>
            <span>Linked Players (Optional)</span>
          </div>
          <div class="linked-stack">
            <div class="linked-helper">
              Pair a speaker with its sibling entity (e.g. Music Assistant ↔ Sonos) for instant queue fallback and one-tap switching.
            </div>
            <div class="linked-list"></div>
          </div>
        </ha-expansion-panel>
        </div>
        <div class="sub-editor-slot" style="display: none;"></div>
      `;

      // 1. Speakers / Players Picker
      this._entityForm = document.createElement("ha-form");
      this._entityForm.schema = [
        {
          name: "entities",
          required: true,
          selector: { entity: { domain: "media_player", multiple: true } },
        },
      ];
      this._entityForm.computeLabel = () => "Speakers / Players";
      this._entityForm.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        const selected = Array.isArray(ev.detail.value?.entities)
          ? ev.detail.value.entities
          : [];
        const next = { ...this._config };
        if (selected.length <= 1) {
          delete next.entities;
          if (selected[0]) {
            next.entity = selected[0];
          } else {
            delete next.entity;
          }
        } else {
          next.entities = selected;
          next.entity = selected[0];
        }
        this._emitConfig(next);
      });

      const mainEl = this.shadowRoot.querySelector(".main-editor");
      mainEl.insertBefore(this._entityForm, mainEl.firstChild);

      // 2. Queue Section Title Form
      this._nameForm = document.createElement("ha-form");
      this._nameForm.schema = [{ name: "name", selector: { text: {} } }];
      this._nameForm.computeLabel = () => "Queue Section Title (Optional)";
      this._nameForm.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        const next = { ...this._config, ...ev.detail.value };
        if (!next.name) delete next.name;
        this._emitConfig(next);
      });
      this.shadowRoot.querySelector(".name-slot").appendChild(this._nameForm);

      // 3. Colour Swatch Dropdown Events
      const triggerBtn = this.shadowRoot.querySelector(".color-trigger");
      triggerBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this._colorMenuOpen = !this._colorMenuOpen;
        this._render();
      });

      this.shadowRoot.addEventListener("click", () => {
        if (this._colorMenuOpen) {
          this._colorMenuOpen = false;
          this._render();
        }
      });

      // Content Layout Selector Cards
      this.shadowRoot.querySelectorAll(".layout-card[data-layout]").forEach((cardBtn) => {
        cardBtn.addEventListener("click", () => {
          const chosen = cardBtn.dataset.layout;
          const next = { ...this._config };
          if (chosen === "horizontal") {
            delete next.layout;
          } else {
            next.layout = chosen;
          }
          this._emitConfig(next);
          this._render();
        });
      });

      // Interactions Panel Form
      this._interactionsForm = document.createElement("ha-form");
      this._interactionsForm.schema = [
        {
          name: "tap_action",
          selector: {
            select: { mode: "dropdown", options: TAP_ACTIONS },
          },
        },
      ];
      this._interactionsForm.computeLabel = () => "Tap behaviour (Now Playing)";
      this._interactionsForm.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        const action = ev.detail.value?.tap_action || "more-info";
        const next = { ...this._config };
        if (action === "more-info") {
          delete next.tap_action;
        } else {
          next.tap_action = { action };
        }
        this._emitConfig(next);
      });
      this.shadowRoot.querySelector(".interactions-slot").appendChild(this._interactionsForm);

      // 4. Drag-and-drop reorder listener
      this.shadowRoot
        .querySelector("ha-sortable")
        .addEventListener("item-moved", (ev) => {
          ev.stopPropagation();
          const { oldIndex, newIndex } = ev.detail;
          const features = [...(this._config?.features || [])];
          const [moved] = features.splice(oldIndex, 1);
          features.splice(newIndex, 0, moved);
          this._emitConfig({ ...this._config, features });
        });
      
      // 5. "+ Add feature" dropdown
      this._addFeatureForm = document.createElement("ha-form");
      this._maForm = document.createElement("ha-form");
      this._maForm.schema = [
        { name: "ma_url", selector: { text: { type: "url" } } },
        { name: "ma_token", selector: { text: { type: "password" } } },
      ];
      this._maForm.computeLabel = (s) =>
        s.name === "ma_url"
          ? "Music Assistant URL (e.g. https://example.com)"
          : "Long-Lived Access Token";
      this._maForm.computeHelper = (s) =>
        s.name === "ma_token"
          ? "Optional. Authenticates off-LAN HTTPS queue cover art via your Music Assistant URL."
          : "";
      this._maForm.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        const next = { ...this._config, ...ev.detail.value };
        if (!next.ma_url) delete next.ma_url;
        if (!next.ma_token) delete next.ma_token;
        this._emitConfig(next);
      });
      this.shadowRoot.querySelector(".ma-slot").appendChild(this._maForm);
      this._addFeatureForm.computeLabel = () => "Add feature";
      this._addFeatureForm.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        const type = ev.detail.value?.add_feature;
        if (!type) return;
        const features = [...(this._config?.features || []), { type }];
        this._addFeatureForm.data = { add_feature: "" };
        this._emitConfig({ ...this._config, features });
      });
      this.shadowRoot.querySelector(".add-feature-slot").appendChild(this._addFeatureForm);

      // Load native Home Assistant card-features-editor
      ensureTileFeaturesLoaded(this._hass, this._config?.entity)?.then(() => {
        if (!this._nativeFeaturesEl && customElements.get("hui-card-features-editor")) {
          const nativeEl = document.createElement("hui-card-features-editor");
          nativeEl.addEventListener("features-changed", (ev) => {
            ev.stopPropagation();
            const nextFeatures = ev.detail.features || [];
            const next = { ...this._config, features: nextFeatures };
            if (!nextFeatures.length) delete next.features;
            this._emitConfig(next);
          });
          nativeEl.addEventListener("edit-detail-element", (ev) => {
            ev.stopPropagation();
            this._subElementConfig = ev.detail.subElementConfig;
            this._render();
          });
          this.shadowRoot.querySelector(".native-features-slot").appendChild(nativeEl);
          this.shadowRoot.querySelector(".fallback-features-slot").style.display = "none";
          this._nativeFeaturesEl = nativeEl;
          
          this._render();
        }
      });
    }

    const mainEditorEl = this.shadowRoot.querySelector(".main-editor");
    const subEditorSlot = this.shadowRoot.querySelector(".sub-editor-slot");

    if (this._subElementConfig) {
      this._setDialogTabsVisible(false);
      mainEditorEl.style.display = "none";
      subEditorSlot.style.display = "block";

      const idx = this._subElementConfig.index;
      const features = Array.isArray(this._config?.features)
        ? this._config.features
        : [];
      const currentFeat = features[idx] || this._subElementConfig.elementConfig || {};
      const featType = currentFeat.type;
      const yamlMode = Boolean(this._subYamlMode);

      if (
        !this._subEditorInstance ||
        this._subFeatType !== featType ||
        this._subRenderedYaml !== yamlMode
      ) {
        this._subFeatType = featType;
        this._subRenderedYaml = yamlMode;
        this._subEditorInstance = null;

        subEditorSlot.innerHTML = `
          <div class="sub-header">
            <button type="button" class="sub-back-btn" title="Back">
              <ha-icon icon="mdi:chevron-left"></ha-icon>
            </button>
            <span class="sub-header-title">Feature editor</span>
            <button type="button" class="sub-code-btn" title="${
              yamlMode ? "Show visual editor" : "Show code editor"
            }">
              <ha-icon icon="${yamlMode ? "mdi:form-select" : "mdi:code-braces"}"></ha-icon>
            </button>
          </div>
          <div class="sub-form-wrap"></div>
        `;

        subEditorSlot.querySelector(".sub-back-btn").addEventListener("click", (e) => {
          e.stopPropagation();
          this._subElementConfig = null;
          this._subEditorInstance = null;
          this._subFeatType = null;
          this._subYamlMode = false;
          this._subRenderedYaml = null;
          subEditorSlot.innerHTML = "";
          this._setDialogTabsVisible(true);
          this._render();
        });

        subEditorSlot.querySelector(".sub-code-btn").addEventListener("click", (e) => {
          e.stopPropagation();
          this._subYamlMode = !this._subYamlMode;
          this._render();
        });

        const wrap = subEditorSlot.querySelector(".sub-form-wrap");

        if (yamlMode) {
          const yamlEl = document.createElement("ha-yaml-editor");
          yamlEl.hass = this._hass;
          yamlEl.defaultValue = currentFeat;
          yamlEl.addEventListener("value-changed", (ev) => {
            ev.stopPropagation();
            if (!ev.detail.isValid || !ev.detail.value || typeof ev.detail.value !== "object") {
              return;
            }
            const nextFeatures = [...(this._config?.features || [])];
            nextFeatures[idx] = ev.detail.value;
            this._emitConfig({ ...this._config, features: nextFeatures });
          });
          wrap.appendChild(yamlEl);
          this._subEditorInstance = yamlEl;
          return;
        }

        const mountDynamicEditor = async () => {
          await ensureTileFeaturesLoaded(this._hass, this._config?.entity);
          const FeatureClass = getFeatureElementClass(featType);
          if (!FeatureClass || this._subFeatType !== featType || this._subYamlMode) return;

          let editorEl = null;
          if (typeof FeatureClass.getConfigElement === "function") {
            editorEl = await FeatureClass.getConfigElement();
            editorEl.addEventListener("config-changed", (ev) => {
              ev.stopPropagation();
              const nextFeatures = [...(this._config?.features || [])];
              nextFeatures[idx] = ev.detail.config;
              this._emitConfig({ ...this._config, features: nextFeatures });
              this._render();
            });
          } else if (typeof FeatureClass.getConfigForm === "function") {
            const formCfg = await FeatureClass.getConfigForm();
            editorEl = document.createElement("ha-form");
            editorEl.schema = formCfg.schema || [];
            if (formCfg.computeLabel) editorEl.computeLabel = formCfg.computeLabel;
            if (formCfg.computeHelper) editorEl.computeHelper = formCfg.computeHelper;
            editorEl.addEventListener("value-changed", (ev) => {
              ev.stopPropagation();
              const updated = { type: featType, ...ev.detail.value };
              const nextFeatures = [...(this._config?.features || [])];
              nextFeatures[idx] = updated;
              this._emitConfig({ ...this._config, features: nextFeatures });
              this._render();
            });
          }

          if (!editorEl || this._subFeatType !== featType || this._subYamlMode) return;
          wrap.innerHTML = "";
          wrap.appendChild(editorEl);
          this._subEditorInstance = editorEl;
          this._render();
        };

        mountDynamicEditor();
        return;
      }

      if (this._subEditorInstance && !yamlMode) {
        this._subEditorInstance.hass = this._hass;
        this._subEditorInstance.context = { entity_id: this._config?.entity || "" };
        if (typeof this._subEditorInstance.setConfig === "function") {
          this._subEditorInstance.setConfig(currentFeat);
        } else {
          this._subEditorInstance.data = currentFeat;
        }
      }
      return;
    }

    this._setDialogTabsVisible(true);
    mainEditorEl.style.display = "flex";
    subEditorSlot.style.display = "none";

    if (this._hass) {
      this._entityForm.hass = this._hass;
      this._nameForm.hass = this._hass;
      this._interactionsForm.hass = this._hass;
      this._addFeatureForm.hass = this._hass;
    }

    const configuredList = getConfiguredEntities(this._config);
    this._entityForm.data = { entities: configuredList };
    this._nameForm.data = { name: this._config?.name || "" };
    this._interactionsForm.data = {
      tap_action: this._config?.tap_action?.action || "more-info",
    };
    const isTargetFeishin = configuredList.some((id) =>
      isFeishinPlayer(this._hass?.states?.[id])
    );
    const hasMaPlayer = configuredList.some((id) =>
      isMusicAssistantPlayer(this._hass?.states?.[id])
    );
    const maPanel = this.shadowRoot.querySelector(".ma-panel");
    if (maPanel) maPanel.style.display = hasMaPlayer ? "block" : "none";
    if (this._maForm) {
      if (this._hass) this._maForm.hass = this._hass;
      this._maForm.data = {
        ma_url: this._config?.ma_url || "",
        ma_token: this._config?.ma_token || "",
      };
    }

    const linkedPanel = this.shadowRoot.querySelector(".linked-panel");
    const linkedListEl = this.shadowRoot.querySelector(".linked-list");
    if (linkedPanel && linkedListEl) {
      linkedPanel.style.display = "block";
      const groups = Array.isArray(this._config?.linked_groups)
        ? this._config.linked_groups
        : [];

      const formatGroupLabel = (grp, gIdx) => {
        const list = Array.isArray(grp) ? grp.filter(Boolean) : [];
        if (!list.length) return `New linked group`;
        const names = [
          ...new Set(
            list.map(
              (id) =>
                (this._hass?.states?.[id]?.attributes?.friendly_name || id).trim()
            )
          ),
        ];
        const summary =
          names.length === 1
            ? names[0]
            : names.length === 2
            ? `${names[0]} ↔ ${names[1]}`
            : `${names[0]} + ${names.length - 1} more`;
        return `${summary} (${list.length} linked)`;
      };

      const saveGroups = (nextGroups) => {
        const cleaned = nextGroups.filter((g) => Array.isArray(g));
        const next = { ...this._config };
        delete next.linked_players;
        if (cleaned.length > 0) {
          next.linked_groups = cleaned;
        } else {
          delete next.linked_groups;
        }
        this._emitConfig(next);
      };

      const sig = JSON.stringify({ count: groups.length, ready: Boolean(this._hass) });
      if (this._lastLinkedSig !== sig) {
        this._lastLinkedSig = sig;
        linkedListEl.innerHTML = "";
        this._linkedGroupForms = [];

        groups.forEach((grp, gIdx) => {
          const row = document.createElement("div");
          row.style.cssText = "display:flex;align-items:flex-start;gap:8px;";

          const form = document.createElement("ha-form");
          form.style.flex = "1 1 0";
          form.schema = [
            {
              name: "entities",
              selector: { entity: { domain: "media_player", multiple: true } },
            },
          ];
          form.computeLabel = () =>
            formatGroupLabel(this._config?.linked_groups?.[gIdx], gIdx);
          form.addEventListener("value-changed", (ev) => {
            ev.stopPropagation();
            const updated = [...(this._config?.linked_groups || [])];
            updated[gIdx] = Array.isArray(ev.detail.value?.entities)
              ? ev.detail.value.entities
              : [];
            saveGroups(updated);
          });

          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "remove-btn";
          delBtn.title = "Remove group";
          delBtn.style.marginTop = "24px";
          delBtn.innerHTML = `<ha-icon icon="mdi:delete-outline" style="--mdc-icon-size: 18px;"></ha-icon>`;
          delBtn.addEventListener("click", () => {
            const updated = (this._config?.linked_groups || []).filter((_, i) => i !== gIdx);
            saveGroups(updated);
          });

          row.appendChild(form);
          row.appendChild(delBtn);
          linkedListEl.appendChild(row);
          this._linkedGroupForms[gIdx] = form;
        });

        const addBtn = document.createElement("ha-button");
        addBtn.style.alignSelf = "flex-start";
        addBtn.textContent = "Add linked group";
        addBtn.addEventListener("click", () => {
          const updated = [...(this._config?.linked_groups || []), []];
          saveGroups(updated);
        });
        linkedListEl.appendChild(addBtn);
      }

      groups.forEach((grp, gIdx) => {
        const form = this._linkedGroupForms?.[gIdx];
        if (form) {
          if (this._hass) form.hass = this._hass;
          form.computeLabel = () => formatGroupLabel(grp, gIdx);
          form.data = { entities: Array.isArray(grp) ? grp : [] };
        }
      });
    }

    this._addFeatureForm.schema = [
      {
        name: "add_feature",
        selector: {
          select: {
            mode: "dropdown",
            options: AVAILABLE_FEATURES.filter(
              (f) => isTargetFeishin || !f.value.startsWith("custom:feishin-")
            ),
          },
        },
      },
    ];
    this._addFeatureForm.data = { add_feature: "" };

    // Sync colour trigger, helper text & menu
    const currentColor = this._config?.color || "auto";
    const activeChoice =
      COLOR_CHOICES.find((c) => c.value === currentColor) || COLOR_CHOICES[0];
    this.shadowRoot.querySelector(".trigger-swatch").innerHTML = activeChoice.dot
      ? `<span class="color-dot" style="background: ${activeChoice.dot};"></span>`
      : `<ha-icon class="color-icon" icon="${activeChoice.icon}"></ha-icon>`;
    this.shadowRoot.querySelector(".color-trigger-value").textContent =
      activeChoice.label;
    this.shadowRoot.querySelector(".color-helper").textContent =
      activeChoice.helper || "";

    // Sync Content layout selection
    const activeLayout = this._config?.layout === "vertical" ? "vertical" : "horizontal";
    this.shadowRoot.querySelectorAll(".layout-card[data-layout]").forEach((cardBtn) => {
      cardBtn.classList.toggle("selected", cardBtn.dataset.layout === activeLayout);
    });

    const isVerticalLayout = this._config?.layout === "vertical";
    const activePos =
      !isVerticalLayout && this._config?.features_position === "inline"
        ? "inline"
        : "bottom";

    if (this._nativeFeaturesEl) {
      const feishinEntity = configuredList.find((id) =>
        isFeishinPlayer(this._hass?.states?.[id])
      );
      this._nativeFeaturesEl.hass = this._hass;
      this._nativeFeaturesEl.context = {
        entity_id: feishinEntity || configuredList[0] || this._config?.entity || "",
      };
      this._nativeFeaturesEl.features = Array.isArray(this._config?.features)
        ? this._config.features
        : [];
    }

    const menuEl = this.shadowRoot.querySelector(".color-menu");
    menuEl.style.display = this._colorMenuOpen ? "block" : "none";
    this.shadowRoot.querySelector(".color-trigger").classList.toggle("open", Boolean(this._colorMenuOpen));
    if (this._colorMenuOpen) {
      this._renderColorOptions();
    }

    // Render active feature rows
    const listEl = this.shadowRoot.querySelector(".feature-list");
    const features = Array.isArray(this._config?.features) ? this._config.features : [];
    listEl.style.display = features.length ? "flex" : "none";
    listEl.innerHTML = "";

    features.forEach((feat, idx) => {
      const row = document.createElement("div");
      row.className = "feature-row";
      const configurable = isFeatureConfigurable(feat.type);
      row.innerHTML = `
        <div class="drag-handle" title="Drag to reorder">
          <ha-icon icon="mdi:drag" style="--mdc-icon-size: 20px;"></ha-icon>
        </div>
        <span class="feature-name">${this._getFeatureLabel(feat.type)}</span>
        ${
          configurable
            ? `<button class="edit-btn" type="button" title="Edit feature">
                 <ha-icon icon="mdi:pencil-outline" style="--mdc-icon-size: 18px;"></ha-icon>
               </button>`
            : ""
        }
        <button class="remove-btn" type="button" title="Remove feature">
          <ha-icon icon="mdi:delete-outline" style="--mdc-icon-size: 18px;"></ha-icon>
        </button>
      `;
      row.querySelector(".edit-btn")?.addEventListener("click", () => {
        this._subElementConfig = { index: idx, type: "feature", elementConfig: feat };
        this._render();
      });
      row.querySelector(".remove-btn").addEventListener("click", () => {
        const nextFeatures = features.filter((_, i) => i !== idx);
        const next = { ...this._config, features: nextFeatures };
        if (!nextFeatures.length) delete next.features;
        this._emitConfig(next);
      });
      listEl.appendChild(row);
    });
  }
}

if (!customElements.get("media-queue-seek-feature")) {
  customElements.define("media-queue-seek-feature", MediaQueueSeekFeature);
}
if (!customElements.get("media-queue-card")) {
  customElements.define("media-queue-card", MediaQueueCard);
}
if (!customElements.get("media-queue-card-editor")) {
  customElements.define("media-queue-card-editor", MediaQueueCardEditor);
}

if (!customElements.get("feishin-rating-favorite-feature")) {
  customElements.define("feishin-rating-favorite-feature", FeishinRatingFavoriteFeature);
}
if (!customElements.get("feishin-playlist-feature")) {
  customElements.define("feishin-playlist-feature", FeishinPlaylistFeature);
}
if (!customElements.get("feishin-search-feature")) {
  customElements.define("feishin-search-feature", FeishinSearchFeature);
}

window.customCardFeatures = window.customCardFeatures || [];
window.customCardFeatures.push(
  {
    type: "media-queue-seek-feature",
    name: "Media Seek Bar",
    supported: (stateObj) => stateObj?.entity_id?.startsWith("media_player."),
    isSupported: (hass, context) => context?.entity_id?.startsWith("media_player."),
    configurable: false,
  },
  {
    type: "feishin-rating-favorite-feature",
    name: "Feishin Rating & Favourite",
    supported: isFeishinPlayer,
    isSupported: (hass, context) => isFeishinPlayer(hass?.states?.[context?.entity_id]),
    configurable: false,
  },
  {
    type: "feishin-playlist-feature",
    name: "Feishin Playlist Selector",
    supported: isFeishinPlayer,
    isSupported: (hass, context) => isFeishinPlayer(hass?.states?.[context?.entity_id]),
    configurable: false,
  },
  {
    type: "feishin-search-feature",
    name: "Feishin Search & Queue",
    supported: isFeishinPlayer,
    isSupported: (hass, context) => isFeishinPlayer(hass?.states?.[context?.entity_id]),
    configurable: false,
  }
);

window.customCards = window.customCards || [];
window.customCards.push({
  type: "media-queue-card",
  name: "Media Queue Card",
  description: "Tile-styled Now Playing card with embedded features and interactive queue",
  preview: true,
});