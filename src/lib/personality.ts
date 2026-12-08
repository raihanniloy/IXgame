/**
 * Gamer personality: derives a playful archetype from the user's played games.
 *
 * Pipeline:
 *  1. classifyGame() maps a game to one or more archetypes. Title keywords win;
 *     genres are only used when no keyword matches.
 *  2. computePersonality() weights each game by play status (+1 for a score of 8+),
 *     splits that weight evenly across the game's archetypes, and ranks them.
 */

export type PlayStatus = "playing" | "completed" | "on_hold" | "dropped" | "plan_to_play";

export interface PlayedGameLite {
  title: string;
  genres: string[];
  play_status: PlayStatus;
  score: number | null;
}

export type ArchetypeId =
  | "moba"
  | "fps"
  | "racing"
  | "rpg"
  | "strategy"
  | "sports"
  | "horror"
  | "indie"
  | "sim"
  | "fighting"
  | "adventure";

export interface Archetype {
  id: ArchetypeId;
  name: string;
  emoji: string;
  tagline: string;
  /** Hex accent colour. */
  color: string;
}

export const ARCHETYPES: Record<ArchetypeId, Archetype> = {
  moba: {
    id: "moba",
    name: "MOBA Monster",
    emoji: "👹",
    tagline: "Lanes, towers, and questionable team chat.",
    color: "#ff2e97",
  },
  fps: {
    id: "fps",
    name: "FPS Hunter",
    emoji: "🎯",
    tagline: "Headshots first, questions never.",
    color: "#00f0ff",
  },
  racing: {
    id: "racing",
    name: "Racing Rhino",
    emoji: "🦏",
    tagline: "Charges through corners like they owe it money.",
    color: "#ff9100",
  },
  rpg: {
    id: "rpg",
    name: "RPG Ranger",
    emoji: "🏹",
    tagline: "Ninety hours in and still side-questing.",
    color: "#00e676",
  },
  strategy: {
    id: "strategy",
    name: "Strategy Sage",
    emoji: "🧙",
    tagline: "Plans five moves ahead, then gets surprised anyway.",
    color: "#7c4dff",
  },
  sports: {
    id: "sports",
    name: "Sports Spartan",
    emoji: "🏆",
    tagline: "Competitive, sweaty, and proud of it.",
    color: "#ffea00",
  },
  horror: {
    id: "horror",
    name: "Horror Haunter",
    emoji: "👻",
    tagline: "Plays with the lights off and screams on purpose.",
    color: "#ff1744",
  },
  indie: {
    id: "indie",
    name: "Indie Explorer",
    emoji: "🧭",
    tagline: "Hunts for hidden gems nobody asked for.",
    color: "#c6ff00",
  },
  sim: {
    id: "sim",
    name: "Sim Architect",
    emoji: "🧱",
    tagline: "Builds empires one spreadsheet at a time.",
    color: "#29b6f6",
  },
  fighting: {
    id: "fighting",
    name: "Fighting Fury",
    emoji: "🥊",
    tagline: "Combos first, mercy never.",
    color: "#ff3d00",
  },
  adventure: {
    id: "adventure",
    name: "Adventure Nomad",
    emoji: "🎒",
    tagline: "Packs light, wanders far, picks up everything.",
    color: "#ffb300",
  },
};

export const JACK_OF_ALL: { name: string; emoji: string; tagline: string; color: string } = {
  name: "Jack of All Games",
  emoji: "🃏",
  tagline: "A little bit of everything, a master of nothing (yet).",
  color: "#e0e0ff",
};

export interface PersonalityResult {
  /** null when no weighted games */
  primary: Archetype | null;
  secondary: Archetype | null;
  /** true when the mix is too even to name a single archetype */
  isJack: boolean;
  /** e.g. "FPS Hunter" or "Jack of All Games"; "Newcomer" when nothing played */
  title: string;
  /** e.g. "with RPG Ranger tendencies", "" if none */
  subtitle: string;
  /** Sorted by share, descending. Only archetypes with share > 0. */
  breakdown: { archetype: Archetype; share: number /* 0..1 */; weight: number }[];
  /** Games that contributed weight to at least one archetype. */
  gamesCounted: number;
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

/** Title keywords per archetype. Archetypes without an entry here are genre-only. */
const TITLE_KEYWORDS: Partial<Record<ArchetypeId, string[]>> = {
  moba: [
    "dota",
    "league of legends",
    "wild rift",
    "smite",
    "heroes of the storm",
    "heroes of newerth",
    "pokemon unite",
    "deadlock",
    "predecessor",
    "paragon",
    "mobile legends",
    "arena of valor",
    "vainglory",
    "battlerite",
    "awesomenauts",
  ],
  fps: [
    "counter-strike",
    "counter strike",
    "cs2",
    "cs:go",
    "csgo",
    "call of duty",
    "battlefield",
    "doom",
    "halo",
    "far cry",
    "valorant",
    "overwatch",
    "apex",
    "titanfall",
    "wolfenstein",
    "borderlands",
    "bioshock",
    "rainbow six",
    "crysis",
    "quake",
    "half-life",
    "metro",
    "s.t.a.l.k.e.r",
    "ready or not",
    "insurgency",
    "destiny",
    "warframe",
    "team fortress",
    "left 4 dead",
    "payday",
    "pubg",
    "playerunknown",
    "fortnite",
    "tarkov",
    "hunt: showdown",
    "helldivers",
    "deep rock galactic",
    "paladins",
    "the division",
    "gears of war",
  ],
  racing: [
    "forza",
    "need for speed",
    "gran turismo",
    "dirt",
    "f1",
    "formula 1",
    "formula one",
    "the crew",
    "burnout",
    "assetto corsa",
    "wreckfest",
    "trackmania",
    "mario kart",
    "project cars",
    "wipeout",
    "ridge racer",
    "crash team racing",
    "nascar",
    "beamng",
    "automobilista",
    "test drive",
    "carmageddon",
  ],
  fighting: [
    "tekken",
    "street fighter",
    "sf6",
    "mortal kombat",
    "guilty gear",
    "ggst",
    "dragon ball fighterz",
    "fighterz",
    "soulcalibur",
    "king of fighters",
    "blazblue",
    "under night",
    "dead or alive",
    "super smash",
    "smash bros",
    "skullgirls",
    "injustice",
    "marvel vs",
    "samurai shodown",
    "virtua fighter",
    "melty blood",
    "bloody roar",
    "brawlhalla",
    "multiversus",
    "rivals of aether",
    "them's fightin",
    "divekick",
    "fight night",
  ],
  sports: [
    "fifa",
    "ea sports",
    "ea sports fc",
    "efootball",
    "pes",
    "pro evolution",
    "nba 2k",
    "nba jam",
    "madden",
    "nhl",
    "wwe",
    "ufc",
    "pga",
    "pga tour",
    "rocket league",
    "football manager",
    "mlb the show",
    "tony hawk",
    "skate",
    "cricket",
    "rugby",
    "basketball",
    "baseball",
    "hockey",
    "tennis",
    "golf",
    "snooker",
    "top spin",
  ],
  horror: [
    "resident evil",
    "silent hill",
    "outlast",
    "dead space",
    "amnesia",
    "phasmophobia",
    "five nights",
    "alan wake",
    "the evil within",
    "dead by daylight",
    "bloodborne",
    "until dawn",
    "layers of fear",
    "little nightmares",
    "soma",
    "slender",
    "friday the 13th",
    "alien: isolation",
    "alien isolation",
    "the dark pictures",
    "lethal company",
    "visage",
    "fatal frame",
    "project zero",
    "the conjuring",
    "white day",
    "cry of fear",
    "signalis",
    "dark deception",
  ],
};

/** Keyword matchers, precompiled. Match is case-insensitive and needs non-alphanumeric boundaries. */
const KEYWORD_MATCHERS: [ArchetypeId, RegExp][] = [];
for (const id of Object.keys(TITLE_KEYWORDS) as ArchetypeId[]) {
  for (const kw of TITLE_KEYWORDS[id] ?? []) {
    const escaped = kw.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    KEYWORD_MATCHERS.push([id, new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`)]);
  }
}

/** Strip accents and lowercase so "Pokémon" matches "pokemon". */
function normalizeTitle(title: string): string {
  return title.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Genre substrings checked with includes(). Order is the output order. */
const GENRE_RULES: [string, ArchetypeId][] = [
  ["rpg", "rpg"],
  ["role-playing", "rpg"],
  ["strategy", "strategy"],
  ["racing", "racing"],
  ["sports", "sports"],
  ["simulation", "sim"],
  ["shooter", "fps"],
  ["fighting", "fighting"],
  ["horror", "horror"],
  ["adventure", "adventure"],
];

/**
 * Returns the archetypes a game belongs to. Empty array when nothing matches.
 * Title keywords take priority; genres are used only when no keyword matches.
 */
export function classifyGame(title: string, genres: string[]): ArchetypeId[] {
  const norm = normalizeTitle(title);
  const fromTitle = new Set<ArchetypeId>();
  for (const [id, re] of KEYWORD_MATCHERS) {
    if (re.test(norm)) fromTitle.add(id);
  }
  if (fromTitle.size > 0) return [...fromTitle];

  const lowered = genres.map((g) => g.trim().toLowerCase());
  const out = new Set<ArchetypeId>();
  for (const [needle, id] of GENRE_RULES) {
    if (lowered.some((g) => g.includes(needle))) out.add(id);
  }
  // Fallbacks: only used when nothing else matched.
  if (out.size === 0 && lowered.includes("action")) out.add("adventure");
  if (out.size === 0 && lowered.some((g) => g.includes("indie"))) out.add("indie");
  return [...out];
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

const STATUS_WEIGHT: Record<PlayStatus, number> = {
  completed: 3,
  playing: 2,
  on_hold: 1,
  dropped: 0.5,
  plan_to_play: 0,
};

const HIGH_SCORE = 8;

/** Computes the user's gamer personality from their played games. */
export function computePersonality(games: PlayedGameLite[]): PersonalityResult {
  const raw = new Map<ArchetypeId, number>();
  let gamesCounted = 0;

  for (const g of games) {
    let weight = STATUS_WEIGHT[g.play_status] ?? 0;
    if (weight > 0 && typeof g.score === "number" && g.score >= HIGH_SCORE) weight += 1;
    if (weight <= 0) continue;

    const ids = classifyGame(g.title, g.genres);
    if (ids.length === 0) continue;

    gamesCounted++;
    const perArchetype = weight / ids.length;
    for (const id of ids) raw.set(id, (raw.get(id) ?? 0) + perArchetype);
  }

  const total = [...raw.values()].reduce((sum, w) => sum + w, 0);
  const breakdown = [...raw.entries()]
    .filter(([, w]) => w > 0)
    .map(([id, weight]) => ({ archetype: ARCHETYPES[id], weight, share: weight / total }))
    .sort((a, b) => b.weight - a.weight || a.archetype.id.localeCompare(b.archetype.id));

  if (total <= 0 || breakdown.length === 0) {
    return {
      primary: null,
      secondary: null,
      isJack: false,
      title: "Newcomer",
      subtitle: "",
      breakdown: [],
      gamesCounted,
    };
  }

  const top = breakdown[0].share;
  const second = breakdown[1]?.share ?? 0;
  const isJack = top < 0.25 || (breakdown.length >= 4 && top - second <= 0.05);

  const primary = breakdown[0].archetype;
  const secondary = breakdown[1]?.archetype ?? null;

  let subtitle = "";
  if (isJack) subtitle = JACK_OF_ALL.tagline;
  else if (secondary) subtitle = `with ${secondary.name} tendencies`;

  return {
    primary,
    secondary,
    isJack,
    title: isJack ? JACK_OF_ALL.name : primary.name,
    subtitle,
    breakdown,
    gamesCounted,
  };
}
