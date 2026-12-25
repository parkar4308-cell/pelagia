import { CREATURE_PALETTES } from '../creature/LeviathanMesh.js';

export const RECIPES = [
  {
    id: 'broth',
    name: 'Pelagic Broth',
    desc: 'Warming kelp infusion restoring Vitality and easing glide stamina drain.',
    ingredients: { abyssalKelp: 2, skySalt: 1 },
    buff: { label: 'Pelagic Warmth', drainMult: 0.78, speedMult: 1.05, staminaRegen: 1.15, heal: 22, duration: 120 },
    reqGalley: 0,
  },
  {
    id: 'skewers',
    name: 'Tide-Rider Skewers',
    desc: 'Amber-seared reef morsels boosting cruising speed across swells.',
    ingredients: { coralNectar: 2, stormAmber: 1 },
    buff: { label: 'Gale Stride', drainMult: 0.88, speedMult: 1.22, staminaRegen: 1.1, heal: 26, duration: 120 },
    reqGalley: 0,
  },
  {
    id: 'glaze',
    name: 'Cavitation Glaze',
    desc: 'Electrified amber reduction supercharging dive speed and stamina recovery.',
    ingredients: { stormAmber: 2, lumenPearls: 1, skySalt: 1 },
    buff: { label: 'Hydro Surge', drainMult: 0.72, speedMult: 1.28, staminaRegen: 1.38, heal: 34, duration: 150 },
    reqGalley: 1,
  },
  {
    id: 'souffle',
    name: 'Zephyr Soufflé',
    desc: 'Cloud-whipped aether treat for effortless sky soaring.',
    ingredients: { aetherSpores: 2, coralNectar: 1, skySalt: 1 },
    buff: { label: 'Sky Feather', drainMult: 0.56, speedMult: 1.18, staminaRegen: 1.35, heal: 30, duration: 165 },
    reqGalley: 1,
  },
  {
    id: 'ambrosia',
    name: 'Eclipse Ambrosia',
    desc: 'Legendary luminous feast igniting Bond XP and peak leviathan mastery.',
    ingredients: { lumenPearls: 2, aetherSpores: 2, stormAmber: 1 },
    buff: { label: 'Eclipse Grace', drainMult: 0.52, speedMult: 1.32, staminaRegen: 1.6, heal: 60, duration: 200 },
    reqGalley: 2,
  },
];

export const BASE_MODULES = [
  {
    id: 'galley',
    name: 'Galley Brazier & Cauldron',
    desc: 'Unlocks higher-tier recipes and widens the golden cooking sweet spot.',
    maxLevel: 3,
    costs: [
      { skySalt: 2, abyssalKelp: 2 },
      { coralNectar: 3, stormAmber: 2 },
      { lumenPearls: 3, aetherSpores: 2 },
    ],
  },
  {
    id: 'winch',
    name: 'Maker Hook Winch & Booms',
    desc: 'Extends grapple reach, sharpens carve turns, and passively snags drifting nodes.',
    maxLevel: 3,
    costs: [
      { stormAmber: 2, skySalt: 2 },
      { stormAmber: 3, lumenPearls: 2 },
      { stormAmber: 5, aetherSpores: 2 },
    ],
  },
  {
    id: 'sail',
    name: 'Aether Condenser Sail',
    desc: 'Traps storm energy to lower flight drain, boost max stamina, and trickle Sky-Salt.',
    maxLevel: 3,
    costs: [
      { skySalt: 3, abyssalKelp: 2 },
      { aetherSpores: 2, skySalt: 4 },
      { aetherSpores: 4, lumenPearls: 3 },
    ],
  },
  {
    id: 'shrine',
    name: 'Resonance Bond Shrine',
    desc: 'Expands Whale-Song Sonar range, speeds Bond XP, and heals Vitality while anchored.',
    maxLevel: 3,
    costs: [
      { lumenPearls: 2, coralNectar: 2 },
      { lumenPearls: 3, aetherSpores: 2 },
      { lumenPearls: 5, coralNectar: 4 },
    ],
  },
  {
    id: 'hornPlate',
    name: 'Supercavitation Horn Bands',
    desc: 'Gilded prow plates accelerating underwater supercavitation and Mega-Breach launch.',
    maxLevel: 3,
    costs: [
      { stormAmber: 3, lumenPearls: 1 },
      { stormAmber: 4, skySalt: 3, lumenPearls: 2 },
      { stormAmber: 6, aetherSpores: 3, lumenPearls: 3 },
    ],
  },
];

const BOND_TITLES = [
  'Acquainted',
  'Wave-Companion',
  'Hook-Trusted',
  'Tide-Singer',
  'Storm-Kindred',
  'Cloud-Bound',
  'Eclipse-Sworn',
  'Abyss-Brother',
  'Sovereign',
  'Pelagic Legend',
];

const SAVE_KEY = 'pelagia_save_v1';

export class ResourceSystem {
  constructor() {
    this.state = this._defaultState();
    this.activeBuff = null;
    this.buffTimer = 0;
    this.load();
    this._condenserTimer = 0;
  }

  _defaultState() {
    return {
      inventory: {
        lumenPearls: 2,
        abyssalKelp: 3,
        stormAmber: 2,
        skySalt: 3,
        coralNectar: 2,
        aetherSpores: 1,
      },
      meals: [
        { recipeId: 'broth', quality: 'normal', label: 'Pelagic Broth' },
      ],
      modules: {
        galley: 0,
        winch: 0,
        sail: 0,
        shrine: 0,
        hornPlate: 0,
      },
      bondLevel: 1,
      bondXP: 0,
      cleanliness: 82, // 0..100 (grows barnacles as it drops)
      palette: 'sapphire',
      totalGathered: 0,
      totalDistanceMeters: 0,
    };
  }

  load() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      this.state = {
        ...this._defaultState(),
        ...parsed,
        inventory: { ...this._defaultState().inventory, ...(parsed.inventory || {}) },
        modules: { ...this._defaultState().modules, ...(parsed.modules || {}) },
      };
    } catch {
      this.state = this._defaultState();
    }
  }

  save() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage quota issues gracefully
    }
  }

  resetSave() {
    this.state = this._defaultState();
    this.activeBuff = null;
    this.buffTimer = 0;
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch {}
  }

  addResource(type, qty = 1) {
    if (!(type in this.state.inventory)) return;
    this.state.inventory[type] += qty;
    this.state.totalGathered += qty;
    this.save();
  }

  canAfford(cost) {
    return Object.entries(cost).every(([k, v]) => (this.state.inventory[k] || 0) >= v);
  }

  spend(cost) {
    if (!this.canAfford(cost)) return false;
    Object.entries(cost).forEach(([k, v]) => {
      this.state.inventory[k] -= v;
    });
    this.save();
    return true;
  }

  upgradeModule(moduleId) {
    const def = BASE_MODULES.find((m) => m.id === moduleId);
    if (!def) return null;
    const cur = this.state.modules[moduleId] || 0;
    if (cur >= def.maxLevel) return null;
    const cost = def.costs[cur];
    if (!this.spend(cost)) return null;
    this.state.modules[moduleId] = cur + 1;
    this.gainBondXP(30);
    this.save();
    return { module: def, level: cur + 1 };
  }

  cookRecipe(recipeId, quality) {
    const recipe = RECIPES.find((r) => r.id === recipeId);
    if (!recipe) return null;
    if (!this.spend(recipe.ingredients)) return null;
    const meal = {
      recipeId: recipe.id,
      quality, // 'delicious' | 'normal' | 'suspicious'
      label: `${quality === 'delicious' ? 'Delicious ' : quality === 'suspicious' ? 'Charred ' : ''}${recipe.name}`,
    };
    this.state.meals.push(meal);
    this.gainBondXP(quality === 'delicious' ? 22 : 12);
    this.save();
    return meal;
  }

  feedMeal(index, physics) {
    const meal = this.state.meals[index];
    if (!meal) return null;
    const recipe = RECIPES.find((r) => r.id === meal.recipeId);
    if (!recipe) return null;
    this.state.meals.splice(index, 1);

    const qMult = meal.quality === 'delicious' ? 1.45 : meal.quality === 'suspicious' ? 0.7 : 1.0;
    this.activeBuff = {
      label: recipe.buff.label,
      quality: meal.quality,
      speedMult: 1 + (recipe.buff.speedMult - 1) * qMult,
      drainMult: Math.max(0.4, 1 - (1 - recipe.buff.drainMult) * qMult),
      staminaRegen: 1 + (recipe.buff.staminaRegen - 1) * qMult,
    };
    this.buffTimer = recipe.buff.duration * qMult;
    physics.vitality = Math.min(100, physics.vitality + recipe.buff.heal * qMult);
    physics.stamina = physics.maxStamina;
    this.gainBondXP(meal.quality === 'delicious' ? 35 : 18);
    this.save();
    return { meal, buff: this.activeBuff };
  }

  brushBarnacles(physics) {
    const prev = this.state.cleanliness;
    this.state.cleanliness = Math.min(100, this.state.cleanliness + 45);
    const cleaned = prev < 98;
    if (cleaned) {
      this.gainBondXP(24);
      physics.vitality = Math.min(100, physics.vitality + 10);
    }
    this.save();
    return { cleanliness: this.state.cleanliness, cleaned };
  }

  harmonizeSong(physics) {
    this.gainBondXP(18);
    physics.stamina = Math.min(physics.maxStamina, physics.stamina + 35);
    physics.vitality = Math.min(100, physics.vitality + 8);
    this.save();
  }

  gainBondXP(amount) {
    const shrineMult = 1 + (this.state.modules.shrine || 0) * 0.25;
    this.state.bondXP += Math.round(amount * shrineMult);
    const leveled = [];
    while (this.state.bondLevel < 10 && this.state.bondXP >= this.getXpToNext()) {
      this.state.bondXP -= this.getXpToNext();
      this.state.bondLevel += 1;
      leveled.push(this.state.bondLevel);
    }
    return leveled;
  }

  getXpToNext() {
    return 100 + (this.state.bondLevel - 1) * 55;
  }

  getBondTitle() {
    return BOND_TITLES[Math.min(BOND_TITLES.length - 1, this.state.bondLevel - 1)];
  }

  setPalette(paletteId) {
    const p = CREATURE_PALETTES[paletteId];
    if (!p || this.state.bondLevel < p.unlockBond) return false;
    this.state.palette = paletteId;
    this.save();
    return true;
  }

  getBuffMods() {
    if (!this.activeBuff) return {};
    return this.activeBuff;
  }

  getGrappleRange() {
    return 32 + (this.state.modules.winch || 0) * 18;
  }

  getSonarRange() {
    return 450 + (this.state.modules.shrine || 0) * 260;
  }

  update(dt, physics, weatherState) {
    // Tick cooked meal buff
    if (this.activeBuff) {
      this.buffTimer -= dt;
      if (this.buffTimer <= 0) {
        this.activeBuff = null;
        this.buffTimer = 0;
      }
    }

    // Barnacles slowly settle over distance traveled
    if (physics.state !== 'ANCHORED_DRIFT' && physics.speed > 5) {
      this.state.cleanliness = Math.max(12, this.state.cleanliness - dt * 0.28);
    }

    // Aether Condenser Sail passive trickle during storms/gales!
    const sailLv = this.state.modules.sail || 0;
    if (sailLv > 0) {
      const weatherBonus = weatherState.rainIntensity > 0.2 || weatherState.windSpeed > 18 ? 2.2 : 1.0;
      this._condenserTimer += dt * weatherBonus * sailLv;
      if (this._condenserTimer >= 36) {
        this._condenserTimer = 0;
        this.addResource(Math.random() < 0.7 ? 'skySalt' : 'aetherSpores', 1);
      }
    }
  }
}
