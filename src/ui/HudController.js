import { CREATURE_PALETTES } from '../creature/LeviathanMesh.js';
import { RESOURCE_META } from '../world/WorldStreamer.js';
import { RECIPES, BASE_MODULES, CODEX_ENTRIES } from '../gameplay/ResourceSystem.js';

function roman(n) {
  const map = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
  return map[Math.max(0, Math.min(9, n - 1))];
}

function formatCost(cost, inventory) {
  return Object.entries(cost)
    .map(([k, v]) => {
      const have = inventory[k] || 0;
      const cls = have >= v ? 'ok' : 'short';
      const label = RESOURCE_META[k]?.short || k;
      return `<span class="${cls}">${label} ${have}/${v}</span>`;
    })
    .join(' · ');
}

export class HudController {
  constructor(callbacks) {
    this.cb = callbacks;
    this.campOpen = false;
    this.activeTab = 'harvest';
    this.photoMode = false;
    this.album = this._loadAlbum();

    // Cooking minigame live state
    this.cookState = {
      active: false,
      recipeId: null,
      pos: 0,
      dir: 1,
      speed: 1.05,
      sweetStart: 0.36,
      sweetWidth: 0.32,
      perfStart: 0.46,
      perfWidth: 0.12,
    };

    this.$ = (id) => document.getElementById(id);
    this._bindUI();
    this._updateAlbumCount();

    // Auto-detect touch devices
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (isTouch) {
      this.$('set-touch').checked = true;
      this.$('touch-controls').classList.remove('hidden');
    }

    // Build compass ticks once
    this._compassMarks = [
      { deg: 0, label: 'N' },
      { deg: 45, label: 'NE' },
      { deg: 90, label: 'E' },
      { deg: 135, label: 'SE' },
      { deg: 180, label: 'S' },
      { deg: 225, label: 'SW' },
      { deg: 270, label: 'W' },
      { deg: 315, label: 'NW' },
    ];
    const strip = this.$('compass-strip');
    for (const m of this._compassMarks) {
      const el = document.createElement('span');
      el.className = 'compass-mark';
      el.textContent = m.label;
      el.dataset.deg = String(m.deg);
      strip.appendChild(el);
    }
    this._compassEls = Array.from(strip.children);
    this._threatPipEls = Array.from(document.querySelectorAll('#compass-bar .compass-threat-pip'));
    this._bossArmorMax = -1;
    this._bossArmorPipEls = [];
    this._biomeTimer = null;
    this._lastText = {};
  }

  _loadAlbum() {
    try {
      const raw = localStorage.getItem('pelagia_album_v1');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  _saveAlbum() {
    try {
      localStorage.setItem('pelagia_album_v1', JSON.stringify(this.album.slice(0, 12)));
    } catch {
      // Ignore storage quota if photos are large
    }
  }

  _bindUI() {
    this.$('btn-start').addEventListener('click', () => {
      this.$('title-overlay').classList.add('fading');
      setTimeout(() => this.$('title-overlay').classList.add('hidden'), 650);
      this.$('hud-root').classList.remove('hidden');
      document.body.dataset.mode = 'play';
      this.cb.onStart?.();
    });

    this.$('btn-camp').addEventListener('click', () => this.toggleCamp());
    this.$('btn-close-camp').addEventListener('click', () => this.setCampOpen(false));
    this.$('btn-anchor').addEventListener('click', () => this.cb.onAnchorToggle?.());
    this.$('btn-challenge').addEventListener('click', () => this.cb.onChallenge?.());
    this.$('btn-sonar').addEventListener('click', () => this.cb.onSonar?.());
    this.$('btn-camera').addEventListener('click', () => this.cb.onCameraCycle?.());
    this.$('btn-weather').addEventListener('click', () => this.cb.onWeatherShift?.());
    this.$('btn-photo').addEventListener('click', () => this.cb.onPhotoToggle?.());

    // Settings popover
    this.$('btn-settings').addEventListener('click', (e) => {
      e.stopPropagation();
      this.$('settings-popover').classList.toggle('hidden');
    });
    this.$('settings-popover').addEventListener('click', (e) => e.stopPropagation());
    window.addEventListener('click', () => {
      this.$('settings-popover').classList.add('hidden');
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        this.$('settings-popover').classList.add('hidden');
      }
    });
    this.$('set-quality').addEventListener('change', (e) => this.cb.onQualityChange?.(e.target.value));
    this.$('set-voyage-mode').addEventListener('change', (e) => this.cb.onVoyageModeChange?.(e.target.value));
    this.$('set-weather-pace').addEventListener('change', (e) => this.cb.onWeatherPaceChange?.(Number(e.target.value)));
    this.$('set-volume').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      this.$('set-volume-val').textContent = `${Math.round(v * 100)}%`;
      this.cb.onVolumeChange?.(v);
    });
    this.$('set-mute').addEventListener('change', (e) => this.cb.onMuteChange?.(e.target.checked));
    this.$('set-touch').addEventListener('change', (e) => {
      this.$('touch-controls').classList.toggle('hidden', !e.target.checked);
    });
    this.$('btn-reset-save').addEventListener('click', () => {
      this.cb.onResetSave?.();
      this.showToast('Voyage save reset', 'amber');
    });

    // Camp Drawer tabs
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.dataset.tab;
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${this.activeTab}`));
        this.cb.onTabChange?.(this.activeTab);
        this.cb.onRefreshCamp?.();
      });
    });

    this.$('btn-reel-left').addEventListener('click', () => this.cb.onHarvestSide?.('left'));
    this.$('btn-reel-right').addEventListener('click', () => this.cb.onHarvestSide?.('right'));
    this.$('btn-brush').addEventListener('click', () => this.cb.onBrush?.());
    this.$('btn-sing').addEventListener('click', () => this.cb.onSing?.());

    // Cooking minigame buttons
    this.$('btn-cook-stop').addEventListener('click', () => this._finishCooking());
    this.$('btn-cook-cancel').addEventListener('click', () => {
      this.cookState.active = false;
      this.$('cooking-minigame').classList.add('hidden');
    });

    // Photo Mode controls
    this.$('btn-photo-exit').addEventListener('click', () => this.cb.onPhotoToggle?.());
    this.$('btn-photo-snap').addEventListener('click', () => this._capturePhoto());
    this.$('btn-photo-album').addEventListener('click', () => this._openAlbum());
    this.$('btn-close-album').addEventListener('click', () => this.$('album-modal').classList.add('hidden'));

    const syncPhoto = () => {
      const fov = Number(this.$('pm-fov').value);
      const roll = Number(this.$('pm-roll').value);
      const sun = Number(this.$('pm-sun').value);
      const bloom = Number(this.$('pm-bloom').value);
      const vignette = Number(this.$('pm-vignette').value);
      const grain = Number(this.$('pm-grain').value);
      const weatherIdx = Number(this.$('pm-weather').value);
      const pose = this.$('pm-pose').value;
      const filter = Number(this.$('pm-filter').value);
      const hideRider = this.$('pm-hide-rider').checked;

      this.$('pm-fov-val').textContent = `${fov}°`;
      this.$('pm-roll-val').textContent = `${roll}°`;
      this.$('pm-sun-val').textContent = sun < 0 ? 'Auto' : `${sun}°`;
      this.$('pm-bloom-val').textContent = bloom.toFixed(2);
      this.$('pm-vignette-val').textContent = vignette.toFixed(2);
      this.$('pm-grain-val').textContent = grain.toFixed(2);

      this.cb.onPhotoParams?.({ fov, roll, sun, bloom, vignette, grain, weatherIdx, pose, filter, hideRider });
    };

    ['pm-fov', 'pm-roll', 'pm-sun', 'pm-bloom', 'pm-vignette', 'pm-grain', 'pm-weather', 'pm-pose', 'pm-filter', 'pm-hide-rider'].forEach((id) => {
      this.$(id).addEventListener('input', syncPhoto);
      this.$(id).addEventListener('change', syncPhoto);
    });
  }

  toggleCamp(preferredTab = null) {
    if (preferredTab) this.activeTab = preferredTab;
    this.setCampOpen(!this.campOpen);
  }

  setCampOpen(open) {
    this.campOpen = open;
    this.$('camp-drawer').classList.toggle('hidden', !open);
    this.$('btn-camp').classList.toggle('active', open);
    this.$('settings-popover').classList.add('hidden');
    if (open) {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === this.activeTab));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${this.activeTab}`));
      this.cb.onRefreshCamp?.();
    }
    this.cb.onCampStateChange?.(open, this.activeTab);
  }

  setVoyageModeUI(mode) {
    const sel = this.$('set-voyage-mode');
    if (sel) sel.value = mode;
  }

  showBiomeBanner(name, subtitle) {
    if (this.photoMode) return;
    const banner = this.$('biome-banner');
    if (!banner) return;
    this.$('biome-banner-title').textContent = name;
    this.$('biome-banner-sub').textContent = subtitle || '';
    banner.classList.remove('hidden', 'showing');
    void banner.offsetWidth;
    banner.classList.add('showing');
    if (this._biomeTimer) clearTimeout(this._biomeTimer);
    this._biomeTimer = setTimeout(() => {
      banner.classList.remove('showing');
      banner.classList.add('hidden');
      this._biomeTimer = null;
    }, 3500);
  }

  setPhotoMode(active) {
    this.photoMode = active;
    document.body.dataset.mode = active ? 'photo' : 'play';
    this.$('photo-overlay').classList.toggle('hidden', !active);
    this.$('hud-root').classList.toggle('hidden', active);
    if (active) {
      this.setCampOpen(false);
      this.$('settings-popover').classList.add('hidden');
      this.$('touch-controls').classList.add('hidden');
      this.$('boss-hud')?.classList.add('hidden');
      this.$('biome-banner')?.classList.add('hidden');
      this.$('biome-banner')?.classList.remove('showing');
      this.$('tether-warning')?.classList.add('hidden');
      document.body.classList.remove('has-boss');
      if (this._biomeTimer) {
        clearTimeout(this._biomeTimer);
        this._biomeTimer = null;
      }
    } else if (this.$('set-touch').checked) {
      this.$('touch-controls').classList.remove('hidden');
    }
  }

  _capturePhoto() {
    const dataUrl = this.cb.onCapturePNG?.();
    if (!dataUrl) return;
    const flash = this.$('photo-flash');
    flash.classList.add('flash');
    setTimeout(() => flash.classList.remove('flash'), 90);

    const entry = {
      id: Date.now(),
      url: dataUrl,
      label: this.cb.getWeatherName?.() || 'Pelagia',
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    this.album.unshift(entry);
    if (this.album.length > 12) this.album.pop();
    this._saveAlbum();
    this._updateAlbumCount();
    this.showToast('Photo saved to Voyage Album');
  }

  _updateAlbumCount() {
    this.$('album-count').textContent = String(this.album.length);
  }

  _openAlbum() {
    const grid = this.$('album-grid');
    grid.innerHTML = '';
    if (this.album.length === 0) {
      grid.innerHTML = '<p style="color:rgba(220,238,244,0.6);font-size:0.84rem;padding:12px;">No captures yet. Press Capture PNG in Photo Mode to build your voyage album.</p>';
    } else {
      for (const item of this.album) {
        const card = document.createElement('div');
        card.className = 'album-card';
        card.innerHTML = `
          <img src="${item.url}" alt="${item.label} capture" />
          <div class="album-card-foot">
            <span>${item.label} · ${item.date}</span>
            <div class="album-card-actions">
              <button type="button" data-dl="${item.id}">Save</button>
              <button type="button" data-del="${item.id}">Del</button>
            </div>
          </div>`;
        card.querySelector('[data-dl]').addEventListener('click', () => {
          const a = document.createElement('a');
          a.href = item.url;
          a.download = `pelagia-${item.id}.png`;
          a.click();
        });
        card.querySelector('[data-del]').addEventListener('click', () => {
          this.album = this.album.filter((p) => p.id !== item.id);
          this._saveAlbum();
          this._updateAlbumCount();
          this._openAlbum();
        });
        grid.appendChild(card);
      }
    }
    this.$('album-modal').classList.remove('hidden');
  }

  startCooking(recipe, galleyLevel) {
    this.cookState = {
      active: true,
      recipeId: recipe.id,
      pos: 0.08,
      dir: 1,
      speed: 0.92 + Math.max(0, recipe.reqGalley * 0.14),
      sweetStart: Math.max(0.2, 0.34 - galleyLevel * 0.05),
      sweetWidth: Math.min(0.62, 0.32 + galleyLevel * 0.09),
      perfStart: 0.44 - galleyLevel * 0.03,
      perfWidth: 0.12 + galleyLevel * 0.06,
    };
    this.$('cooking-recipe-name').textContent = recipe.name;
    this.$('cooking-result-badge').textContent = 'Strike Gold Zone!';
    this.$('cooking-sweet-zone').style.left = `${this.cookState.sweetStart * 100}%`;
    this.$('cooking-sweet-zone').style.width = `${this.cookState.sweetWidth * 100}%`;
    this.$('cooking-perfect-zone').style.left = `${this.cookState.perfStart * 100}%`;
    this.$('cooking-perfect-zone').style.width = `${this.cookState.perfWidth * 100}%`;
    this.$('cooking-minigame').classList.remove('hidden');
  }

  _finishCooking() {
    if (!this.cookState.active) return;
    const p = this.cookState.pos;
    const cs = this.cookState;
    let quality = 'suspicious';
    if (p >= cs.perfStart && p <= cs.perfStart + cs.perfWidth) quality = 'delicious';
    else if (p >= cs.sweetStart && p <= cs.sweetStart + cs.sweetWidth) quality = 'normal';
    cs.active = false;
    this.$('cooking-minigame').classList.add('hidden');
    this.cb.onCookFinish?.(cs.recipeId, quality);
  }

  updateCooking(dt) {
    if (!this.cookState.active) return;
    const cs = this.cookState;
    cs.pos += cs.dir * cs.speed * dt;
    if (cs.pos >= 0.98) {
      cs.pos = 0.98;
      cs.dir = -1;
    } else if (cs.pos <= 0.02) {
      cs.pos = 0.02;
      cs.dir = 1;
    }
    this.$('cooking-needle').style.left = `${cs.pos * 100}%`;
  }

  refreshCampUI(resourceSys, physics, nearbyCount, sanctuaryLabel) {
    const st = resourceSys.state;
    this.$('camp-location-label').textContent = sanctuaryLabel || (physics.altitude > 10 ? 'Hovering Above the Clouds' : 'Drifting on Open Sea');
    this.$('harvest-status-text').textContent =
      nearbyCount > 0
        ? `${nearbyCount} glowing cluster${nearbyCount > 1 ? 's' : ''} in grapple range! Use LMB/RMB or click Reel below.`
        : 'No loose clusters right beside you — sail toward glowing sanctuaries, arches, or reefs.';

    // 1. Inventory grid
    const inv = this.$('inventory-grid');
    inv.innerHTML = '';
    for (const meta of Object.values(RESOURCE_META)) {
      const card = document.createElement('div');
      card.className = 'res-card';
      card.innerHTML = `
        <div class="res-top">
          <span><span class="res-dot" style="background:${meta.color}"></span>${meta.name}</span>
          <span class="res-count">${st.inventory[meta.id] || 0}</span>
        </div>
        <span class="res-desc">${meta.desc}</span>`;
      inv.appendChild(card);
    }

    // Active meals helper
    const renderMeals = (containerId) => {
      const el = this.$(containerId);
      el.innerHTML = '';
      if (st.meals.length === 0) {
        el.innerHTML = '<p style="font-size:0.74rem;color:rgba(200,225,235,0.5);">Cook dishes in the Galley tab to boost speed, stamina &amp; bond.</p>';
        return;
      }
      st.meals.forEach((meal, idx) => {
        const row = document.createElement('div');
        row.className = 'item-card';
        row.innerHTML = `
          <div class="item-card-top">
            <span class="item-title">${meal.label}</span>
            <span class="item-level">${meal.quality.toUpperCase()}</span>
          </div>
          <div class="item-bottom">
            <span class="cost-line">Restores Vitality &amp; grants voyage buff</span>
            <button type="button" class="btn-primary-small">Feed</button>
          </div>`;
        row.querySelector('button').addEventListener('click', () => this.cb.onFeedMeal?.(idx));
        el.appendChild(row);
      });
    };
    renderMeals('meals-list');
    renderMeals('feed-list');

    // 2. Recipes
    const rList = this.$('recipe-list');
    rList.innerHTML = '';
    for (const r of RECIPES) {
      const unlocked = (st.modules.galley || 0) >= r.reqGalley;
      const afford = resourceSys.canAfford(r.ingredients);
      const card = document.createElement('div');
      card.className = 'item-card';
      card.innerHTML = `
        <div class="item-card-top">
          <span class="item-title">${r.name}</span>
          <span class="item-level">${unlocked ? r.buff.label : `Galley Lv ${r.reqGalley}`}</span>
        </div>
        <p class="item-desc">${r.desc}</p>
        <div class="item-bottom">
          <span class="cost-line">${formatCost(r.ingredients, st.inventory)}</span>
          <button type="button" class="btn-primary-small" ${!unlocked || !afford ? 'disabled' : ''}>Cook</button>
        </div>`;
      card.querySelector('button').addEventListener('click', () => this.startCooking(r, st.modules.galley || 0));
      rList.appendChild(card);
    }

    // 3. Caretaking & Bond
    const nextXp = resourceSys.getXpToNext();
    this.$('bond-level-title').textContent = `Bond Level ${st.bondLevel} — ${resourceSys.getBondTitle()}`;
    this.$('bond-xp-text').textContent = `${st.bondXP} / ${nextXp} XP`;
    this.$('bond-xp-bar').style.width = `${Math.min(100, (st.bondXP / nextXp) * 100)}%`;
    this.$('cleanliness-bar').style.width = `${st.cleanliness}%`;
    const dirtyCount = Math.round(((100 - st.cleanliness) / 100) * 10);
    this.$('barnacle-count').textContent = `${dirtyCount} barnacle${dirtyCount === 1 ? '' : 's'}`;
    this.$('care-vitality-bar').style.width = `${Math.round(physics.vitality)}%`;
    this.$('care-vitality-text').textContent = `${Math.round(physics.vitality)}%`;

    const palList = this.$('palette-list');
    palList.innerHTML = '';
    for (const p of Object.values(CREATURE_PALETTES)) {
      const unlocked = st.bondLevel >= p.unlockBond;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `palette-btn ${st.palette === p.id ? 'active' : ''}`;
      btn.disabled = !unlocked;
      btn.innerHTML = `
        <span class="palette-swatch" style="background:${p.swatch}"></span>
        <span>${p.name}${unlocked ? '' : ` (Lv ${p.unlockBond})`}</span>`;
      btn.addEventListener('click', () => this.cb.onSelectPalette?.(p.id));
      palList.appendChild(btn);
    }

    // 4. Dorsal Base Modules
    const modList = this.$('base-modules-list');
    modList.innerHTML = '';
    for (const m of BASE_MODULES) {
      const lv = st.modules[m.id] || 0;
      const maxed = lv >= m.maxLevel;
      const cost = maxed ? null : m.costs[lv];
      const afford = !maxed && resourceSys.canAfford(cost);
      const card = document.createElement('div');
      card.className = 'item-card';
      card.innerHTML = `
        <div class="item-card-top">
          <span class="item-title">${m.name}</span>
          <span class="item-level">${maxed ? 'MAX' : `LV ${lv} / ${m.maxLevel}`}</span>
        </div>
        <p class="item-desc">${m.desc}</p>
        <div class="item-bottom">
          <span class="cost-line">${maxed ? 'Constructed aboard saddle' : formatCost(cost, st.inventory)}</span>
          <button type="button" class="btn-primary-small" ${maxed || !afford ? 'disabled' : ''}>${lv === 0 ? 'Build' : 'Upgrade'}</button>
        </div>`;
      if (!maxed) {
        card.querySelector('button').addEventListener('click', () => this.cb.onUpgradeModule?.(m.id));
      }
      modList.appendChild(card);
    }

    // 5. Pelagic Field Guide / Codex
    const codexList = this.$('codex-list');
    if (codexList) {
      const unlocked = new Set(Array.isArray(st.codex) ? st.codex : ['tulkun_leviathan']);
      this.$('codex-slain-count').textContent = String(st.leviathansSlain || 0);
      this.$('codex-progress').textContent = `${unlocked.size} / ${CODEX_ENTRIES.length}`;
      codexList.innerHTML = '';
      for (const entry of CODEX_ENTRIES) {
        const known = unlocked.has(entry.id);
        const card = document.createElement('div');
        card.className = `item-card codex-card ${known ? '' : 'locked'}`;
        card.innerHTML = `
          <div class="item-card-top">
            <span class="item-title">${known ? entry.title : '???'}</span>
            <span class="codex-cat">${known ? entry.category : 'Undiscovered'}</span>
          </div>
          <p class="item-desc">${known ? entry.text : 'Explore Pelagia’s trenches, skies, and rival encounters to record this field entry.'}</p>`;
        codexList.appendChild(card);
      }
    }
  }

  _setText(id, text) {
    if (this._lastText[id] === text) return;
    this._lastText[id] = text;
    this.$(id).textContent = text;
  }

  updateFrame(physics, weatherDir, input, resourceSys, nearestSanctuary, combat = {}) {
    if (this.photoMode) return;
    const { boss = null, threatPips = [], isTethered = false } = combat;

    this._setText('weather-name', weatherDir.getTargetName());
    this.$('weather-progress-fill').style.width = `${(weatherDir.getCycleProgress() * 100).toFixed(1)}%`;

    this._setText('realm-pill', physics.getRealm());
    const nm = (physics.distanceMeters / 1852).toFixed(1);
    this._setText('stat-distance', `${nm} nm`);
    this._setText('stat-bond', `Bond ${roman(resourceSys.state.bondLevel)}`);
    this._setText('stat-nodes', `${resourceSys.state.totalGathered} gathered`);

    this._setText('telemetry-speed', String(Math.round(physics.getKnots())));
    const alt = Math.round(physics.altitude);
    this._setText('telemetry-alt', `${alt >= 0 ? '+' : ''}${alt}`);
    const stateLabel =
      physics.cavitationLevel > 0.2
        ? 'SUPERCAV'
        : physics.state === 'SURFACE_SKIM'
        ? 'SKIM'
        : physics.state === 'DEEP_DIVE'
        ? 'DEEP DIVE'
        : physics.state === 'BREACH_LAUNCH'
        ? 'BREACH'
        : physics.state === 'SKY_SOAR'
        ? 'SOAR'
        : 'ANCHORED';
    this._setText('telemetry-state', stateLabel);
    this._setText('label-anchor', physics.state === 'ANCHORED_DRIFT' ? 'Depart' : 'Anchor');

    this.$('stamina-bar').style.width = `${Math.max(0, Math.min(100, (physics.stamina / physics.maxStamina) * 100))}%`;
    this.$('vitality-bar').style.width = `${Math.max(0, Math.min(100, physics.vitality))}%`;
    this.$('cavitation-indicator').classList.toggle('hidden', physics.cavitationLevel < 0.2);
    this.$('tether-warning')?.classList.toggle('hidden', !isTethered);

    // Top-Center Apex Boss HUD
    const bossHud = this.$('boss-hud');
    if (bossHud) {
      if (boss) {
        bossHud.classList.remove('hidden');
        document.body.classList.add('has-boss');
        this._setText('boss-name', boss.name || 'Apex Rival');
        this._setText('boss-title', boss.title || 'Leviathan Predator');
        const hpPct = boss.maxHp > 0 ? Math.max(0, Math.min(100, (boss.hp / boss.maxHp) * 100)) : 0;
        this.$('boss-hp-fill').style.width = `${hpPct.toFixed(1)}%`;

        const maxArmor = Math.max(0, boss.maxArmor || 0);
        if (maxArmor !== this._bossArmorMax) {
          this._bossArmorMax = maxArmor;
          const wrap = this.$('boss-armor-pips');
          wrap.innerHTML = '';
          this._bossArmorPipEls = [];
          for (let i = 0; i < maxArmor; i++) {
            const pEl = document.createElement('span');
            pEl.className = 'boss-armor-pip';
            wrap.appendChild(pEl);
            this._bossArmorPipEls.push(pEl);
          }
        }
        for (let i = 0; i < this._bossArmorPipEls.length; i++) {
          this._bossArmorPipEls[i].classList.toggle('broken', i >= (boss.armor || 0));
        }

        const tag = this.$('boss-status-tag');
        if (boss.stunned) {
          tag.className = 'boss-status-tag stunned';
          this._setText('boss-status-tag', 'STUNNED · RAM / HOOK');
        } else if ((boss.telegraph || 0) > 0.12) {
          tag.className = 'boss-status-tag telegraph';
          this._setText('boss-status-tag', 'TELEGRAPH · SONAR (E)');
        } else if (boss.status) {
          tag.className = 'boss-status-tag';
          this._setText('boss-status-tag', String(boss.status).toUpperCase());
        } else {
          tag.className = 'boss-status-tag hidden';
        }
      } else {
        bossHud.classList.add('hidden');
        document.body.classList.remove('has-boss');
      }
    }

    // Buff chip
    const buffEl = this.$('buff-chip');
    if (resourceSys.activeBuff) {
      buffEl.classList.remove('hidden');
      this._setText('buff-chip', `${resourceSys.activeBuff.label} · ${Math.ceil(resourceSys.buffTimer)}s`);
    } else {
      buffEl.classList.add('hidden');
    }

    // Maker Hook tension arcs
    const lFill = this.$('rein-fill-left');
    const rFill = this.$('rein-fill-right');
    lFill.style.strokeDashoffset = String(290 * (1 - input.leftPull));
    rFill.style.strokeDashoffset = String(290 * (1 - input.rightPull));
    this.$('rein-arc-left').style.opacity = String(0.2 + input.leftPull * 0.78);
    this.$('rein-arc-right').style.opacity = String(0.2 + input.rightPull * 0.78);

    // Compass heading + sanctuary bearing pip
    const headingDeg = ((-physics.yaw * 180) / Math.PI + 3600) % 360;
    const width = this.$('compass-bar').clientWidth || 210;
    for (const el of this._compassEls) {
      let delta = Number(el.dataset.deg) - headingDeg;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      el.style.left = `${width * 0.5 + (delta / 95) * (width * 0.5)}px`;
      el.style.opacity = Math.abs(delta) < 88 ? '0.85' : '0';
    }

    const pip = this.$('compass-sanctuary-pip');
    if (nearestSanctuary) {
      const bRad = Math.atan2(-(nearestSanctuary.x - physics.position.x), -(nearestSanctuary.z - physics.position.z));
      let bDelta = ((-bRad * 180) / Math.PI + 3600) % 360 - headingDeg;
      if (bDelta > 180) bDelta -= 360;
      if (bDelta < -180) bDelta += 360;
      pip.classList.remove('hidden');
      pip.style.left = `${Math.max(8, Math.min(width - 8, width * 0.5 + (bDelta / 95) * (width * 0.5)))}px`;
    } else {
      pip.classList.add('hidden');
    }

    // Compass threat pips (pool of 6, bosses prioritized)
    const sortedThreats = threatPips.length > 0
      ? [...threatPips].sort((a, b) => (b.isBoss ? 1 : 0) - (a.isBoss ? 1 : 0) || (a.dist || 0) - (b.dist || 0))
      : [];
    for (let i = 0; i < this._threatPipEls.length; i++) {
      const el = this._threatPipEls[i];
      const tp = sortedThreats[i];
      if (!tp) {
        el.classList.add('hidden');
        continue;
      }
      const bRad = Math.atan2(-(tp.x - physics.position.x), -(tp.z - physics.position.z));
      let bDelta = ((-bRad * 180) / Math.PI + 3600) % 360 - headingDeg;
      if (bDelta > 180) bDelta -= 360;
      if (bDelta < -180) bDelta += 360;
      el.classList.remove('hidden');
      el.classList.toggle('boss', Boolean(tp.isBoss));
      el.style.left = `${Math.max(7, Math.min(width - 7, width * 0.5 + (bDelta / 95) * (width * 0.5)))}px`;
    }

    // Sanctuary proximity prompt
    const prompt = this.$('sanctuary-prompt');
    if (nearestSanctuary && nearestSanctuary.dist < nearestSanctuary.sanctuary.radius && physics.state !== 'ANCHORED_DRIFT') {
      prompt.classList.remove('hidden');
      this._setText('sanctuary-prompt-title', nearestSanctuary.sanctuary.label);
    } else {
      prompt.classList.add('hidden');
    }
  }

  showToast(message, style = '') {
    const stack = this.$('toast-stack');
    const el = document.createElement('div');
    el.className = `toast-item ${style}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.35s ease';
      setTimeout(() => el.remove(), 360);
    }, 3200);
  }
}
