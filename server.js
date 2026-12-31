/**
 * ROUTE — serveur (API + application)
 * ----------------------------------------------------------------------
 * Un seul programme Node.js, aucune dépendance à installer :
 *   /          -> application CLIENT      (commander une course)
 *   /driver    -> application CHAUFFEUR   (code d’accès requis si DRIVER_CODE est défini)
 *   /admin     -> tableau de bord ADMIN   (clé requise si ADMIN_KEY est défini)
 *   /api/...   -> l’API utilisée par les trois
 *
 * Réglages (variables d’environnement, tous facultatifs) :
 *   APP_NAME      nom de l’appli affiché partout   (défaut : Centrale Drivers)
 *   THEME         ambiance : coral (corail sur bleu nuit, défaut), gold (noir et or), mono (noir et blanc), royal (bleu royal et blanc), forest (vert forêt, clair), light (clair), dark (sombre bleuté), navy (bleu profond) ou auto (suit le téléphone)
 *   ACCENT_COLOR  couleur principale à la place de celle du thème, ex. #2563EB
 *   COMPANY_NAME, COMPANY_ADDRESS, COMPANY_SIRET, COMPANY_TVA, COMPANY_PHONE, COMPANY_EMAIL   infos de l’entreprise sur le bon de commande
 *   ESTIMATE_DISCOUNT_PERCENT  fourchette d’estimation du prix : le prix affiché moins ce % (défaut 10)
 *   MAP_PROVIDER, MAP_CLIENT_STYLE  fond des cartes du client : « auto » (Plan IGN gratuit, ou CARTO si clé), « osm », « ign » ; MAP_CLIENT_STYLE=theme pour suivre le thème sombre
 *   CARTO_API_KEY  clé gratuite CARTO (carto.com/basemaps/apikey) : active une carte sombre/claire de meilleure qualité
 *   MAP_TILE_URL, MAP_TILE_URL_DARK, MAP_TILE_ATTRIBUTION  autre fournisseur de cartes (modèle d’adresse avec {z}/{x}/{y})
 *   GEOCODE_URL, NOMINATIM_URL  services de propositions d’adresses (par défaut : IGN Géoplateforme, gratuit et sans clé, puis OpenStreetMap)
 *   TRACK_LINK_HOURS  durée de validité du lien de suivi après la fin de la course (défaut 12 heures)
 *   OWNER_PRIORITY_SECONDS  priorité du propriétaire : s’il est en ligne, il voit les nouvelles courses en premier pendant ce délai (défaut 30 ; 0 = désactivé)
 *   VAPID_SUBJECT  contact pour les notifications push (défaut : l’adresse du site)
 *   SMS_PROVIDER  service d’envoi de SMS : twilio ou brevo (vide = SMS envoyés depuis votre téléphone)
 *   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM   identifiants Twilio (TWILIO_FROM = numéro ou nom d’expéditeur)
 *   BREVO_API_KEY  clé Brevo ; SMS_SENDER  nom d’expéditeur affiché (11 caractères max)
 *   SMS_DAILY_LIMIT  nombre maximum de SMS automatiques par jour (défaut 200)
 *   ADMIN_KEY     clé pour ouvrir /admin           (À DÉFINIR en production)
 *   DRIVER_CODE   code que les chauffeurs saisissent (À DÉFINIR en production)
 *   COMMISSION    part de la plateforme, ex. 0.15
 *   BASE_FARE     prise en charge en €, ex. 3.5
 *   PRICE_PER_KM  prix au km en €, ex. 1.35
 *   MIN_FARE      prix minimum d’une course en €, ex. 8
 *   BOOKING_FEE   frais de réservation en € (défaut 3), seulement pour une course réservée à l’avance
 *   BOOKING_LEAD_MINUTES  délai minimum avant la prise en charge pour que les frais s’appliquent (défaut 30)
 *   NIGHT_START   début du tarif de nuit, heure (défaut 19)
 *   NIGHT_END     fin du tarif de nuit, heure (défaut 7)
 *   NIGHT_PRICE_PER_KM  prix au km pendant la nuit, en € (défaut 2.8), à la place de PRICE_PER_KM
 *   TIMEZONE      fuseau horaire pour la nuit (défaut Europe/Paris)
 *   VEHICLE_XL_PERCENT   supplément de la catégorie XL en % (défaut 20) ; tous les chauffeurs peuvent prendre toutes les catégories
 *   VEHICLE_VAN_PERCENT  supplément de la catégorie Van en % (défaut 40)
 *   SEARCH_MINUTES  minutes avant l’expiration d’une demande sans chauffeur (défaut 10)
 *   DATA_DIR      dossier où écrire db.json (un disque persistant pour garder les données)
 *   PORT          port d’écoute (fourni par l’hébergeur)
 * ----------------------------------------------------------------------
 */
const http = require("node:http");
const https = require("node:https");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const PORT = process.env.PORT || 3001;
const DATA_DIR = process.env.DATA_DIR || __dirname;
const DB_FILE = path.join(DATA_DIR, "db.json");
const ADMIN_KEY = process.env.ADMIN_KEY || "";
const DRIVER_CODE = process.env.DRIVER_CODE || "";
const COMMISSION = Number(process.env.COMMISSION || 0.15);
// Sites externes autorisés à envoyer une commande (ex. site de Bayonne) ; variable BOOKING_ORIGINS = adresses séparées par des virgules
const BOOKING_ORIGINS = String(process.env.BOOKING_ORIGINS || "https://centrale-drivers-bayonne.netlify.app").split(",").map((x) => x.trim()).filter(Boolean);
const BASE_FARE = Number(process.env.BASE_FARE || 3.5);
const PRICE_PER_KM = Number(process.env.PRICE_PER_KM || 1.35);
const MIN_FARE = Number(process.env.MIN_FARE || 8);
const envNum = (name, def) => { const v = process.env[name]; const n = v === undefined || v === "" ? def : Number(v); return Number.isFinite(n) && n >= 0 ? n : def; };
const BOOKING_FEE = envNum("BOOKING_FEE", 3);
const LEAD_MS = envNum("BOOKING_LEAD_MINUTES", 30) * 60 * 1000;
const ESTIMATE_PERCENT = Math.min(50, envNum("ESTIMATE_DISCOUNT_PERCENT", 10));
const OWNER_PRIORITY_MS = envNum("OWNER_PRIORITY_SECONDS", 30) * 1000;
const TRACK_LINK_MS = Math.max(0.0005, envNum("TRACK_LINK_HOURS", 12)) * 3600 * 1000;
const AVAILABLE_MAX_MS = envNum("AVAILABLE_MAX_MINUTES", 720) * 60 * 1000; // un chauffeur « disponible » sans nouvelles pendant 12 h est considéré hors ligne
const PUSH_ALLOW_LOCAL = process.env.PUSH_ALLOW_LOCAL === "1"; // tests uniquement
const NIGHT_START = Math.min(23, Math.floor(envNum("NIGHT_START", 19)));
const NIGHT_END = Math.min(23, Math.floor(envNum("NIGHT_END", 7)));
const NIGHT_PRICE_PER_KM = envNum("NIGHT_PRICE_PER_KM", 2.8);
const LONG_RIDE_MIN = envNum("LONG_RIDE_MIN", 30);          // au-delà de 30 min de trajet…
const LONG_RIDE_PER_MIN = envNum("LONG_RIDE_PER_MIN", 0.58); // …+0,58 € par minute en plus
const FAR_PICKUP_KM = envNum("FAR_PICKUP_KM", 10);          // prise en charge à plus de 10 km de Toulouse…
const FAR_PICKUP_FEE = envNum("FAR_PICKUP_FEE", 2);         // …+2 € de frais
const TOULOUSE = { lat: 43.6045, lng: 1.4442 };
function kmFromToulouse(p) {
  if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return 0;
  const R = 6371, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(p.lat - TOULOUSE.lat), dLng = rad(p.lng - TOULOUSE.lng);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(TOULOUSE.lat)) * Math.cos(rad(p.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
let TZ = process.env.TIMEZONE || "Europe/Paris";
try { new Intl.DateTimeFormat("en-GB", { timeZone: TZ }); } catch (e) { TZ = "Europe/Paris"; }
const SEARCH_MS = Number(process.env.SEARCH_MINUTES || 10) * 60 * 1000;
const SOON_MS = 30 * 60 * 1000; // une course est « immédiate » si elle est à moins de 30 min
const ONLINE_WINDOW_MS = 15 * 1000; // un chauffeur est « en ligne » s’il a interrogé le serveur il y a moins de 15 s

// Nom et couleur de l’appli (modifiables depuis Render, sans toucher au code)
const APP_NAME = String(process.env.APP_NAME || "Centrale Drivers").replace(/[\u0000-\u001f<>"'&\\]/g, "").trim().slice(0, 30) || "M-Drivers";
const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

// Ambiances (couleurs vérifiées pour rester lisibles : texte et boutons à fort contraste)
const THEMES = {
  forest: { scheme: "light", page: "#DCE6E1", ink: "#F3F7F5", surface: "#FFFFFF", raised: "#E7EFEB", line: "#C5D3CC", text: "#18302A", muted: "#4F635C", accent: "#1D6B4A", teal: "#1D6B4A", onTeal: "#FFFFFF", danger: "#C81E1E", mapFilter: "none" },
  royal: { scheme: "dark", page: "#0B0F45", ink: "#161E6A", surface: "#1F2B8A", raised: "#121956", line: "#4153C4", text: "#FFFFFF", muted: "#C6CDF4", accent: "#FFFFFF", teal: "#6EE7B7", onTeal: "#05352B", danger: "#FF9C8C", mapFilter: "invert(0.92) hue-rotate(180deg) saturate(0.8)" },
  mono: { scheme: "dark", page: "#050506", ink: "#0C0C0E", surface: "#161618", raised: "#202024", line: "#38383E", text: "#FFFFFF", muted: "#B8B8C0", accent: "#FFFFFF", teal: "#38D9A9", onTeal: "#052E22", danger: "#FF7B6B", mapFilter: "invert(0.92) hue-rotate(180deg) saturate(0.4)" },
  coralday: { scheme: "light", page: "#E6E9F1", ink: "#F5F6FA", surface: "#FFFFFF", raised: "#ECEFF6", line: "#D2D8E6", text: "#111A3C", muted: "#5A6485", accent: "#1A2350", cta: "#E8947F", teal: "#1A2350", onTeal: "#FFFFFF", danger: "#C81E1E", mapFilter: "none" },
  coral: { scheme: "dark", page: "#080C12", ink: "#0F151D", surface: "#1A2230", raised: "#111823", line: "#2C3748", text: "#F4F6F9", muted: "#A3AEBF", accent: "#E8947F", teal: "#34D3A6", onTeal: "#052E22", danger: "#FF7B6B", mapFilter: "invert(0.92) hue-rotate(180deg) saturate(0.7)" },
  gold: { scheme: "dark", page: "#030304", ink: "#0B0B0E", surface: "#17171C", raised: "#24242B", line: "#3D3D48", text: "#F8F6F0", muted: "#BDB8AB", accent: "#E0B53A", teal: "#38D9A9", onTeal: "#052E22", danger: "#FF7B6B", mapFilter: "invert(0.92) hue-rotate(180deg) saturate(0.7)" },
  light: { scheme: "light", page: "#E3EAF5", ink: "#F4F7FC", surface: "#FFFFFF", raised: "#E8EFFB", line: "#C3CFE3", text: "#0B1B33", muted: "#4A5873", accent: "#2563EB", teal: "#0B7F57", onTeal: "#FFFFFF", danger: "#C81E1E", mapFilter: "none" },
  dark: { scheme: "dark", page: "#04060B", ink: "#0E131D", surface: "#18202F", raised: "#243049", line: "#3B4A68", text: "#F5F8FC", muted: "#B4C0D4", accent: "#5AA6FF", teal: "#38D9A9", onTeal: "#052E22", danger: "#FF7B6B", mapFilter: "invert(0.92) hue-rotate(180deg) saturate(0.7)" },
  navy: { scheme: "dark", page: "#051233", ink: "#0B2559", surface: "#12357A", raised: "#1B4799", line: "#4D77C9", text: "#FFFFFF", muted: "#C9D9F8", accent: "#FFC83D", teal: "#5CF2C8", onTeal: "#05352B", danger: "#FF9C8C", mapFilter: "invert(0.92) hue-rotate(180deg) saturate(0.7)" },
};
THEMES.coralnight = { scheme: "dark", page: "#080C12", ink: "#0F151D", surface: "#1A2230", raised: "#111823", line: "#2C3748", text: "#F4F6F9", muted: "#A3AEBF", accent: "#E8947F", cta: "#E8947F", teal: "#E8947F", onTeal: "#1A0F0B", danger: "#FF7B6B", mapFilter: "invert(0.92) hue-rotate(180deg) saturate(0.7)" }; // pas de vert : bleu nuit / blanc / corail, comme le site
THEMES.daynight = THEMES.coralday; // « jour / nuit » : vert forêt (clair) le jour, corail (sombre) la nuit, selon le réglage du téléphone
const themeRoot = (name, acc, tealToAccent) => {
  if (name === "daynight") {
    const day = tokensFor("coralday", acc, tealToAccent), night = tokensFor("coralnight", acc, tealToAccent);
    // --modes:1 = l'appli affiche le bouton Auto / Jour / Nuit ; data-mode force le jour ou la nuit
    return ":root{" + day + ";--modes:1;color-scheme:light}@media (prefers-color-scheme: dark){:root{" + night + ";color-scheme:dark}}"
      + ':root[data-mode="day"]{' + day + ";color-scheme:light}:root[data-mode=\"night\"]{" + night + ";color-scheme:dark}";
  }
  return ":root{" + tokensFor(name, acc, tealToAccent) + ";color-scheme:" + THEMES[name].scheme + "}";
};
const THEME = ["auto", "daynight", "coral", "gold", "mono", "royal", "forest", "light", "dark", "navy"].includes(process.env.THEME) ? process.env.THEME : "coral";
// Couleur d'accent réservée au CLIENT (réservation + page de suivi) : désactivée par défaut (le client a les mêmes couleurs que le chauffeur et l'admin) ; CLIENT_ACCENT=#RRGGBB pour lui donner une couleur à part.
const CLIENT_ACCENT = /^#[0-9a-fA-F]{6}$/.test(process.env.CLIENT_ACCENT || "") ? process.env.CLIENT_ACCENT : (process.env.CLIENT_ACCENT || "").toLowerCase() === "none" ? null : null;
const ACCENT_ENV = /^#[0-9a-fA-F]{6}$/.test(process.env.ACCENT_COLOR || "") ? process.env.ACCENT_COLOR : null;
function tokensFor(name, accentOv, tealToAccent) {
  let t = THEMES[name];
  if (tealToAccent && accentOv) { const r0 = hexToRgb(accentOv), dk = hexToRgb(t.scheme === "dark" ? t.ink : "#0B1B33"); t = { ...t, teal: accentOv, onTeal: contrast(r0, dk) >= contrast(r0, [255, 255, 255]) ? "rgb(" + dk.join(",") + ")" : "#FFFFFF" }; }
  const accent = accentOv || ACCENT_ENV || t.accent;
  const rgb = hexToRgb(accent);
  const dim = "#" + rgb.map((v) => Math.round(v * 0.55).toString(16).padStart(2, "0")).join("");
  const darkText = hexToRgb(t.scheme === "dark" ? t.ink : "#0B1B33"), white = [255, 255, 255];
  const onAccent = contrast(rgb, darkText) >= contrast(rgb, white) ? "rgb(" + darkText.join(",") + ")" : "#FFFFFF"; // texte lisible sur la couleur principale
  const soft = (hex, a) => "rgba(" + hexToRgb(hex).join(",") + "," + a + ")";
  return [
    "--page:" + t.page, "--ink:" + t.ink, "--surface:" + t.surface, "--raised:" + t.raised, "--line:" + t.line, "--text:" + t.text, "--muted:" + t.muted,
    "--cta:" + (t.cta || accent) + ";--on-cta:" + (t.cta ? "#1A1400" : onAccent) + ";--amber:" + accent, "--amber-soft:" + soft(accent, 0.16), "--amber-dim:" + dim, "--on-accent:" + onAccent,
    "--teal:" + t.teal, "--teal-soft:" + soft(t.teal, 0.18), "--on-teal:" + t.onTeal,
    "--danger:" + t.danger, "--danger-soft:" + soft(t.danger, 0.16), "--danger-line:" + soft(t.danger, 0.45), "--map-filter:" + t.mapFilter,
  ].join(";");
}
const THEME_CSS = THEME === "auto"
  ? ":root{" + tokensFor("light") + ";color-scheme:light}@media (prefers-color-scheme: dark){:root{" + tokensFor("dark") + ";color-scheme:dark}}"
  : themeRoot(THEME);
const THEME_COLOR = THEMES[THEME === "auto" ? "light" : THEME].ink;


// ---- fonds de carte
//  - cartes du CLIENT (carte des chauffeurs proches, suivi) : fond clair comme Uber ou Bolt : Plan IGN gratuit (sans clé), ou CARTO « voyager » avec une clé ;
//  - cartes de l'admin et du chauffeur : OpenStreetMap (avec filtre sombre), ou CARTO avec une clé.
//  Si le fond choisi ne répond pas, l'appli bascule toute seule sur OpenStreetMap.
const MAP_KEY = process.env.CARTO_API_KEY || "";
const MAP_PROVIDER = ["auto", "osm", "ign"].includes(process.env.MAP_PROVIDER) ? process.env.MAP_PROVIDER : "auto";
const OSM_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const IGN_URL = "https://data.geopf.fr/wmts?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile&STYLE=normal&FORMAT=image/png&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&TILEMATRIXSET=PM&TILEMATRIX={z}&TILECOL={x}&TILEROW={y}";
function tilesFor(dark) {
  const custom = process.env.MAP_TILE_URL || "", customDark = process.env.MAP_TILE_URL_DARK || "";
  const k = encodeURIComponent(MAP_KEY);
  const light = custom || (MAP_KEY ? "https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=" + k : MAP_PROVIDER === "ign" ? IGN_URL : OSM_URL);
  const darkU = customDark || (MAP_KEY && !custom ? "https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png?key=" + k : "");
  const attr = process.env.MAP_TILE_ATTRIBUTION || (MAP_KEY && !custom ? "© OpenStreetMap contributors © CARTO" : light === IGN_URL ? "Carte © IGN/Geoplateforme" : "© OpenStreetMap contributors");
  if (dark && darkU) return { url: darkU, attr, native: true, tone: "dark" };
  return { url: light, attr, native: !dark, tone: dark ? "dark" : "light" };   // native = true : déjà dans la bonne ambiance (pas de filtre d'inversion)
}
function tilesClient() {
  const custom = process.env.MAP_TILE_URL || "", k = encodeURIComponent(MAP_KEY);
  const url = custom || (MAP_KEY ? "https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=" + k : MAP_PROVIDER === "osm" ? OSM_URL : IGN_URL);
  const attr = process.env.MAP_TILE_ATTRIBUTION || (MAP_KEY && !custom ? "© OpenStreetMap contributors © CARTO" : url === IGN_URL ? "Carte © IGN/Geoplateforme" : "© OpenStreetMap contributors");
  return { url, attr, native: true, tone: "light" };
}
const TILES_JSON = JSON.stringify({ light: tilesFor(false), dark: tilesFor(true), ...(process.env.MAP_CLIENT_STYLE === "theme" ? {} : { client: tilesClient() }) }).replace(/</g, "\\u003c");

// ---- plusieurs sites (marques) : nom, couleurs et téléphone propres à chaque site, mêmes chauffeurs et même admin
const SITE_THEMES = ["daynight", "coral", "gold", "mono", "royal", "forest", "light", "dark", "navy"];
const siteCss = (site) => themeRoot("daynight", null); // une seule palette (jour / nuit) pour tous les sites, clients et chauffeurs
const siteCssOld = (site) => {
  const own = /^#[0-9a-fA-F]{6}$/.test(site.accent || "") ? site.accent : null;
  return own ? themeRoot(site.theme, own) : site.theme === "daynight" && CLIENT_ACCENT ? themeRoot(site.theme, CLIENT_ACCENT, true) : themeRoot(site.theme, null);
};
const siteBySlug = (slug) => (slug ? db.sites.find((x) => x.slug === String(slug).toLowerCase()) || null : null);
const siteByHost = (host) => { const h = String(host || "").toLowerCase().replace(/:\d+$/, ""); return h ? db.sites.find((x) => x.host && x.host === h) || null : null; };
const slugify = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);

const ICON_192 = Buffer.from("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", "base64");
const ICON_512 = Buffer.from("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", "base64");

/* ---------------- Stockage ---------------- */
function loadDb() {
  try {
    const d = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    return { rides: d.rides || {}, drivers: d.drivers || {}, counter: d.counter || 0, events: d.events || [], adminPush: d.adminPush || [], vapid: d.vapid || null, externals: d.externals || [], admins: d.admins || [], sites: d.sites || [], ownerId: d.ownerId || null, logos: d.logos || {}, messages: d.messages || [] };
  } catch (e) {
    return { rides: {}, drivers: {}, counter: 0, events: [], adminPush: [], vapid: null, externals: [], admins: [], sites: [], ownerId: null, logos: {}, messages: [] };
  }
}
let db = loadDb();
let saveTimer = null;
function saveNow() {
  clearTimeout(saveTimer);
  try {
    const tmp = DB_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  } catch (e) {
    console.error("Sauvegarde impossible :", e.message);
  }
}
function saveDb() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 300);
}
process.on("SIGTERM", () => { saveNow(); process.exit(0); });

/* ---------------- Utilitaires ---------------- */
const round2 = (n) => Math.round(n * 100) / 100;
// Gamme de véhicules : Berline (prix de base), XL et Van (supplément en %)
const CLASSES = [
  { key: "berline", label: "Berline", percent: 0, rank: 0 },
  { key: "xl", label: "XL", percent: envNum("VEHICLE_XL_PERCENT", 20), rank: 1 },
  { key: "van", label: "Van", percent: envNum("VEHICLE_VAN_PERCENT", 40), rank: 2 },
];
const classOf = (k) => CLASSES.find((c) => c.key === k) || CLASSES[0];

// Heure locale (fuseau TIMEZONE) d’un instant, pour savoir si c’est la nuit
const hourIn = (ts) => parseInt(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: TZ }).format(new Date(ts)), 10);
const isNightAt = (ts) => { const h = hourIn(ts); return NIGHT_START > NIGHT_END ? h >= NIGHT_START || h < NIGHT_END : h >= NIGHT_START && h < NIGHT_END; };
// Prix d’une course : prise en charge + kilomètres (au prix de nuit entre NIGHT_START et NIGHT_END), avec le minimum de course,
// + supplément de catégorie, + frais de réservation seulement si la course est réservée au moins LEAD_MS avant la prise en charge.
// « at » = heure de prise en charge (vide = tout de suite) ; « nowTs » = instant du calcul.
function priceFor(km, at, cls, nowTs, ex) {
  const now = nowTs || Date.now();
  const c = classOf(cls);
  const night = isNightAt(at || now);
  const perKm = night ? NIGHT_PRICE_PER_KM : PRICE_PER_KM;
  const ride = round2(Math.max(MIN_FARE, BASE_FARE + km * perKm));
  const classAmt = round2((ride * c.percent) / 100);
  const advance = !!at && at - now >= LEAD_MS;
  const fee = advance ? round2(BOOKING_FEE) : 0;
  const mins = ex && Number(ex.durationMin) > 0 ? Number(ex.durationMin) : 0;
  const timeExtra = mins > LONG_RIDE_MIN ? round2((mins - LONG_RIDE_MIN) * LONG_RIDE_PER_MIN) : 0;
  const farKm = ex && Number.isFinite(ex.cityKm) ? ex.cityKm : ex && ex.pickup ? kmFromToulouse(ex.pickup) * 1.25 : 0;   // route ; à défaut, ligne droite +25 %
  const farFee = farKm > FAR_PICKUP_KM ? round2(FAR_PICKUP_FEE) : 0;
  const total = round2(ride + classAmt + fee + timeExtra + farFee);
  return { timeExtra, timeExtraMin: timeExtra ? Math.round(mins - LONG_RIDE_MIN) : 0, farFee, farKm: Math.round(farKm), fare: total, estLow: Math.floor(total * (1 - ESTIMATE_PERCENT / 100)), estHigh: Math.ceil(total), ride, perKm, classKey: c.key, classLabel: c.label, classPercent: c.percent, classAmt, isNight: night, nightPerKm: NIGHT_PRICE_PER_KM, fee, advance };
}
const fareFor = (km, at, cls, nowTs) => priceFor(km, at, cls, nowTs).fare;

/* ---------- Réduction « prochain trajet » : un code par course terminée, utilisable une seule fois ---------- */
const PROMO_PCT = Math.min(50, Math.max(0, envNum("PROMO_PCT", 10))), PROMO_DAYS = Math.max(1, envNum("PROMO_DAYS", 30));
const PROMO_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function promoCodeOf(r) {   // le code de CETTE course terminée (créé la première fois qu'on le demande) ; pas de code sur une course déjà réduite
  if (PROMO_PCT <= 0 || r.status !== "completed" || r.discountPct) return null;
  if (!r.promoCode) {
    let c = ""; const b = crypto.randomBytes(8); for (let i = 0; i < 8; i++) c += PROMO_CHARS[b[i] % PROMO_CHARS.length];
    r.promoCode = c; r.promoUnlocked = true; r.promoExpires = (r.completedAt || Date.now()) + PROMO_DAYS * 86400000; saveDb();
  }
  return r.promoCode;
}
function promoFind(code) {
  const c = String(code || "").toUpperCase();
  if (!/^[A-Z2-9]{8}$/.test(c)) return null;
  const src = Object.values(db.rides).find((x) => x.promoCode === c);
  return src && src.promoUnlocked && !src.promoUsedAt && src.promoExpires > Date.now() ? src : null;
}
function applyPromo(pr, pct) {   // même calcul de prix, puis la réduction sur le total
  const k = 1 - pct / 100, fare = round2(pr.fare * k);
  return { ...pr, fare, estLow: Math.floor(pr.estLow * k), estHigh: Math.ceil(pr.estHigh * k), promoPct: pct, fareBefore: pr.fare, discountAmt: round2(pr.fare - fare) };
}
const clean = (s, max) => (typeof s === "string" ? s.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max) : "");
const isNum = (n) => typeof n === "number" && Number.isFinite(n);

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(data));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => { raw += c; if (raw.length > 20000) { reject(new Error("Requête trop volumineuse")); req.destroy(); } });
    req.on("end", () => { if (!raw) return resolve({}); try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error("JSON invalide")); } });
    req.on("error", reject);
  });
}
function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function ipOf(req) {
  return String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "?").split(",")[0].trim();
}
const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > windowMs) hits.delete(k);
  return list.length > max;
}
function driverAuthOk(req) {
  if (!DRIVER_CODE) return true;
  if (same(req.headers["x-driver-code"] || "", DRIVER_CODE)) return true;
  // le propriétaire (clé administrateur) est aussi chauffeur : il peut prendre des courses pour lui-même
  return !!ADMIN_KEY && req.headers["x-admin-key"] !== undefined && same(String(req.headers["x-admin-key"]), ADMIN_KEY);
}
/* ---------- Équipe admin : la clé principale (ADMIN_KEY) = propriétaire ; chaque autre personne a sa propre clé ---------- */
const { AsyncLocalStorage } = require("node:async_hooks");
const actorStore = new AsyncLocalStorage();
const KEY_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const keyNorm = (k) => String(k || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const keyHash = (k) => crypto.createHash("sha256").update("route-admin-team|" + keyNorm(k)).digest("hex");
function newTeamKey() { let c = ""; const b = crypto.randomBytes(12); for (let i = 0; i < 12; i++) c += KEY_CHARS[b[i] % KEY_CHARS.length]; return c.slice(0, 4) + "-" + c.slice(4, 8) + "-" + c.slice(8); }
function adminWho(req) {   // qui ouvre l'administration : le propriétaire, un membre de l'équipe, ou personne
  if (!ADMIN_KEY) return { id: "owner", name: "Admin", role: "owner" };
  const k = String(req.headers["x-admin-key"] || "");
  if (!k) return null;
  if (same(k, ADMIN_KEY)) return { id: "owner", name: "Admin", role: "owner" };
  const h = keyHash(k), m = (db.admins || []).find((x) => x.keyHash === h);
  if (!m) return null;
  if (!m.lastSeen || Date.now() - m.lastSeen > 60 * 1000) { m.lastSeen = Date.now(); saveDb(); }
  return { id: m.id, name: m.name, role: m.role === "manager" ? "manager" : "full" };
}
const adminAuthOk = (req) => !!adminWho(req);
const actorName = () => { const st = actorStore.getStore(); return st && st.who ? st.who.name : ""; };
function denyIfBad(req, res, ok, msg) {
  if (ok) return false;
  if (limited("auth:" + ipOf(req), 30, 10 * 60 * 1000)) { sendJson(res, 429, { error: "Trop de tentatives, réessayez plus tard." }); return true; }
  sendJson(res, 401, { error: msg });
  return true;
}

function expireOld() {
  const now = Date.now();
  let changed = false;
  for (const r of Object.values(db.rides)) {
    const deadline = r.pickupAt ? r.pickupAt + 15 * 60 * 1000 : (r.republishedAt || r.createdAt) + (r.adminOnly ? Math.max(SEARCH_MS, 30 * 60 * 1000) : SEARCH_MS);
    if (r.status === "searching" && now > deadline) { r.status = "expired"; r.expiredAt = now; changed = true; addEvent("expired", r, "Personne n’a pris la course " + r.number + " (" + rideLine(r) + ")", "Aucun chauffeur"); }
  }
  if (changed) saveDb();
}
function touchDriver(id, name, markOnline = true) {
  if (!id) return;
  const d = db.drivers[id] || { id, lastSeen: 0 };
  d.name = clean(name, 40) || d.name || "Chauffeur";
  if (markOnline) d.lastSeen = Date.now();
  db.drivers[id] = d;
}

const isSoon = (r, now) => !r.pickupAt || r.pickupAt <= now + SOON_MS;
const isCurrent = (r, now) => r.status === "in_progress" || (r.status === "accepted" && isSoon(r, now));
const driverIsBusy = (driverId) => { const now = Date.now(); return Object.values(db.rides).some((x) => x.driverId === driverId && isCurrent(x, now)); };


/* ---------------- Notifications push (Web Push, sans dépendance) ---------------- */
const b64u = (buf) => Buffer.from(buf).toString("base64url");
const unb64u = (str) => Buffer.from(String(str), "base64url");
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || process.env.RENDER_EXTERNAL_URL || "mailto:contact@example.com";

// Clés VAPID : calculées à partir de ADMIN_KEY / DRIVER_CODE (donc stables même si le serveur redémarre)
function makeVapid() {
  const seedSrc = process.env.VAPID_SECRET || (ADMIN_KEY || DRIVER_CODE ? "k:" + ADMIN_KEY + "|" + DRIVER_CODE : "");
  let d;
  if (seedSrc) d = crypto.createHash("sha256").update("route-vapid-v1|" + seedSrc).digest();
  else { if (!db.vapid) { db.vapid = crypto.randomBytes(32).toString("hex"); saveDb(); } d = Buffer.from(db.vapid, "hex"); }
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(d);
  const pub = ecdh.getPublicKey();
  const jwk = { kty: "EC", crv: "P-256", x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d: b64u(d) };
  return { pub, key: crypto.createPrivateKey({ key: jwk, format: "jwk" }) };
}
const VAPID = makeVapid();

function vapidHeader(endpoint) {
  const head = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: VAPID_SUBJECT }));
  const sig = crypto.sign("sha256", Buffer.from(head + "." + body), { key: VAPID.key, dsaEncoding: "ieee-p1363" });
  return "vapid t=" + head + "." + body + "." + b64u(sig) + ", k=" + b64u(VAPID.pub);
}
const hkdf = (salt, ikm, info, len) => Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, len));
// Chiffrement du message (RFC 8291, aes128gcm)
function encryptPayload(sub, plain) {
  const ua = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const asPub = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(ua);
  const ikm = hkdf(auth, secret, Buffer.concat([Buffer.from("WebPush: info\0"), ua, asPub]), 32);
  const salt = crypto.randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const enc = Buffer.concat([cipher.update(Buffer.concat([plain, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const head = Buffer.alloc(21);
  salt.copy(head, 0); head.writeUInt32BE(4096, 16); head[20] = 65;
  return Buffer.concat([head, asPub, enc]);
}
function sendPush(sub, payload, opts = {}) {
  return new Promise((resolve) => {
    try {
      const body = encryptPayload(sub, Buffer.from(JSON.stringify(payload)));
      const u = new URL(sub.endpoint);
      const lib = u.protocol === "http:" ? http : https;
      const req = lib.request({
        method: "POST", hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search, timeout: 8000,
        headers: { "Content-Type": "application/octet-stream", "Content-Encoding": "aes128gcm", "Content-Length": body.length, TTL: String(opts.ttl || 3600), Urgency: opts.urgency || "high", Authorization: vapidHeader(sub.endpoint) },
      }, (res) => { res.resume(); res.on("end", () => resolve({ status: res.statusCode })); });
      req.on("timeout", () => { req.destroy(); resolve({ status: 0 }); });
      req.on("error", () => resolve({ status: 0 }));
      req.end(body);
    } catch (e) { resolve({ status: 0 }); }
  });
}
const PUSH_HOSTS = [/(^|\.)googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
function pushEndpointOk(ep) {
  try {
    const u = new URL(ep);
    if (PUSH_ALLOW_LOCAL && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return true;
    return u.protocol === "https:" && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch (e) { return false; }
}
function validSubscription(sub) {
  if (!sub || typeof sub.endpoint !== "string" || !sub.keys || !pushEndpointOk(sub.endpoint)) return false;
  try { return unb64u(sub.keys.p256dh).length === 65 && unb64u(sub.keys.auth).length >= 16; } catch (e) { return false; }
}
// Envoie à une liste d'abonnements ; supprime ceux qui n'existent plus ; renvoie le nombre d'envois réussis
async function pushList(items, payload, opts) {
  let ok = 0;
  await Promise.all(items.map(async (it) => {
    const r = await sendPush(it.sub, payload, opts);
    if (r.status >= 200 && r.status < 300) ok++;
    else if (r.status === 404 || r.status === 410) { const i = it.holder.indexOf(it.sub); if (i >= 0) { it.holder.splice(i, 1); saveDb(); } }
  }));
  return ok;
}
const adminItems = () => db.adminPush.map((sub) => ({ holder: db.adminPush, sub }));

// Journal d'activité (visible dans l'admin) + notification à l'administrateur
// Prix final : fixé par le chauffeur, l'administration ou un associé (jamais par le client). Commission : part de l'entreprise.
const effFare = (r) => (r.finalFare > 0 ? r.finalFare : r.fare);
const commissionOf = (r) => round2(effFare(r) * (r.driver && r.driver.external ? (r.extCommissionPct || 0) / 100 : r.driverComPct != null ? r.driverComPct / 100 : COMMISSION));
function setFinalFare(r, amount, by) {
  const n = Number(amount);
  if (!(n > 0 && n <= 5000)) return "Prix invalide.";
  const v = round2(n);
  if (r.finalFare !== v) { r.finalFare = v; r.finalFareBy = by; addEvent("fare", r, "Prix final de la course " + r.number + " fixé à " + eur(v) + " par " + by + (r.driver && r.driver.external ? " · commission " + eur(commissionOf(r)) : "")); }
  return null;
}
const eurTbd = (n) => (n > 0 ? eur(n) : "prix à convenir");
const eur = (n) => (Math.round((n || 0) * 100) / 100).toFixed(2).replace(".", ",") + " €";
const shortLabel = (l) => String(l || "").split(",").slice(0, 2).join(",").trim();
const rideLine = (r) => shortLabel(r.pickup.label) + " → " + shortLabel(r.dropoff.label);
// Dans le journal : « (admin) » pour le propriétaire, « (associé) » pour un associé, rien pour les autres chauffeurs
const roleTag = (id) => (id && id === db.ownerId ? " (admin)" : id && db.drivers[id] && db.drivers[id].partner ? " (associé)" : "");
function addEvent(type, r, text, title) {
  const by = actorName();
  db.events.unshift({ ts: Date.now(), type, rideId: r.id, number: r.number, text, ...(by ? { by } : {}) });
  if (db.events.length > 200) db.events.length = 200;
  saveDb();
  if (title && db.adminPush.length) pushList(adminItems(), { title, body: text, tag: "ride-" + r.id + "-" + type, url: "/admin" }, { urgency: "normal" });
}

// Chauffeurs à prévenir pour une course (disponibles, pas occupés)
function eligibleDrivers(ride) {
  const now = Date.now();
  return Object.values(db.drivers).filter((d) => visibleTo(ride, d.id) && d.available && now - Math.max(d.lastSeen || 0, d.availableSince || 0) < AVAILABLE_MAX_MS
    && !(ride.declinedBy || []).includes(d.id) && !(isSoon(ride, now) && driverIsBusy(d.id)));
}
// Qui peut voir / prendre une course en attente : « adminOnly » = administration seule, « partnersOnly » = administration + associés
const isPartner = (id) => !!(id && (id === db.ownerId || (db.drivers[id] && db.drivers[id].partner)));
function visibleTo(r, driverId) {
  if (r.adminOnly) return driverId === db.ownerId;
  if (r.partnersOnly) return isPartner(driverId);
  return true;
}
// Priorité du propriétaire : s'il est en ligne (appli ouverte, pas en course), il voit les nouvelles courses en premier
function ownerHeld(ride, now) {
  if (!OWNER_PRIORITY_MS || !db.ownerId || ride.status !== "searching") return false;
  const since = ride.republishedAt || ride.createdAt;
  if (now - since >= OWNER_PRIORITY_MS) return false;
  const o = db.drivers[db.ownerId];
  if (!o || !isAvailable(o, now) || now - (o.lastSeen || 0) >= ONLINE_WINDOW_MS) return false;
  if ((ride.declinedBy || []).includes(o.id)) return false;
  if (isSoon(ride, now) && driverIsBusy(o.id)) return false;
  return true;
}
function announceRide(ride) {
  const now = Date.now();
  const held = ownerHeld(ride, now);
  let els = eligibleDrivers(ride);
  if (held) { els = els.filter((d) => d.id === db.ownerId); ride.priorityUntil = (ride.republishedAt || ride.createdAt) + OWNER_PRIORITY_MS; setTimeout(() => { const r = db.rides[ride.id]; if (r && r.status === "searching") announceRide(r); }, OWNER_PRIORITY_MS + 300); }
  else ride.priorityUntil = null;
  const already = ride.pushedTo || (ride.pushedTo = []);
  const withPush = els.filter((d) => (d.push || []).length && !already.includes(d.id));
  withPush.forEach((d) => already.push(d.id));
  ride.diffusion = { at: now, priority: held, available: els.length, withPush: withPush.length, appOpen: els.filter((d) => now - (d.lastSeen || 0) < ONLINE_WINDOW_MS).length, pushed: 0, names: els.map((d) => d.name) };
  saveDb();
  const when = ride.pickupAt ? " · " + new Date(ride.pickupAt).toLocaleString("fr-FR", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  const payload = { title: "Nouvelle course" + (ride.vehicleClass && ride.vehicleClass !== "berline" ? " · " + classOf(ride.vehicleClass).label : ""), body: rideLine(ride) + " · " + eur(ride.fare) + when, tag: "ride-" + ride.id, url: "/driver" };
  const items = withPush.flatMap((d) => d.push.map((sub) => ({ holder: d.push, sub })));
  if (items.length) pushList(items, payload, { urgency: "high", ttl: isSoon(ride, now) ? 600 : 3600 }).then((n) => { ride.diffusion.pushed = n; saveDb(); });
  return ride.diffusion;
}

// Bon de commande : réservé au chauffeur et à l'administration (lien avec jeton, jamais donné au client)
const BON_KEY = crypto.createHash("sha256").update("route-bon-v1|" + (process.env.VAPID_SECRET || (ADMIN_KEY || DRIVER_CODE ? ADMIN_KEY + "|" + DRIVER_CODE : db.vapid || ""))).digest();
const factureToken = (id) => crypto.createHmac("sha256", BON_KEY).update("facture:" + String(id)).digest("hex").slice(0, 24);
const bonToken = (id) => crypto.createHmac("sha256", BON_KEY).update(String(id)).digest("hex").slice(0, 24);

// Position du chauffeur et temps d'arrivée estimé (vol d'oiseau x 1,3, à 28 km/h de moyenne en ville)
function haversineKm(a, b) {
  const R = 6371, t = (d) => (d * Math.PI) / 180;
  const dLat = t(b.lat - a.lat), dLng = t(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// position du chauffeur d'une course : appli / GPS en arrière-plan, ou page du chauffeur extérieur
const posOf = (r) => (r.driver && r.driver.external ? r.extPos || null : r.driverId && db.drivers[r.driverId] ? db.drivers[r.driverId].pos || null : null);
function trackingFor(r, forClient) {
  if (!r.driverId || (r.status !== "accepted" && r.status !== "in_progress")) return null;
  const d = { pos: posOf(r) };
  if (!d.pos || Date.now() - d.pos.ts > 5 * 60 * 1000) return null;
  const target = r.status === "in_progress" ? r.dropoff : r.pickup;
  const km = Math.max(0.1, haversineKm(d.pos, target) * 1.3);
  const toward = r.status === "in_progress" ? "dropoff" : "pickup", min = Math.max(1, Math.round((km / 28) * 60));
  // le client ne reçoit jamais la position du chauffeur : seulement le temps d'approche
  if (forClient) return { driverPos: { ts: d.pos.ts }, eta: { min, toward } };
  return { driverPos: { lat: d.pos.lat, lng: d.pos.lng, ts: d.pos.ts }, eta: { min, km: Math.round(km * 10) / 10, toward } };
}

// Ce que voit chaque personne
function forClient(r) {
  const { declinedBy, clientPhone, diffusion, seenBy, trackToken: _tk, bonToken: _bon, notes: _n, notesBy: _nb, notesAt: _na, smsTo: _a, smsStatus: _b, smsError: _c, smsAt: _d, confirmedBy: _e, driverComPct: _dc, promoCode: _pc, promoExpires: _pe, promoUnlocked: _pu, promoUsedAt: _pa, promoUsedBy: _pb, promoFrom: _pf, ...rest } = r;
  return { ...rest, ...(trackingFor(r, true) || {}), promo: promoView(r) };
}
function forDriverList(r) {
  return { id: r.id, status: r.status, pickup: r.pickup, dropoff: r.dropoff, distanceKm: r.distanceKm, durationMin: r.durationMin, fare: r.fare, clientName: r.clientName, createdAt: r.createdAt, pickupAt: r.pickupAt || null, vehicleClass: r.vehicleClass || "berline", notes: r.notes || "", postedBy: r.postedBy ? r.postedBy.name : null, driverComPct: r.driverComPct != null ? r.driverComPct : null };
}
function forDriverFull(r) {
  const { declinedBy, diffusion, seenBy, rating: _rt, clientRating: _cr, ...rest } = r;   // les notes ne sont visibles que de l'administration
  // le lien de suivi client n'est donné qu'au propriétaire et aux associés (chauffeurs marqués « associé » par l'administration)
  const dd = r.driverId && db.drivers[r.driverId];
  const canShare = !!(r.driverId && (r.driverId === db.ownerId || (dd && dd.partner)));
  const out = { ...rest, canShare, bonToken: bonToken(r.id) };
  if (canShare) { out.trackToken = trackTokenOf(r); out.factureToken = factureToken(r.id); } else { delete out.trackToken; delete out.siteName; }
  out.signName = r.siteName || "";   // uniquement pour la pancarte d'accueil montrée au client (le nom du site reste caché ailleurs)
  return out;
}

/* ---------------- Routes API ---------------- */
function validPlace(p) {
  return p && typeof p === "object" && isNum(p.lat) && isNum(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && clean(p.label, 160);
}

// Vérifie et nettoie une commande ; renvoie { error } ou { data }
function parseRideBody(b) {
  if (!validPlace(b.pickup) || !validPlace(b.dropoff)) return { error: "Adresses invalides." };
  if (!isNum(b.distanceKm) || b.distanceKm <= 0 || b.distanceKm > 500) return { error: "Distance invalide." };
  const clientName = clean(b.clientName, 40);
  const clientPhone = clean(b.clientPhone, 20);
  if (!clientName || clientPhone.replace(/\D/g, "").length < 6) return { error: "Nom et téléphone requis." };
  let pickupAt = null;
  if (b.pickupAt !== undefined && b.pickupAt !== null && b.pickupAt !== "") {
    const t = Number(b.pickupAt), now = Date.now();
    if (!Number.isFinite(t) || t < now - 10 * 60 * 1000 || t > now + 60 * 24 * 3600 * 1000) return { error: "Date de prise en charge invalide." };
    pickupAt = t <= now + 5 * 60 * 1000 ? null : Math.round(t); // dans moins de 5 min = immédiat
  }
  return { data: {
    notes: clean(b.notes, 500),
    pickupAt,
    vehicleClass: classOf(b.vehicleClass).key,
    pickup: { label: clean(b.pickup.label, 160), lat: b.pickup.lat, lng: b.pickup.lng },
    dropoff: { label: clean(b.dropoff.label, 160), lat: b.dropoff.lat, lng: b.dropoff.lng },
    distanceKm: round2(b.distanceKm),
    durationMin: isNum(b.durationMin) ? Math.round(Math.max(1, Math.min(600, b.durationMin))) : null,
    cityKm: isNum(b.cityKm) && b.cityKm >= 0 && b.cityKm <= 500 ? round2(b.cityKm) : null,   // km par la route depuis le centre de Toulouse
    clientName, clientPhone,
  } };
}
let trackDirty = false;
const trackTokenOf = (r) => { if (!r.trackToken) { r.trackToken = crypto.randomBytes(12).toString("base64url"); trackDirty = true; } return r.trackToken; };
function newRide(data, fare, source, extra) {
  const id = crypto.randomUUID();
  db.counter = (db.counter || 0) + 1;
  const createdAt = Date.now();
  const number = "BC-" + new Date(createdAt).getFullYear() + "-" + String(db.counter).padStart(4, "0");
  const estimate = fare > 0 ? { low: Math.floor(fare * (1 - ESTIMATE_PERCENT / 100)), high: Math.ceil(fare) } : null;
  const ride = { id, number, status: "searching", ...data, fare, estimate, source, driverId: null, driver: null, declinedBy: [], seenBy: [], createdAt, trackToken: crypto.randomBytes(12).toString("base64url"), ...(extra || {}) };
  db.rides[id] = ride;
  saveDb();
  return ride;
}

async function createRide(req, res) {
  if (limited("ride:" + ipOf(req), 8, 60 * 60 * 1000)) return sendJson(res, 429, { error: "Trop de demandes. Réessayez plus tard." });
  const body = await readBody(req);
  const parsed = parseRideBody(body);
  if (parsed.error) return sendJson(res, 400, { error: parsed.error });
  const qa = Number(body.quotedAt), nowTs = Number.isFinite(qa) && qa <= Date.now() && Date.now() - qa < 15 * 60 * 1000 ? qa : Date.now();
  const waiting = Object.values(db.rides).filter((r) => r.status === "searching").length;
  if (waiting >= 50) return sendJson(res, 503, { error: "Service momentanément saturé." });
  let pr = priceFor(parsed.data.distanceKm, parsed.data.pickupAt, parsed.data.vehicleClass, nowTs, { durationMin: parsed.data.durationMin, pickup: parsed.data.pickup, cityKm: parsed.data.cityKm });
  const promoSrc = promoFind(body.promo);
  if (promoSrc) pr = applyPromo(pr, PROMO_PCT);
  const st = siteBySlug(body.site);
  const ride = newRide(parsed.data, pr.fare, "app", { pricing: pr, ...(promoSrc ? { discountPct: PROMO_PCT, discountAmt: pr.discountAmt, promoFrom: promoSrc.id } : {}), ...(st ? { siteId: st.id, siteName: st.name } : {}) });
  if (promoSrc) { promoSrc.promoUsedAt = Date.now(); promoSrc.promoUsedBy = ride.id; }
  ride.notes = ""; // les clients de l'appli ne laissent pas de note
  if (req.headers.origin && BOOKING_ORIGINS.includes(req.headers.origin) && parsed.data.notes) { ride.notes = parsed.data.notes; ride.notesBy = "Client (site)"; ride.notesAt = Date.now(); }   // site externe : la précision du client (vol, bagages…) est conservée
  ride.adminOnly = true; saveDb();   // toute commande arrive d'abord chez l'administration : elle choisit qui fait la course
  const resa = ride.pickupAt ? " pour le " + new Date(ride.pickupAt).toLocaleString("fr-FR", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  addEvent("created", ride, (ride.pickupAt ? "Réservation " : "Commande ") + ride.number + " de " + ride.clientName + resa + (st ? " (site " + st.name + ")" : "") + " · " + rideLine(ride) + " · " + eur(ride.fare) + " · à traiter par l’administration", "Nouvelle course · " + String(ride.clientName || "client").split(" ")[0]);
  sendJson(res, 201, forClient(ride));
}

// site choisi dans le formulaire (admin et associés) : sert à savoir de quelle marque vient la course
const siteExtra = (slug) => { const st = siteBySlug(slug); return st ? { siteId: st.id, siteName: st.name } : {}; };
// Course saisie par l’administrateur (appel téléphonique) : prix modifiable, envoyée aux chauffeurs en ligne
async function adminCreateRide(req, res) {
  const b = await readBody(req);
  const parsed = parseRideBody(b);
  if (parsed.error) return sendJson(res, 400, { error: parsed.error });
  const custom = Number(b.fare);
  const pr = priceFor(parsed.data.distanceKm, parsed.data.pickupAt, parsed.data.vehicleClass, undefined, { durationMin: parsed.data.durationMin, pickup: parsed.data.pickup, cityKm: parsed.data.cityKm });
  const noPrice = b.noPrice === true && !(custom > 0);   // prix facultatif : course sans prix, à convenir
  const useCustom = noPrice || (Number.isFinite(custom) && custom > 0 && custom <= 2000 && round2(custom) !== pr.fare);
  const ride = newRide(parsed.data, noPrice ? 0 : useCustom ? round2(custom) : pr.fare, "phone", { pricing: useCustom ? null : pr, customFare: useCustom, ...siteExtra(b.site) });
  if (ride.notes) { ride.notesBy = "Admin"; ride.notesAt = Date.now(); }
  ride.adminOnly = true; saveDb();   // saisie par l'admin : elle reste chez lui jusqu'à ce qu'il choisisse qui la fait
  addEvent("created", ride, "Course " + ride.number + " saisie · " + ride.clientName + " · " + rideLine(ride) + " · " + eurTbd(ride.fare));
  sendJson(res, 201, { ...ride, bonToken: bonToken(ride.id) });
}

// Course ajoutée par un chauffeur : à son nom, ou proposée aux autres dans la bourse (toBourse)
async function driverCreateRide(req, res) {
  const b = await readBody(req);
  const driverId = clean(b.driverId, 60);
  if (!driverId) return sendJson(res, 400, { error: "driverId requis" });
  if (limited("drvride:" + driverId, 40, 60 * 60 * 1000)) return sendJson(res, 429, { error: "Trop de courses ajoutées. Réessayez plus tard." });
  const parsed = parseRideBody(b);
  if (parsed.error) return sendJson(res, 400, { error: parsed.error });
  const custom = Number(b.fare);
  const pr = priceFor(parsed.data.distanceKm, parsed.data.pickupAt, parsed.data.vehicleClass, undefined, { durationMin: parsed.data.durationMin, pickup: parsed.data.pickup, cityKm: parsed.data.cityKm });
  const noPrice = b.noPrice === true && !(custom > 0);
  const useCustom = noPrice || (Number.isFinite(custom) && custom > 0 && custom <= 2000 && round2(custom) !== pr.fare);
  const fare = noPrice ? 0 : useCustom ? round2(custom) : pr.fare;
  const pricing = useCustom ? null : pr;
  const p = b.driver || {};
  const name = clean(p.name, 40) || "Chauffeur";
  touchDriver(driverId, name, false);
  // Une course commandée par un chauffeur part TOUJOURS à l'administration : il ne peut ni la faire lui-même, ni la proposer aux autres chauffeurs
  const ride = newRide(parsed.data, fare, "driver", { postedBy: { id: driverId, name }, declinedBy: [driverId], adminOnly: true, pricing, customFare: useCustom, ...(isPartner(driverId) ? siteExtra(b.site) : {}) });
  if (ride.notes) { ride.notesBy = name; ride.notesAt = Date.now(); }
  saveDb();
  addEvent("created", ride, name + " a commandé la course " + ride.number + " (" + rideLine(ride) + ") · " + eurTbd(ride.fare) + " · à traiter par la centrale", "Nouvelle course · " + name);
  sendJson(res, 201, forDriverFull(ride));
}

function bourse(req, res, url) {
  const driverId = clean(url.searchParams.get("driverId"), 60);
  touchDriver(driverId, url.searchParams.get("name"), false);
  expireOld();
  const all = Object.values(db.rides);
  const open = all.filter((r) => r.status === "searching" && (visibleTo(r, driverId) || (r.adminOnly && r.postedBy && r.postedBy.id === driverId)) && (driverId === db.ownerId || !ownerHeld(r, Date.now())))
    .sort((a, b) => (a.pickupAt || a.createdAt) - (b.pickupAt || b.createdAt))
    .map((r) => {
      const mine = !!(r.postedBy && r.postedBy.id === driverId);
      return {
        id: r.id, pickup: r.pickup, dropoff: r.dropoff, distanceKm: r.distanceKm, durationMin: r.durationMin, fare: r.fare,
        clientName: String(r.clientName || "").split(" ")[0], pickupAt: r.pickupAt || null, createdAt: r.createdAt, notes: r.notes || "",
        vehicleClass: r.vehicleClass || "berline",
        siteName: isPartner(driverId) ? r.siteName || null : null,   // le site d'origine : réservé à l'admin et aux associés
        postedBy: r.postedBy ? r.postedBy.name : null, mine, adminOnly: !!r.adminOnly, canDelete: mine && r.source === "driver",
      };
    });
  const reserved = all.filter((r) => r.driverId === driverId && r.status === "accepted")
    .sort((a, b) => (a.pickupAt || a.acceptedAt || 0) - (b.pickupAt || b.acceptedAt || 0)).map(forDriverFull);
  // les associés suivent (et peuvent faire avancer) les courses des chauffeurs extérieurs
  const external = isPartner(driverId) ? all.filter((r) => r.driver && r.driver.external && ["accepted", "in_progress"].includes(r.status))
    .sort((a, b) => (a.pickupAt || a.acceptedAt || 0) - (b.pickupAt || b.acceptedAt || 0))
    .map((r) => ({ id: r.id, number: r.number, status: r.status, pickup: r.pickup, dropoff: r.dropoff, pickupAt: r.pickupAt || null, createdAt: r.createdAt || null, completedAt: r.completedAt || null, clientName: r.clientName, clientPhone: r.clientPhone || "", notes: r.notes || "", vehicle: { vehicle: r.driver.vehicle || "", color: r.driver.color || "", plate: r.driver.plate || "" }, fare: r.fare, customFare: !!r.customFare, driverName: r.driver.name, finalFare: r.finalFare || null, commissionPct: r.extCommissionPct || 0, commission: commissionOf(r), enrouteAt: r.enrouteAt || null, arrivedAt: r.arrivedAt || null, driverPos: posOf(r) })) : [];
  sendJson(res, 200, { open, reserved, external, partner: isPartner(driverId) });
}
async function partnerExtAction(req, res) {
  const b = await readBody(req);
  const id = clean(b.driverId, 60);
  if (!isPartner(id)) return sendJson(res, 403, { error: "Réservé aux associés." });
  const r = db.rides[clean(b.rideId, 80)];
  if (!r || !r.driver || !r.driver.external) return sendJson(res, 404, { error: "Course introuvable" });
  const pname = ((db.drivers[id] && db.drivers[id].name) || "un associé") + roleTag(id);
  if (b.commissionPct !== undefined && b.commissionPct !== null) { const ce = setRideCommission(r, b.commissionPct, pname); if (ce) return sendJson(res, 400, { error: ce }); }
  if (b.fare !== undefined && b.fare !== "" && b.fare !== null) { const fe = setFinalFare(r, b.fare, pname); if (fe) return sendJson(res, 400, { error: fe }); }
  if (b.action === "fare" || b.action === "commission") { saveDb(); return sendJson(res, 200, { ok: true }); }
  if (!["enroute", "arrived", "start", "complete"].includes(b.action) || !extStep(r, b.action)) return sendJson(res, 409, { error: "Action impossible à ce stade." });
  saveDb();
  sendJson(res, 200, { ok: true });
}

// Retirer une annonce / annuler une course créée par le chauffeur
async function driverCancelRide(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  const driverId = clean(b.driverId, 60);
  if (!r.driverId || r.driverId !== driverId || r.status !== "accepted") return sendJson(res, 403, { error: "Vous ne pouvez pas annuler cette course." });
  const reason = clean(b.reason, 160);
  if (!reason) return sendJson(res, 400, { error: "Indiquez le motif." });
  r.status = "cancelled"; r.cancelledAt = Date.now(); r.cancelledBy = "driver"; r.cancelReason = reason;
  saveDb();
  addEvent("cancelled", r, "Course " + r.number + " annulée par le client : " + reason + " (" + rideLine(r) + ")", "Course annulée");
  sendJson(res, 200, forDriverFull(r));
}
async function withdrawRide(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  const driverId = clean(b.driverId, 60);
  const owner = r.source === "driver" && ((r.postedBy && r.postedBy.id === driverId) || r.driverId === driverId);
  if (!owner || (r.status !== "searching" && r.status !== "accepted")) return sendJson(res, 403, { error: "Vous ne pouvez pas annuler cette course." });
  r.status = "cancelled"; r.cancelledAt = Date.now();
  saveDb();
  addEvent("cancelled", r, "Course " + r.number + " annulée par le chauffeur (" + rideLine(r) + ")", "Course annulée");
  sendJson(res, 200, forDriverFull(r));
}

function getRide(req, res, id, url) {
  expireOld();
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  const asDriver = url.searchParams.get("driverId");
  if (asDriver && r.driverId === asDriver && driverAuthOk(req)) { touchDriver(asDriver, ""); return sendJson(res, 200, forDriverFull(r)); }
  sendJson(res, 200, forClient(r));
}

function cancelRide(req, res, id) {
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  if (r.status !== "searching" && r.status !== "accepted") return sendJson(res, 409, { error: "Cette course ne peut plus être annulée." });
  r.status = "cancelled"; r.cancelledAt = Date.now(); r.cancelledBy = "client";
  saveDb();
  addEvent("cancelled", r, "Course " + r.number + " annulée (" + rideLine(r) + ")", "Course annulée");
  sendJson(res, 200, forClient(r));
}

// --- note de fin de trajet (1 à 5 étoiles + commentaire) : donnée par le client, dans l'appli ou depuis son lien de suivi
function ratingStats(driverId) {
  let sum = 0, n = 0;
  for (const r of Object.values(db.rides)) if (r.driverId === driverId && r.status === "completed" && r.rating && r.rating.stars) { sum += r.rating.stars; n++; }
  return { ratingAvg: n ? Math.round((sum / n) * 10) / 10 : null, ratingCount: n };
}
const RATING_TAGS = ["Ponctuel", "Aimable", "Voiture propre", "Conduite agréable", "Professionnel", "Bon trajet", "Conduite brusque", "Retard", "Voiture à améliorer"];
function applyRating(r, b) {
  const n = Math.round(Number(b.rating));
  if (r.status !== "completed") return "Cette course n’est pas terminée.";
  if (!(n >= 1 && n <= 5)) return "Note impossible.";
  if (r.rating && Date.now() - r.rating.at > 24 * 3600 * 1000) return "La note ne peut plus être modifiée.";
  const tags = (Array.isArray(b.tags) ? b.tags : []).filter((t) => RATING_TAGS.includes(t)).filter((t, i, a) => a.indexOf(t) === i).slice(0, 6);
  r.rating = { stars: n, tags, comment: clean(b.comment, 400), at: Date.now() };
  r.clientRating = n;
  saveDb();
  const who = String(r.clientName || "Le client").split(" ")[0];
  const st = "★".repeat(n) + "☆".repeat(5 - n);
  addEvent("rating", r, who + " a noté la course " + r.number + " : " + st + (r.rating.tags.length ? " · " + r.rating.tags.join(", ") : "") + (r.rating.comment ? " « " + r.rating.comment.slice(0, 80) + (r.rating.comment.length > 80 ? "…" : "") + " »" : ""), n <= 3 ? "Note basse" : "Nouvelle note");
  return null;
}
async function rateRide(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  const e = applyRating(r, b);
  if (e) return sendJson(res, 400, { error: e });
  sendJson(res, 200, { ok: true, rating: r.rating });
}
async function rateByTrack(req, res, token) {
  if (limited("rate:" + ipOf(req), 30, 60 * 1000)) return sendJson(res, 429, { error: "Trop de requêtes." });
  const b = await readBody(req);
  const r = findByTrack(token);
  if (!r) return sendJson(res, 404, { error: "Lien de suivi introuvable." });
  const e = applyRating(r, b);
  if (e) return sendJson(res, 400, { error: e });
  sendJson(res, 200, { ok: true, rating: r.rating });
}

function listPending(req, res, url) {
  const driverId = clean(url.searchParams.get("driverId"), 60);
  if (!driverId) return sendJson(res, 400, { error: "driverId requis" });
  touchDriver(driverId, url.searchParams.get("name"), true);
  expireOld();
  const list = Object.values(db.rides)
    .filter((r) => r.status === "searching" && visibleTo(r, driverId) && !r.declinedBy.includes(driverId) && isSoon(r, Date.now()) && (driverId === db.ownerId || !ownerHeld(r, Date.now())))
    .sort((a, b) => a.createdAt - b.createdAt);
  let seen = false;
  for (const r of list) { if (!r.seenBy) r.seenBy = []; if (!r.seenBy.includes(driverId)) { r.seenBy.push(driverId); seen = true; } }
  if (seen) saveDb();
  sendJson(res, 200, list.map(forDriverList));
}

async function acceptRide(req, res, id) {
  const b = await readBody(req);
  const driverId = clean(b.driverId, 60);
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  if (!driverId) return sendJson(res, 400, { error: "driverId requis" });
  if (r.status !== "searching") return sendJson(res, 409, { error: "Cette course n’est plus disponible." });
  if (!visibleTo(r, driverId)) return sendJson(res, 403, { error: r.adminOnly ? "Cette course est réservée à la centrale." : "Cette course est réservée aux associés." });
  if (driverId !== db.ownerId && ownerHeld(r, Date.now())) return sendJson(res, 409, { error: "Cette course est proposée en priorité au propriétaire pendant quelques secondes : réessayez." });
  if (isSoon(r, Date.now()) && driverIsBusy(driverId)) return sendJson(res, 409, { error: "Vous avez déjà une course en cours." });
  const p = b.driver || {};
  touchDriver(driverId, p.name, false);
  r.status = "accepted"; r.acceptedAt = Date.now(); r.adminOnly = false; r.partnersOnly = false;
  r.driverId = driverId;
  r.driver = { name: clean(p.name, 40) || "Chauffeur", phone: clean(p.phone, 20), vehicle: clean(p.vehicle, 50), color: clean(p.color, 20), plate: clean(p.plate, 15) };
  saveDb();
  addEvent("accepted", r, r.driver.name + roleTag(r.driverId) + " a pris la course " + r.number + " (" + rideLine(r) + ")", "Course prise");
  sendJson(res, 200, forDriverFull(r));
}

async function declineRide(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  const driverId = clean(b.driverId, 60);
  if (driverId && !r.declinedBy.includes(driverId)) r.declinedBy.push(driverId);
  saveDb();
  if (driverId && driverId === db.ownerId && r.status === "searching") announceRide(r);   // le propriétaire refuse : la course part tout de suite aux autres chauffeurs
  sendJson(res, 200, { ok: true });
}

// Le chauffeur indique son prix à l'avance, discrètement (avant ou pendant le trajet) : il sera pré-rempli à la fin
async function driverPrice(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  if (!b.driverId || r.driverId !== b.driverId) return sendJson(res, 403, { error: "Cette course n’est pas la vôtre." });
  if (!["accepted", "in_progress"].includes(r.status)) return sendJson(res, 409, { error: "La course n’est plus en cours." });
  const who = ((r.driver && r.driver.name) || "Le chauffeur") + roleTag(r.driverId);
  const e = setFinalFare(r, b.fare, who);
  if (e) return sendJson(res, 400, { error: e });
  saveDb();
  sendJson(res, 200, { ok: true, finalFare: r.finalFare });
}
async function driverAction(req, res, id, action) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  if (!b.driverId || r.driverId !== b.driverId) return sendJson(res, 403, { error: "Cette course n’est pas la vôtre." });
  const who = ((r.driver && r.driver.name) || "Le chauffeur") + roleTag(r.driverId);
  if (action === "enroute" && r.status === "accepted") { if (!r.enrouteAt) r.enrouteAt = Date.now(); }
  else if (action === "arrived" && r.status === "accepted") { if (!r.enrouteAt) r.enrouteAt = Date.now(); if (!r.arrivedAt) r.arrivedAt = Date.now(); }
  else if (action === "start" && r.status === "accepted") { if (!r.enrouteAt) r.enrouteAt = Date.now(); if (!r.arrivedAt) r.arrivedAt = Date.now(); r.status = "in_progress"; r.startedAt = Date.now(); }
  else if (action === "complete" && r.status === "in_progress") {
    if (b.fare !== undefined && b.fare !== "" && b.fare !== null) { const fe = setFinalFare(r, b.fare, who); if (fe) return sendJson(res, 400, { error: fe }); }
    r.status = "completed"; r.completedAt = Date.now();
  } else if (action === "release" && r.status === "accepted") {
    r.status = "searching"; r.adminOnly = true; r.partnersOnly = false; r.driverId = null; r.driver = null; r.acceptedAt = null; r.enrouteAt = null; r.arrivedAt = null; r.republishedAt = Date.now();
  } else return sendJson(res, 409, { error: "Action impossible à ce stade." });
  saveDb();
  if (action === "enroute") addEvent("enroute", r, who + " est en route vers le client · course " + r.number, "Chauffeur en route");
  else if (action === "arrived") addEvent("arrived", r, who + " est arrivé chez le client · course " + r.number, "Chauffeur arrivé");
  else if (action === "start") addEvent("started", r, who + " a pris en charge le client · course " + r.number, "Client à bord");
  else if (action === "complete") addEvent("completed", r, "Course " + r.number + " terminée par " + who + " · " + eurTbd(effFare(r)), "Course terminée");
  else if (action === "release") { addEvent("released", r, who + " remet la course " + r.number + " à l’admin", "Course remise à l’admin"); }
  sendJson(res, 200, forDriverFull(r));
}

function driverRides(req, res, url) {
  const driverId = clean(url.searchParams.get("driverId"), 60);
  touchDriver(driverId, url.searchParams.get("name"), false);
  const list = Object.values(db.rides).filter((r) => r.driverId === driverId && r.status === "completed")
    .sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0)).slice(0, 100).map(forDriverFull);
  sendJson(res, 200, list);
}

/* ---------------- Administration ---------------- */
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const startOfMonth = (t) => { const d = new Date(t); d.setDate(1); d.setHours(0, 0, 0, 0); return d.getTime(); };

function adminStats(req, res) {
  expireOld();
  const now = Date.now();
  const rides = Object.values(db.rides);
  const done = rides.filter((r) => r.status === "completed");
  const at = (r) => r.completedAt || r.createdAt;
  const sum = (l) => l.reduce((a, r) => a + effFare(r), 0);
  const com = (l) => l.reduce((a, r) => a + commissionOf(r), 0);
  const today = done.filter((r) => at(r) >= startOfDay(now));
  const month = done.filter((r) => at(r) >= startOfMonth(now));
  const drivers = Object.values(db.drivers);
  sendJson(res, 200, {
    commission: COMMISSION,
    ratingAvg: (() => { const l = done.filter((r) => r.rating && r.rating.stars); return l.length ? Math.round((l.reduce((a, r) => a + r.rating.stars, 0) / l.length) * 10) / 10 : null; })(),
    ratingCount: done.filter((r) => r.rating && r.rating.stars).length,
    driversTotal: drivers.length,
    driversActive: drivers.filter((d) => isAvailable(d, now)).length,
    driversAppOpen: drivers.filter((d) => now - (d.lastSeen || 0) < ONLINE_WINDOW_MS).length,
    ridesTotal: done.length, ridesToday: today.length,
    ridesPending: rides.filter((r) => r.status === "searching").length,
    ridesInProgress: rides.filter((r) => r.status === "accepted" || r.status === "in_progress").length,
    grossToday: round2(sum(today)), grossMonth: round2(sum(month)), grossTotal: round2(sum(done)),
    revenueToday: round2(com(today)), revenueMonth: round2(com(month)), revenueTotal: round2(com(done)),
    bySite: (() => { const g = {}; for (const r of rides) { if (r.status === "cancelled" || r.status === "expired") continue; const k = r.siteName || "Direct"; g[k] = g[k] || { name: k, rides: 0, gross: 0 }; g[k].rides++; if (r.status === "completed") g[k].gross = round2(g[k].gross + effFare(r)); } return Object.values(g).sort((a, b) => b.rides - a.rides); })(),
  });
}
const isAvailable = (d, now) => !!d.available && now - Math.max(d.lastSeen || 0, d.availableSince || 0) < AVAILABLE_MAX_MS;
function adminRides(req, res) {
  expireOld();
  const list = Object.values(db.rides).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map((r) => ({
    ...r,
    seenNames: (r.seenBy || []).map((id) => (db.drivers[id] && db.drivers[id].name) || "Chauffeur"),
    driverPos: posOf(r),
    eta: (trackingFor(r) || {}).eta || null,
    bonToken: bonToken(r.id),
    factureToken: factureToken(r.id),
    trackToken: trackTokenOf(r),
    extToken: r.driver && r.driver.external ? extTokenOf(r) : undefined,
  }));
  if (trackDirty) { trackDirty = false; saveDb(); }
  sendJson(res, 200, list);
}
function adminDrivers(req, res) {
  const now = Date.now();
  sendJson(res, 200, Object.values(db.drivers).map((d) => {
    const { push, gpsKey: _gk, ...rest } = d;
    return { ...rest, owner: d.id === db.ownerId, posVia: d.pos ? d.pos.via || "app" : null, online: now - (d.lastSeen || 0) < ONLINE_WINDOW_MS, available: isAvailable(d, now), pushCount: (push || []).length, posAgeSec: d.pos ? Math.round((now - d.pos.ts) / 1000) : null, ...ratingStats(d.id) };
  }));
}
function adminEvents(req, res) { sendJson(res, 200, db.events.slice(0, 80)); }


// --- note de la course (partagée entre l'administration et le chauffeur de la course)
async function noteRide(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  let byAdmin = false, by = null;
  if (req.headers["x-admin-key"] !== undefined) { if (denyIfBad(req, res, adminAuthOk(req), "Clé administrateur incorrecte.")) return; by = (adminWho(req) || {}).name || "Admin"; byAdmin = true; }
  else {
    if (denyIfBad(req, res, driverAuthOk(req), "Code chauffeur incorrect.")) return;
    const did = clean(b.driverId, 60);
    if (!did || (r.driverId !== did && !(r.postedBy && r.postedBy.id === did))) return sendJson(res, 403, { error: "Cette course n’est pas la vôtre." });
    by = (db.drivers[did] && db.drivers[did].name) || "Chauffeur";
  }
  r.notes = clean(b.text, 500); r.notesBy = by; r.notesAt = Date.now();
  saveDb();
  addEvent("note", r, by + " a " + (r.notes ? "modifié la note" : "effacé la note") + " de la course " + r.number + (r.notes ? " : « " + r.notes.slice(0, 80) + (r.notes.length > 80 ? "…" : "") + " »" : ""), byAdmin ? null : "Note du chauffeur");
  if (byAdmin && r.notes && r.driverId && db.drivers[r.driverId] && (db.drivers[r.driverId].push || []).length) {
    const d = db.drivers[r.driverId];
    pushList(d.push.map((sub) => ({ holder: d.push, sub })), { title: "Note sur votre course", body: r.notes.slice(0, 140), tag: "note-" + r.id, url: "/driver" }, { urgency: "high" });
  }
  sendJson(res, 200, { ok: true, notes: r.notes, notesBy: r.notesBy, notesAt: r.notesAt });
}

// Associés : seuls l'administration, le propriétaire et les chauffeurs « associés » peuvent envoyer le lien de suivi aux clients
function adminDriverDelete(req, res, id) {
  const d = db.drivers[id];
  if (!d) return sendJson(res, 404, { error: "Chauffeur inconnu" });
  if (id === db.ownerId) return sendJson(res, 409, { error: "C’est votre propre profil de chauffeur : il ne peut pas être supprimé." });
  if (Object.values(db.rides).some((r) => r.driverId === id && ["accepted", "in_progress"].includes(r.status))) return sendJson(res, 409, { error: "Ce chauffeur a une course en cours." });
  const name = d.name; delete db.drivers[id]; saveDb();
  addEvent("note", { id: "", number: "" }, name + " a été supprimé de la liste des chauffeurs");
  sendJson(res, 200, { ok: true });
}
async function adminPartner(req, res, id) {
  const b = await readBody(req);
  const d = db.drivers[id];
  if (!d) return sendJson(res, 404, { error: "Chauffeur inconnu" });
  d.partner = b.partner === true;
  saveDb();
  addEvent("note", { id: "", number: "" }, d.name + (d.partner ? " est maintenant associé : il peut envoyer le lien de suivi aux clients" : " n’est plus associé : il ne peut plus envoyer le lien de suivi"));
  sendJson(res, 200, { ok: true, partner: d.partner });
}

// L'administration décide de diffuser une course commandée par un chauffeur aux autres chauffeurs
async function adminRelease(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  if (r.status !== "searching") return sendJson(res, 409, { error: "Cette course n’est plus en attente." });
  const toPartners = b.to === "partners";
  const cp = Number(String(b.commissionPct == null ? "" : b.commissionPct).replace(",", "."));
  if (b.commissionPct != null && b.commissionPct !== "" && Number.isFinite(cp) && cp >= 0 && cp <= 50) r.driverComPct = Math.round(cp * 2) / 2;   // commission due à la centrale, choisie à l'envoi
  r.adminOnly = false; r.partnersOnly = toPartners; r.releasedTo = toPartners ? "partners" : "all"; r.republishedAt = Date.now();
  const dif = announceRide(r);
  addEvent("created", r, "Course " + r.number + " envoyée " + (toPartners ? "à vos associés" : "à tous les chauffeurs") + (r.driverComPct != null ? " · commission " + r.driverComPct + " %" : "") + " · " + dif.available + " chauffeur(s) disponible(s)");
  sendJson(res, 200, { ok: true, diffusion: dif });
}

// --- chauffeurs extérieurs (hors application) : annuaire + attribution manuelle d'une course
function externalsList(req, res) { sendJson(res, 200, db.externals); }
const COM_CHOICES = [0, 10, 15, 20];   // commissions possibles
const pctOf = (v) => { const n = Number(v); return COM_CHOICES.includes(n) ? n : 15; };   // commission imposée aux chauffeurs extérieurs (15 % par défaut)
async function externalCommission(req, res, id) {
  const b = await readBody(req);
  const e = db.externals.find((x) => x.id === id);
  if (!e) return sendJson(res, 404, { error: "Chauffeur introuvable" });
  e.commissionPct = pctOf(b.commissionPct); saveDb();
  sendJson(res, 200, e);
}
async function externalAdd(req, res) {
  const b = await readBody(req);
  const name = clean(b.name, 40), phone = clean(b.phone, 20);
  if (!name || phone.replace(/\D/g, "").length < 6) return sendJson(res, 400, { error: "Nom et téléphone requis." });
  if (db.externals.length >= 100) return sendJson(res, 400, { error: "Liste pleine." });
  const e = { id: crypto.randomUUID().slice(0, 8), name, phone, vehicle: clean(b.vehicle, 50), color: clean(b.color, 20), plate: clean(b.plate, 15), commissionPct: pctOf(b.commissionPct), createdAt: Date.now() };
  db.externals.push(e); saveDb();
  sendJson(res, 201, e);
}
function externalDelete(req, res, id) {
  const i = db.externals.findIndex((x) => x.id === id);
  if (i < 0) return sendJson(res, 404, { error: "Introuvable" });
  db.externals.splice(i, 1); saveDb();
  sendJson(res, 200, { ok: true });
}
async function assignExternal(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  // « lien rapide » : chauffeur de passage, sans nom ni téléphone, non enregistré dans la liste
  const e = b.quick ? { id: "quick-" + id, name: clean(b.name, 40) || "Chauffeur externe", phone: "", vehicle: "", color: "", plate: "", anon: !clean(b.name, 40), commissionPct: pctOf(b.commissionPct) } : db.externals.find((x) => x.id === b.externalId);
  if (!r || !e) return sendJson(res, 404, { error: "Course ou chauffeur introuvable" });
  if (r.status !== "searching" && !(r.status === "accepted" && r.driver && r.driver.external)) return sendJson(res, 409, { error: "Cette course n’est plus à attribuer." });
  r.status = "accepted"; r.acceptedAt = Date.now(); r.driverId = "ext:" + e.id; r.extPos = null; r.arrivedAt = null; r.enrouteAt = null;
  r.driver = { name: e.name, phone: e.phone, vehicle: e.vehicle, color: e.color || "", plate: e.plate, external: true, ...(e.anon ? { anon: true } : {}) };
  r.extCommissionPct = e.commissionPct != null ? e.commissionPct : 15;
  saveDb();
  addEvent("accepted", r, "Course " + r.number + " attribuée à " + e.name + " (chauffeur extérieur) · " + rideLine(r));
  sendJson(res, 200, { ...r, bonToken: bonToken(r.id) });
}
// Avancement d'une course confiée à un chauffeur extérieur : confirmée → en route → arrivé → client à bord → terminée
function extStep(r, action) {
  const who = r.driver.name + (r.driver.external ? " (extérieur)" : ""), now = Date.now();
  if (action === "enroute" && r.status === "accepted") { if (!r.enrouteAt) { r.enrouteAt = now; addEvent("enroute", r, who + " est en route vers le client · course " + r.number, "Chauffeur en route"); } return true; }
  if (action === "arrived" && r.status === "accepted") { if (!r.arrivedAt) { if (!r.enrouteAt) r.enrouteAt = now; r.arrivedAt = now; addEvent("arrived", r, who + " est arrivé chez le client · course " + r.number, "Chauffeur arrivé"); } return true; }
  if (action === "start" && r.status === "accepted") { if (!r.enrouteAt) r.enrouteAt = now; if (!r.arrivedAt) r.arrivedAt = now; r.status = "in_progress"; r.startedAt = now; addEvent("started", r, who + " a pris en charge le client · course " + r.number, "Client à bord"); return true; }
  if (action === "complete" && r.status === "in_progress") { r.status = "completed"; r.completedAt = now; addEvent("completed", r, "Course " + r.number + " terminée par " + who + " · " + eurTbd(effFare(r)) + (r.extCommissionPct ? " · commission " + eur(commissionOf(r)) : ""), "Course terminée"); return true; }
  return false;
}
function setRideCommission(r, v, by) {
  const n = Number(v);
  if (!COM_CHOICES.includes(n)) return "Commission possible : 0, 10, 15 ou 20 %.";
  if (!(r.driver && r.driver.external)) return "Commission réservée aux chauffeurs extérieurs.";
  if (r.extCommissionPct !== n) { r.extCommissionPct = n; addEvent("fare", r, "Commission de la course " + r.number + " fixée à " + n + " % par " + by + (effFare(r) > 0 ? " · " + eur(commissionOf(r)) : "")); }
  return null;
}
async function adminRideCommission(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  const e = setRideCommission(r, b.commissionPct, "la centrale");
  if (e) return sendJson(res, 400, { error: e });
  saveDb();
  sendJson(res, 200, { ok: true, commissionPct: r.extCommissionPct, commission: commissionOf(r) });
}
async function adminDeleteRides(req, res) {
  const b = await readBody(req);
  const ids = Array.isArray(b.ids) ? b.ids.slice(0, 500).map((x) => clean(x, 60)) : [];
  let deleted = 0, skipped = 0;
  for (const id of ids) {
    const r = db.rides[id];
    if (r && ["completed", "cancelled", "expired"].includes(r.status)) { delete db.rides[id]; deleted++; } else skipped++;
  }
  if (deleted) saveDb();
  sendJson(res, 200, { ok: true, deleted, skipped });
}
async function adminFinalFare(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r || !["accepted", "in_progress", "completed"].includes(r.status)) return sendJson(res, 404, { error: "Course introuvable ou pas encore attribuée." });
  const e = setFinalFare(r, b.fare, "la centrale");
  if (e) return sendJson(res, 400, { error: e });
  saveDb();
  sendJson(res, 200, { ok: true, finalFare: r.finalFare, commission: commissionOf(r) });
}
async function externalAction(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r || !r.driver || (!r.driver.external && b.action !== "enroute" && b.action !== "arrived" && b.action !== "start" && b.action !== "complete" && b.action !== "release")) return sendJson(res, 404, { error: "Course introuvable ou pas encore attribuée" });
  const who = r.driver.name;
  if (b.fare !== undefined && b.fare !== "") { const fe = setFinalFare(r, b.fare, "la centrale"); if (fe) return sendJson(res, 400, { error: fe }); }
  if (["enroute", "arrived", "start", "complete"].includes(b.action)) { if (!extStep(r, b.action)) return sendJson(res, 409, { error: "Action impossible à ce stade." }); }
  else if (b.action === "release" && r.status === "accepted") { r.status = "searching"; r.adminOnly = true; r.partnersOnly = false; r.driverId = null; r.driver = null; r.acceptedAt = null; r.extPos = null; r.arrivedAt = null; r.enrouteAt = null; r.republishedAt = Date.now(); addEvent("released", r, "Course " + r.number + " retirée à " + who + " et remise en recherche"); announceRide(r); }
  else return sendJson(res, 409, { error: "Action impossible à ce stade." });
  saveDb();
  sendJson(res, 200, { ...r, bonToken: bonToken(r.id) });
}


// Chauffeurs réellement disponibles près d'une position (carte du client) : anonymes, position floutée d'environ 100 m
function nearbyDrivers(req, res, url) {
  const lat = Number(url.searchParams.get("lat")), lng = Number(url.searchParams.get("lng"));
  const radius = Math.min(15, Math.max(1, Number(url.searchParams.get("r")) || 6));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return sendJson(res, 400, { error: "Position invalide" });
  const now = Date.now(), me = { lat, lng }, cars = [];
  for (const d of Object.values(db.drivers)) {
    if (!isAvailable(d, now) || !d.pos || now - d.pos.ts > 120000 || driverIsBusy(d.id)) continue;
    const h = crypto.createHash("sha256").update("nearby|" + d.id).digest();
    const ang = (h[0] / 255) * 2 * Math.PI, dist = 40 + (h[1] / 255) * 70;   // décalage stable de 40 à 110 m
    const pLat = d.pos.lat + (Math.cos(ang) * dist) / 111320, pLng = d.pos.lng + (Math.sin(ang) * dist) / (111320 * Math.max(0.2, Math.cos((d.pos.lat * Math.PI) / 180)));
    const km = haversineKm(me, { lat: pLat, lng: pLng });
    if (km > radius) continue;
    cars.push({ id: h.toString("hex").slice(0, 8), lat: Math.round(pLat * 1e6) / 1e6, lng: Math.round(pLng * 1e6) / 1e6, heading: d.pos.heading != null ? d.pos.heading : null, speed: d.pos.speed || 0, ageSec: Math.round((now - d.pos.ts) / 1000), km: Math.round(km * 10) / 10 });
  }
  cars.sort((a, b) => a.km - b.km);
  const near = cars[0];
  sendJson(res, 200, { count: cars.length, cars: cars.slice(0, 12), nearest: near ? { km: near.km, etaMin: Math.max(2, Math.round(((near.km * 1.3) / 28) * 60)) } : null });
}

// --- statut, position et notifications des chauffeurs
async function driverStatus(req, res) {
  const b = await readBody(req);
  const id = clean(b.driverId, 60);
  if (!id) return sendJson(res, 400, { error: "driverId requis" });
  touchDriver(id, b.name, false);
  const d = db.drivers[id];
  d.available = b.available === true;
  if (d.available) d.availableSince = Date.now();
  saveDb();
  sendJson(res, 200, { ok: true, available: d.available });
}
async function driverCompany(req, res) {
  const b = await readBody(req);
  const id = clean(b.driverId, 60);
  if (!id || !db.drivers[id]) return sendJson(res, 404, { error: "Chauffeur introuvable." });
  const rate = b.vatRate === 0 || b.vatRate === "0" ? 0 : [10, 20].includes(Number(b.vatRate)) ? Number(b.vatRate) : null;
  db.drivers[id].company = { name: clean(b.name, 80), address: clean(b.address, 160), siret: clean(b.siret, 30), tva: clean(b.tva, 30), phone: clean(b.phone, 30), email: clean(b.email, 80), vatRate: rate };
  saveDb();
  sendJson(res, 200, { ok: true, company: db.drivers[id].company });
}
function driverMe(req, res, url) {
  const id = clean(url.searchParams.get("driverId"), 60);
  const d = db.drivers[id];
  sendJson(res, 200, { available: !!(d && isAvailable(d, Date.now())), pushCount: d && d.push ? d.push.length : 0, company: (d && d.company) || null, partner: isPartner(id) && id !== db.ownerId, sites: isPartner(id) ? db.sites.map((x) => ({ slug: x.slug, name: x.name })) : [] });
}
// Met à jour la position d'un chauffeur (cap et vitesse déduits des positions successives)
function applyPosition(d, b, via) {
  const old = d.pos;
  let heading = old && old.heading != null ? old.heading : null;
  if (old && haversineKm(old, b) > 0.015) { const t = (x) => (x * Math.PI) / 180, y = Math.sin(t(b.lng - old.lng)) * Math.cos(t(b.lat)), x2 = Math.cos(t(old.lat)) * Math.sin(t(b.lat)) - Math.sin(t(old.lat)) * Math.cos(t(b.lat)) * Math.cos(t(b.lng - old.lng)); heading = Math.round(((Math.atan2(y, x2) * 180) / Math.PI + 360) % 360); }
  let speed = 0;
  if (old) { const dt = (Date.now() - old.ts) / 1000, dm = haversineKm(old, b) * 1000; if (dt >= 1 && dt <= 90 && dm > 8) speed = Math.min(40, dm / dt); }
  if (isNum(b.spd) && b.spd >= 0 && b.spd <= 60) speed = b.spd > 0.5 ? b.spd : speed;
  d.pos = { lat: b.lat, lng: b.lng, acc: isNum(b.acc) ? Math.round(b.acc) : null, ts: Date.now(), heading, speed: Math.round(speed * 10) / 10, via };
  if (via === "app" && d.available) d.lastSeen = Date.now();   // le GPS en arrière-plan ne prouve pas que l'appli est ouverte
}
async function driverLocation(req, res) {
  const b = await readBody(req);
  const id = clean(b.driverId, 60);
  if (!id || !isNum(b.lat) || !isNum(b.lng) || Math.abs(b.lat) > 90 || Math.abs(b.lng) > 180) return sendJson(res, 400, { error: "Position invalide" });
  touchDriver(id, b.name, false);
  applyPosition(db.drivers[id], b, "app");
  saveDb();
  sendJson(res, 200, { ok: true });
}

// --- suivi GPS en arrière-plan : le chauffeur n'a pas besoin de garder l'appli ouverte (ex. en utilisant Waze ou Google Maps).
//     Une petite appli gratuite (Traccar Client) envoie sa position à l'adresse du serveur avec un identifiant personnel.
const gpsKeyOf = (d) => { if (!d.gpsKey) d.gpsKey = crypto.randomBytes(9).toString("base64url"); return d.gpsKey; };
const findByGpsKey = (k) => (/^[A-Za-z0-9_-]{12}$/.test(k || "") ? Object.values(db.drivers).find((d) => d.gpsKey === k) || null : null);
function driverGpsInfo(req, res, url) {
  const id = clean(url.searchParams.get("driverId"), 60);
  if (!id) return sendJson(res, 400, { error: "driverId requis" });
  touchDriver(id, null, false);
  const d = db.drivers[id], now = Date.now();
  const key = gpsKeyOf(d); saveDb();
  const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim(), host = String(req.headers.host || "");
  sendJson(res, 200, { key, serverUrl: proto + "://" + host, lastAt: d.gpsAt || null, ageSec: d.gpsAt ? Math.round((now - d.gpsAt) / 1000) : null, accepting: isAvailable(d, now) || driverIsBusy(id) });
}
async function driverGpsReset(req, res) {
  const b = await readBody(req);
  const id = clean(b.driverId, 60);
  if (!id || !db.drivers[id]) return sendJson(res, 404, { error: "Chauffeur inconnu" });
  const d = db.drivers[id]; d.gpsKey = null; d.gpsAt = null;
  const key = gpsKeyOf(d); saveDb();
  sendJson(res, 200, { key });
}
function readRaw(req) {
  return new Promise((resolve) => { let raw = ""; req.on("data", (c) => { raw += c; if (raw.length > 8000) { raw = raw.slice(0, 8000); req.destroy(); } }); req.on("end", () => resolve(raw)); req.on("error", () => resolve(raw)); });
}
async function gpsReceive(req, res, url) {
  const text = (code, t) => { res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }); res.end(t); };
  let b = Object.fromEntries(url.searchParams);
  if (req.method === "POST") {
    const raw = await readRaw(req), ct = String(req.headers["content-type"] || "");
    try { b = { ...b, ...(ct.includes("json") ? JSON.parse(raw || "{}") : Object.fromEntries(new URLSearchParams(raw))) }; } catch (e) { return text(400, "Requête invalide"); }
  }
  const d = findByGpsKey(String(b.id || b.deviceid || ""));
  if (!d) return text(404, "Identifiant inconnu");
  if (limited("gps:" + d.id, 150, 60 * 1000)) return text(429, "Trop de positions");
  const lat = Number(b.lat), lng = Number(b.lon !== undefined ? b.lon : b.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return text(400, "Position invalide");
  const now = Date.now();
  let ts = Number(b.timestamp !== undefined ? b.timestamp : b.tst); if (Number.isFinite(ts) && ts > 0 && ts < 1e12) ts *= 1000;
  if (Number.isFinite(ts) && ts > 0 && now - ts > 10 * 60 * 1000) return text(200, "ignorée (position trop ancienne)");
  // vie privée : la position n'est utilisée que si le chauffeur est en ligne ou en course
  if (!(isAvailable(d, now) || driverIsBusy(d.id))) return text(200, "ignorée (chauffeur hors ligne)");
  applyPosition(d, { lat, lng, acc: Number(b.accuracy !== undefined ? b.accuracy : b.acc) }, "bg");
  d.gpsAt = now; saveDb();
  text(200, "OK");
}
async function pushSubscribe(req, res) {
  const b = await readBody(req);
  if (b.role === "admin") { if (denyIfBad(req, res, adminAuthOk(req), "Clé administrateur incorrecte.")) return; }
  else if (b.role === "driver") { if (denyIfBad(req, res, driverAuthOk(req), "Code chauffeur incorrect.")) return; }
  else return sendJson(res, 400, { error: "Rôle invalide" });
  if (!validSubscription(b.subscription)) return sendJson(res, 400, { error: "Abonnement invalide" });
  const sub = { endpoint: b.subscription.endpoint, keys: { p256dh: b.subscription.keys.p256dh, auth: b.subscription.keys.auth }, at: Date.now() };
  let list;
  if (b.role === "admin") list = db.adminPush;
  else {
    const id = clean(b.driverId, 60);
    if (!id) return sendJson(res, 400, { error: "driverId requis" });
    touchDriver(id, b.name, false);
    list = db.drivers[id].push = db.drivers[id].push || [];
  }
  const i = list.findIndex((x) => x.endpoint === sub.endpoint);
  if (i >= 0) list[i] = sub; else list.push(sub);
  if (list.length > 8) list.splice(0, list.length - 8);
  saveDb();
  sendJson(res, 200, { ok: true, count: list.length });
}
async function pushUnsubscribe(req, res) {
  const b = await readBody(req);
  const list = b.role === "admin" ? (adminAuthOk(req) ? db.adminPush : null) : b.role === "driver" ? (driverAuthOk(req) && db.drivers[clean(b.driverId, 60)] ? db.drivers[clean(b.driverId, 60)].push || [] : null) : null;
  if (!list) return sendJson(res, 401, { error: "Non autorisé" });
  const i = list.findIndex((x) => x.endpoint === b.endpoint);
  if (i >= 0) list.splice(i, 1);
  saveDb();
  sendJson(res, 200, { ok: true });
}
// --- coin message : messages de la centrale aux chauffeurs (notification + boîte de réception dans l'appli)
const msgVisibleTo = (m, id) => m.from !== id && (m.to === "all" || (m.to === "partners" && isPartner(id)) || (Array.isArray(m.to) && m.to.includes(id)));
async function adminMessageSend(req, res) {
  const b = await readBody(req);
  const text = clean(b.text, 600);
  if (!text) return sendJson(res, 400, { error: "Écrivez un message." });
  const to = Array.isArray(b.to) ? b.to.map((x) => clean(x, 60)).filter((x) => db.drivers[x]) : b.to === "partners" ? "partners" : "all";
  if (Array.isArray(to) && !to.length) return sendJson(res, 400, { error: "Choisissez au moins un chauffeur." });
  const m = { id: crypto.randomUUID().slice(0, 8), ts: Date.now(), text, to };
  if (!db.messages) db.messages = [];
  db.messages.unshift(m); if (db.messages.length > 100) db.messages.length = 100;
  const rec = Object.values(db.drivers).filter((d) => msgVisibleTo(m, d.id));
  const withPush = rec.filter((d) => (d.push || []).length);
  addEvent("note", { id: "", number: "" }, "Message envoyé à " + rec.length + " chauffeur(s) : « " + text.slice(0, 60) + (text.length > 60 ? "…" : "") + " »");
  const items = withPush.flatMap((d) => d.push.map((sub) => ({ holder: d.push, sub })));
  const pushed = items.length ? await pushList(items, { title: "Message de la centrale", body: text, tag: "msg-" + m.id, url: "/driver" }, { urgency: "high", ttl: 3600 }) : 0;
  saveDb();
  sendJson(res, 200, { ok: true, id: m.id, recipients: rec.length, pushed, withoutPush: rec.filter((d) => !(d.push || []).length).map((d) => d.name) });
}
// Un chauffeur écrit à la centrale ; un associé peut aussi écrire aux autres associés, à tous les chauffeurs ou à des personnes choisies (jamais aux clients)
async function driverMessageSend(req, res) {
  const b = await readBody(req);
  const id = clean(b.driverId, 60), d = db.drivers[id];
  if (!d) return sendJson(res, 403, { error: "Chauffeur inconnu" });
  const partner = isPartner(id) && id !== db.ownerId;
  if (limited("msg:" + id, 60, 60 * 60 * 1000)) return sendJson(res, 429, { error: "Trop de messages. Réessayez plus tard." });
  const text = clean(b.text, 600);
  if (!text) return sendJson(res, 400, { error: "Écrivez un message." });
  let to = "admin";
  if (partner) {
    if (b.to === "partners" || b.to === "all") to = b.to;
    else if (Array.isArray(b.to)) { to = b.to.map((x) => clean(x, 60)).filter((x) => x !== id && db.drivers[x]); if (!to.length) return sendJson(res, 400, { error: "Choisissez au moins une personne." }); }
  }
  const m = { id: crypto.randomUUID().slice(0, 8), ts: Date.now(), text, to, from: id, fromName: d.name, fromRole: partner ? "partner" : "driver" };
  if (!db.messages) db.messages = [];
  db.messages.unshift(m); if (db.messages.length > 100) db.messages.length = 100;
  saveDb();
  const who = d.name + (partner ? " (associé)" : "");
  if (to === "admin") addEvent("note", { id: "", number: "" }, "Message de " + who + " : « " + text.slice(0, 60) + (text.length > 60 ? "…" : "") + " »", "Message de " + d.name);
  else {
    const rec = Object.values(db.drivers).filter((x) => msgVisibleTo(m, x.id));
    addEvent("note", { id: "", number: "" }, "Message de " + who + " à " + (to === "all" ? "tous les chauffeurs" : to === "partners" ? "ses associés" : rec.length + " personne(s)") + " : « " + text.slice(0, 60) + (text.length > 60 ? "…" : "") + " »");
    const items = rec.filter((x) => (x.push || []).length).flatMap((x) => x.push.map((sub) => ({ holder: x.push, sub })));
    if (items.length) pushList(items, { title: "Message de " + who, body: text, tag: "msg-" + m.id, url: "/driver" }, { urgency: "high", ttl: 3600 });
  }
  sendJson(res, 200, { ok: true, id: m.id });
}
// Liste des personnes à qui un associé peut écrire
function driverPeople(req, res, url) {
  const id = clean(url.searchParams.get("driverId"), 60);
  if (!id || !isPartner(id)) return sendJson(res, 403, { error: "Réservé aux associés." });
  sendJson(res, 200, Object.values(db.drivers).filter((x) => x.id !== id).map((x) => ({ id: x.id, name: x.name, partner: isPartner(x.id) })));
}
function adminMessages(req, res) {
  sendJson(res, 200, (db.messages || []).slice(0, 50).map((m) => ({ ...m, recipients: m.to === "admin" ? 0 : Object.values(db.drivers).filter((d) => msgVisibleTo(m, d.id)).length })));
}
function adminMessageDelete(req, res, id) {
  const i = (db.messages || []).findIndex((m) => m.id === id);
  if (i < 0) return sendJson(res, 404, { error: "Message introuvable" });
  db.messages.splice(i, 1); saveDb(); sendJson(res, 200, { ok: true });
}
async function driverMessageDelete(req, res) {
  const b = await readBody(req); const driverId = clean(b.driverId, 60); const id = clean(b.id, 60);
  const m = (db.messages || []).find((x) => x.id === id);
  if (!driverId || !m || !(m.from === driverId || msgVisibleTo(m, driverId))) return sendJson(res, 404, { error: "Message introuvable" });
  m.hiddenBy = m.hiddenBy || []; if (!m.hiddenBy.includes(driverId)) m.hiddenBy.push(driverId);
  saveDb(); sendJson(res, 200, { ok: true });
}
function driverMessages(req, res, url) {
  const driverId = clean(url.searchParams.get("driverId"), 60);
  if (!driverId) return sendJson(res, 400, { error: "driverId requis" });
  sendJson(res, 200, (db.messages || []).filter((m) => !(m.hiddenBy || []).includes(driverId) && (m.from === driverId || msgVisibleTo(m, driverId))).slice(0, 30).map((m) => ({ id: m.id, ts: m.ts, text: m.text, mine: m.from === driverId, from: m.from && m.from !== driverId ? (m.fromName || "Chauffeur") + (m.fromRole === "partner" ? " (associé)" : "") : null })));
}
async function adminPushTest(req, res) {
  const n = await pushList(adminItems(), { title: "Notification de test", body: APP_NAME + " : les notifications fonctionnent.", tag: "test", url: "/admin" }, { urgency: "high" });
  sendJson(res, 200, { sent: n, subscriptions: db.adminPush.length });
}

/* ---------------- Pages ---------------- */
let APP_HTML = "";
try { APP_HTML = fs.readFileSync(path.join(__dirname, "app.html"), "utf8"); } catch (e) { console.error("app.html introuvable à côté de server.js"); }
const ROLES = { "/": "client", "/driver": "driver", "/admin": "admin" };
const TITLES = { client: APP_NAME + " — Réserver une course", driver: APP_NAME + " — Chauffeur", admin: APP_NAME + " — Admin" };

function servePage(res, role, site, track, gpsKey, extKey) {
  const html = APP_HTML.split("__ROLE__").join(role).split("__TITLE__").join(extKey ? "Votre course" : gpsKey ? "Suivi automatique" : track ? "Suivi de votre chauffeur" : site ? esc(site.name) + " — Réserver une course" : TITLES[role]).split("__APPNAME__").join(site ? site.name : APP_NAME)
    .split("__THEMECSS__").join(site ? siteCss(site) : (CLIENT_ACCENT && THEME !== "auto" && (role === "client" || track) && !extKey && !gpsKey ? themeRoot(THEME, CLIENT_ACCENT, true) : THEME_CSS)).split("__THEMECOLOR__").join(site ? THEMES.daynight.ink : THEME_COLOR).split("__SITE__").join(site ? site.slug : "").split("__TILES__").join(TILES_JSON).split("__TRACK__").join(track || "").split("__GPSKEY__").join(gpsKey || "").split("__EXTKEY__").join(extKey || "").split("__LOGO__").join(logoUrl("logo", logoKeyOf(site)) || "").split("__ICON192URL__").join(logoUrl("icon-192", logoKeyOf(site)) || "/icon-192.png");
  const hd = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN" };
  if (track || gpsKey || extKey) Object.assign(hd, { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" });
  res.writeHead(200, hd);
  res.end(track || gpsKey || extKey ? html.replace("</head>", '<meta name="robots" content="noindex,nofollow"></head>') : html);
}
function serveManifest(res, role, site) {
  const names = { client: site ? site.name : APP_NAME, driver: APP_NAME + " Chauffeur", admin: APP_NAME + " Admin" };
  const starts = { client: site ? "/s/" + site.slug : "/", driver: "/driver", admin: "/admin" };
  const tc = site && role === "client" ? THEMES.daynight.ink : THEME_COLOR;
  const m = {
    name: names[role], short_name: names[role], start_url: starts[role], scope: "/", display: "standalone",
    background_color: tc, theme_color: tc, lang: "fr",
    icons: [{ src: logoUrl("icon-192", role === "client" ? logoKeyOf(site) : "main") || "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" }, { src: logoUrl("icon-512", role === "client" ? logoKeyOf(site) : "main") || "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" }],
  };
  res.writeHead(200, { "Content-Type": "application/manifest+json", "Cache-Control": "no-cache" });
  res.end(JSON.stringify(m));
}


/* ---------------- Bon de commande + service worker ---------------- */
const COMPANY = { name: clean(process.env.COMPANY_NAME || "", 80) || APP_NAME, address: clean(process.env.COMPANY_ADDRESS || "", 160), siret: clean(process.env.COMPANY_SIRET || "", 30), tva: clean(process.env.COMPANY_TVA || "", 30), phone: clean(process.env.COMPANY_PHONE || "", 30), email: clean(process.env.COMPANY_EMAIL || "", 80) };
const BON_ACCENT = ACCENT_ENV || THEMES[THEME === "auto" ? "light" : THEME].accent;
const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const frDate = (ts, withTime = true) => new Date(ts).toLocaleString("fr-FR", { timeZone: TZ, weekday: "long", day: "2-digit", month: "long", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) });
const STATUS_FR = { searching: "En recherche de chauffeur", accepted: "Chauffeur attribué", in_progress: "Course en cours", completed: "Course terminée", cancelled: "Annulée", expired: "Expirée (aucun chauffeur)" };

const VAT_RATE = Number.isFinite(Number(process.env.COMPANY_VAT_RATE)) && process.env.COMPANY_VAT_RATE !== undefined && process.env.COMPANY_VAT_RATE !== "" ? Number(process.env.COMPANY_VAT_RATE) : 0;   // par défaut : non assujetti (TVA non applicable) ; COMPANY_VAT_RATE=10 ou 20 pour facturer la TVA
const PAY_MODES = ["Espèces", "Carte bancaire", "Virement", "Chèque"];
function facTable(r, rate) {
  const ttc = effFare(r);
  if (!(ttc > 0)) return '<h2>Tarif</h2><p style="color:#b91c1c;margin:6px 0">Prix non fixé : indiquez d’abord le prix final de la course.</p>';
  const ht = rate > 0 ? round2(ttc / (1 + rate / 100)) : ttc, tva = round2(ttc - ht);
  const rows = (rate > 0 ? '<tr><td>Total HT</td><td class="r">' + esc(eur(ht)) + '</td></tr><tr><td>TVA ' + esc(String(rate).replace(".", ",")) + ' %</td><td class="r">' + esc(eur(tva)) + '</td></tr>' : '') + '<tr class="tot"><td>Total à payer' + (rate > 0 ? ' TTC' : '') + '</td><td class="r">' + esc(eur(ttc)) + '</td></tr>';
  return '<h2>Montant</h2><table>' + rows + '<tr><td>Mode de paiement</td><td class="r" id="paymode">' + esc(r.payMode || "Espèces") + '</td></tr></table>' + (rate > 0 ? '' : '<p style="font-size:12px;color:#6b7280">TVA non applicable, art. 293 B du CGI.</p>');
}
function renderBon(r, fac) {
  const site = r.siteId ? db.sites.find((x) => x.id === r.siteId) : null;
  const COMPANY_ = { ...COMPANY, ...(site ? { name: site.company || site.name, phone: site.phone || COMPANY.phone } : {}) };
  const dco = fac && r.driverId && db.drivers[r.driverId] && db.drivers[r.driverId].company;   // sur une facture : les coordonnées de l'entreprise du chauffeur
  if (dco && dco.name) Object.assign(COMPANY_, { name: dco.name, address: dco.address, siret: dco.siret, tva: dco.tva, email: dco.email, phone: dco.phone || COMPANY_.phone });
  const accent = BON_ACCENT;
  const row = (a, b) => b ? "<tr><th>" + esc(a) + "</th><td>" + esc(b) + "</td></tr>" : "";
  const pr = r.finalFare > 0 ? null : r.pricing;
  const lines = [];
  if (pr) {
    lines.push(["Course (" + String(r.distanceKm).replace(".", ",") + " km" + (pr.isNight ? ", tarif de nuit" : "") + ")", eur(pr.ride)]);
    if (pr.classAmt > 0) lines.push(["Supplément " + pr.classLabel + " (+" + pr.classPercent + " %)", eur(pr.classAmt)]);
    if (pr.fee > 0) lines.push(["Frais de réservation", eur(pr.fee)]);
  } else lines.push(["Prix convenu", effFare(r) > 0 ? eur(effFare(r)) : "À convenir"]);
  if (r.discountPct > 0 && r.discountAmt > 0) lines.push(["Réduction prochain trajet (−" + r.discountPct + " %)", "−" + eur(r.discountAmt)]);
  const est = r.estimate || { low: Math.floor(r.fare * (1 - ESTIMATE_PERCENT / 100)), high: Math.ceil(r.fare) };
  const company = [fac && COMPANY_.name && "<b>" + esc(COMPANY_.name) + "</b>", COMPANY_.address, COMPANY_.email, COMPANY_.siret && "SIRET " + COMPANY_.siret, COMPANY_.tva && "TVA " + COMPANY_.tva].filter(Boolean).map((x) => (String(x).startsWith("<b>") ? x : esc(x))).join("<br>");
  const when = frDate(r.pickupAt || r.createdAt);
  const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const onA = /^#[0-9a-fA-F]{6}$/.test(accent) && 1.05 / (lum(accent) + 0.05) > (lum(accent) + 0.05) / 0.056 ? "#fff" : "#111";
  const d = r.driver;
  return '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>' + (fac ? 'Facture ' : 'Bon de commande ') + esc(r.number) + '</title><style>'
    + ':root{--a:' + accent + '}*{box-sizing:border-box}body{margin:0;background:#eef1f5;color:#111827;font:15px/1.45 "Barlow",system-ui,-apple-system,"Segoe UI",sans-serif}'
    + '.page{max-width:780px;margin:18px auto;background:#fff;padding:34px 38px;border-radius:14px;box-shadow:0 4px 24px rgba(0,0,0,.08);border-top:8px solid var(--a)}'
    + '.top{display:flex;justify-content:space-between;gap:20px;align-items:flex-start;margin-bottom:22px}.brand{font-size:26px;font-weight:800;letter-spacing:.5px;text-transform:uppercase}.co{font-size:12.5px;color:#4b5563;text-align:right}'
    + 'h1{font-size:22px;margin:0 0 2px}.num{color:#4b5563;font-size:14px;margin-bottom:18px}.st{display:inline-block;background:#eef2ff;border:1px solid #c7d2fe;border-radius:999px;padding:3px 12px;font-size:13px;font-weight:600;margin-bottom:6px}'
    + 'h2{font-size:12.5px;letter-spacing:1.2px;text-transform:uppercase;color:#6b7280;margin:22px 0 6px;border-bottom:2px solid var(--a);padding-bottom:4px}'
    + 'table{width:100%;border-collapse:collapse}th{text-align:left;font-weight:600;color:#4b5563;width:36%;padding:6px 0;vertical-align:top}td{padding:6px 0}td.r,th.r{text-align:right}'
    + '.tot td,.tot th{font-size:17px;font-weight:700;padding-top:9px;color:#111827}.est{margin-top:10px;background:#f9fafb;border:1px dashed #9ca3af;border-radius:10px;padding:10px 14px}'
    + '.sig{display:flex;gap:24px;margin-top:34px}.sig div{flex:1;border:1px solid #d1d5db;border-radius:10px;min-height:96px;padding:8px 10px;font-size:12.5px;color:#6b7280}'
    + '.foot{margin-top:22px;font-size:12px;color:#6b7280}.btns{max-width:780px;margin:12px auto 0;display:flex;gap:10px;padding:0 6px}.btns button{flex:1;padding:13px;border:0;border-radius:10px;background:var(--a);color:' + onA + ';font:700 15px inherit;cursor:pointer}.btns button.g{background:#fff;border:1px solid #cbd5e1;color:#111}'
    + '@media print{body{background:#fff}.page{box-shadow:none;margin:0;border-radius:0;max-width:none}.btns{display:none}}@media(max-width:560px){.page{padding:22px 18px}.top{flex-direction:column}.co{text-align:left}}'
    + '</style></head><body><div class="btns" style="flex-wrap:wrap"><button class="g" onclick="if(history.length>1){history.back()}else{location.href=\'/admin\'}">← Retour</button>' + (fac ? '<select id="pm" aria-label="Mode de paiement" style="flex:0 0 auto;padding:10px;border-radius:10px;border:1px solid #cbd5e1;background:#fff;font:600 14px inherit">' + PAY_MODES.map((m) => '<option' + ((r.payMode || "Espèces") === m ? " selected" : "") + '>' + esc(m) + '</option>').join("") + '</select>' : "") + (fac ? '<input id="co" placeholder="Société (facultatif)" value="' + esc(r.billCompany || "") + '" style="order:5;flex:1 1 100%;box-sizing:border-box;padding:11px;border-radius:10px;border:1px solid #cbd5e1;font:15px inherit">' : "") + '<button onclick="window.print()">Imprimer / Enregistrer en PDF</button><button class="g" onclick="if(navigator.share){navigator.share({title:document.title,url:location.href})}else{navigator.clipboard&&navigator.clipboard.writeText(location.href);this.textContent=\'Lien copié\'}">Partager le lien</button></div>'
    + '<div class="page">' + (logoUrl("logo", logoKeyOf(site)) || company ? '<div class="top"><div>' : "") + (logoUrl("logo", logoKeyOf(site)) ? '<img src="' + logoUrl("logo", logoKeyOf(site)) + '" alt="" style="max-height:52px;max-width:220px;display:block;margin-bottom:6px">' : "") + (logoUrl("logo", logoKeyOf(site)) || company ? '</div><div class="co">' + company + '</div></div>' : "")
    + (fac ? '<h1>Facture</h1><div class="num">N° ' + esc(String(r.number || "—").replace(/^BC-/, "FA-")) + ' · émise le ' + esc(frDate(r.completedAt || Date.now(), false)) + '</div>' : '<h1>Bon de commande</h1><div class="num">N° ' + esc(r.number || "—") + ' · émis le ' + esc(frDate(r.createdAt, false)) + '</div>') + (fac ? "" : '<span class="st">' + esc(STATUS_FR[r.status] || r.status) + '</span>')
    + '<h2>Client</h2><table>' + row("Nom", r.clientName) + (fac ? row("Société", r.billCompany) : row("Téléphone", r.clientPhone)) + '</table>'
    + '<h2>Course</h2><table>' + row(fac ? "Date" : "Date et heure de prise en charge", fac ? frDate(r.completedAt || r.pickupAt || r.createdAt, false) : when) + row(fac ? "Départ" : "Lieu de départ", r.pickup.label) + row("Destination", r.dropoff.label)
    + (fac ? "" : row("Catégorie de véhicule", classOf(r.vehicleClass).label) + row("Note", r.notes)) + '</table>'
    + (fac ? "" : '<h2>Chauffeur et véhicule</h2>' + (d ? '<table>' + row("Chauffeur", d.name) + row("Téléphone", d.phone) + row("Véhicule", [d.vehicle, d.color].filter(Boolean).join(" ")) + row("Immatriculation", d.plate) + '</table>' : '<p style="color:#6b7280;margin:6px 0">À attribuer.</p>'))
    + (fac ? facTable(r, dco && dco.vatRate != null ? dco.vatRate : VAT_RATE) : '<h2>Tarif</h2><table><tr class="tot"><td>Prix de la course</td><td class="r">' + esc(effFare(r) > 0 ? eur(effFare(r)) : "À convenir") + '</td></tr></table>')
    + '</div>' + (fac ? '<script>var c=document.getElementById("co");if(c)c.onchange=function(){fetch("/api"+location.pathname+"/company"+location.search,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({company:c.value})}).then(function(){location.reload()})};var s=document.getElementById("pm");if(s)s.onchange=function(){var m=s.value;document.getElementById("paymode").textContent=m;fetch("/api"+location.pathname+"/payment"+location.search,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({mode:m})}).catch(function(){})}</script>' : "") + '</body></html>';
}
function serveBon(res, id, token) {
  if (!token || !same(token, bonToken(id))) { res.writeHead(403, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }); return res.end('<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Accès réservé</title><body style="font:16px system-ui;padding:40px;max-width:480px;margin:auto"><h2>Accès réservé</h2><p>Le bon de commande est réservé aux chauffeurs et à l’administration.</p></body>'); }
  const r = db.rides[id];
  if (!r) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Bon de commande introuvable"); }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
  res.end(renderBon(r));
}
async function facturePayment(req, res, id, token) {
  if (!token || !same(token, factureToken(id))) return sendJson(res, 403, { error: "Accès réservé." });
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable." });
  const b = await readBody(req);
  if (!PAY_MODES.includes(b.mode)) return sendJson(res, 400, { error: "Mode de paiement inconnu." });
  r.payMode = b.mode; saveDb();
  sendJson(res, 200, { ok: true, mode: r.payMode });
}
async function factureCompany(req, res, id, token) {
  if (!token || !same(token, factureToken(id))) return sendJson(res, 403, { error: "Accès réservé." });
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable." });
  const b = await readBody(req);
  r.billCompany = clean(b.company, 80); saveDb();
  sendJson(res, 200, { ok: true });
}
function serveFacture(res, id, token) {
  if (!token || !same(token, factureToken(id))) { res.writeHead(403, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }); return res.end('<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Accès réservé</title><body style="font-family:sans-serif;padding:30px"><h2>Accès réservé</h2><p>La facture est réservée à l’administration et aux associés.</p></body>'); }
  const r = db.rides[id];
  if (!r) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Facture introuvable"); }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
  res.end(renderBon(r, true));
}
const swJs = () => '/* notifications */\nself.addEventListener("install",()=>self.skipWaiting());\nself.addEventListener("activate",(e)=>e.waitUntil(self.clients.claim()));\n'
  + 'self.addEventListener("push",(e)=>{let d={};try{d=e.data.json()}catch(x){}\n  e.waitUntil(self.registration.showNotification(d.title||' + JSON.stringify(APP_NAME) + ',{body:d.body||"",icon:"' + (logoUrl("icon-192", "main") || "/icon-192.png") + '",badge:"' + (logoUrl("icon-192", "main") || "/icon-192.png") + '",tag:d.tag,renotify:!!d.tag,vibrate:[250,120,250,120,250],data:{url:d.url||"/"}}));});\n'
  + 'self.addEventListener("notificationclick",(e)=>{e.notification.close();const url=(e.notification.data&&e.notification.data.url)||"/";\n  e.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then((l)=>{for(const c of l){if(c.url.indexOf(url)>=0&&"focus" in c)return c.focus()}return self.clients.openWindow(url)}));});\n';


/* ---------------- SMS de confirmation (service externe facultatif) ---------------- */
const SMS_PROVIDER = ["twilio", "brevo"].includes((process.env.SMS_PROVIDER || "").toLowerCase()) ? process.env.SMS_PROVIDER.toLowerCase() : "";
const SMS_SENDER = clean(process.env.SMS_SENDER || APP_NAME.replace(/[^A-Za-z0-9 ]/g, ""), 11) || "Route";
const SMS_DAILY_LIMIT = envNum("SMS_DAILY_LIMIT", 200);
const TWILIO = { sid: process.env.TWILIO_ACCOUNT_SID || "", token: process.env.TWILIO_AUTH_TOKEN || "", from: process.env.TWILIO_FROM || SMS_SENDER, base: process.env.SMS_TWILIO_BASE || "https://api.twilio.com" };
const BREVO = { key: process.env.BREVO_API_KEY || "", base: process.env.SMS_BREVO_BASE || "https://api.brevo.com" };
const smsConfigured = () => (SMS_PROVIDER === "twilio" && !!TWILIO.sid && !!TWILIO.token) || (SMS_PROVIDER === "brevo" && !!BREVO.key);
// Numéro au format international : « 06 12 34 56 78 » devient « +33612345678 »
function toE164(p) {
  let d = String(p || "").replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.slice(1); else if (d.startsWith("00")) d = d.slice(2); else if (d.startsWith("0")) d = "33" + d.slice(1); else if (/^[67]\d{8}$/.test(d)) d = "33" + d;
  return /^\d{10,15}$/.test(d) ? "+" + d : null;
}
function httpCall(urlStr, opts) {
  return new Promise((resolve) => {
    try {
      const u = new URL(urlStr), lib = u.protocol === "http:" ? http : https;
      const req = lib.request({ method: opts.method || "POST", hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search, headers: opts.headers, timeout: 12000 }, (res) => { const ch = []; res.on("data", (c) => ch.push(c)); res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(ch).toString("utf8") })); });
      req.on("timeout", () => { req.destroy(); resolve({ status: 0, text: "délai dépassé" }); });
      req.on("error", (e) => resolve({ status: 0, text: String(e.message || e) }));
      req.end(opts.body);
    } catch (e) { resolve({ status: 0, text: String(e.message || e) }); }
  });
}
async function sendSms(toE, text) {
  let r;
  if (SMS_PROVIDER === "twilio") {
    const body = new URLSearchParams({ To: toE, From: TWILIO.from, Body: text }).toString();
    r = await httpCall(TWILIO.base + "/2010-04-01/Accounts/" + encodeURIComponent(TWILIO.sid) + "/Messages.json", { headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body), Authorization: "Basic " + Buffer.from(TWILIO.sid + ":" + TWILIO.token).toString("base64") }, body });
  } else {
    const body = JSON.stringify({ sender: SMS_SENDER, recipient: toE.slice(1), content: text, type: "transactional" });
    r = await httpCall(BREVO.base + "/v3/transactionalSMS/sms", { headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), "api-key": BREVO.key, Accept: "application/json" }, body });
  }
  if (r.status >= 200 && r.status < 300) return { ok: true };
  let msg = r.text; try { const j = JSON.parse(r.text); msg = j.message || j.error || msg; } catch (e) {}
  return { ok: false, error: clean(String(msg), 160) || "Erreur " + r.status };
}
function smsToday() { const day = new Date().toISOString().slice(0, 10); if (!db.smsDay || db.smsDay.day !== day) db.smsDay = { day, n: 0 }; return db.smsDay; }

// Confirmation d'une commande par l'équipe (+ SMS au client)
async function confirmRide(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  if (r.status === "cancelled" || r.status === "expired") return sendJson(res, 409, { error: "Cette course est annulée ou expirée." });
  const text = clean(b.text, 480), to = toE164(r.clientPhone);
  const sms = { mode: smsConfigured() ? "auto" : "manual", to, text };
  if (b.send === true) {
    if (!smsConfigured()) return sendJson(res, 409, { error: "Aucun service SMS n’est connecté : envoyez le message depuis votre téléphone.", mode: "manual" });
    if (!to) return sendJson(res, 400, { error: "Le numéro de téléphone du client n’est pas valide." });
    if (!text) return sendJson(res, 400, { error: "Le message est vide." });
    const day = smsToday();
    if (day.n >= SMS_DAILY_LIMIT) return sendJson(res, 429, { error: "Limite de " + SMS_DAILY_LIMIT + " SMS par jour atteinte." });
    const out = await sendSms(to, text);
    r.smsAt = Date.now(); r.smsTo = to; r.smsStatus = out.ok ? "sent" : "failed"; r.smsError = out.ok ? null : out.error;
    if (out.ok) day.n++;
    sms.status = r.smsStatus; sms.error = r.smsError;
  } else if (b.manual === true) { r.smsAt = Date.now(); r.smsTo = to; r.smsStatus = "manual"; r.smsError = null; sms.status = "manual"; }
  if (!r.confirmedAt) { r.confirmedAt = Date.now(); r.confirmedBy = "Admin"; }
  saveDb();
  addEvent("confirmed", r, "Commande " + r.number + " confirmée" + (sms.status === "sent" ? " · SMS envoyé à " + r.clientName : sms.status === "failed" ? " · échec de l’envoi du SMS (" + r.smsError + ")" : sms.status === "manual" ? " · SMS envoyé depuis le téléphone" : ""));
  sendJson(res, 200, { ride: { ...r, bonToken: bonToken(r.id) }, sms });
}
function smsInfo(req, res) { sendJson(res, 200, { configured: smsConfigured(), provider: smsConfigured() ? SMS_PROVIDER : null, sender: SMS_SENDER, phone: COMPANY.phone, sentToday: smsToday().n, dailyLimit: SMS_DAILY_LIMIT }); }


// --- sites (marques) : annuaire géré par l'administrateur
const siteView = (x) => ({ ...x });
function sitesList(req, res) { sendJson(res, 200, db.sites.map(siteView)); }
async function siteSave(req, res) {
  const b = await readBody(req);
  const name = String(b.name || "").replace(/[^\p{L}\p{N} '’&.,\-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (name.length < 2) return sendJson(res, 400, { error: "Donnez un nom au site (2 caractères minimum)." });
  const theme = SITE_THEMES.includes(b.theme) ? b.theme : "coral";
  const accent = /^#[0-9a-fA-F]{6}$/.test(b.accent || "") ? b.accent.toUpperCase() : "";
  const host = String(b.host || "").toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").trim();
  if (host && !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(host)) return sendJson(res, 400, { error: "Domaine invalide (exemple : reservation.monsite.fr)." });
  const existing = b.id ? db.sites.find((x) => x.id === b.id) : null;
  if (b.id && !existing) return sendJson(res, 404, { error: "Site introuvable" });
  if (!existing && db.sites.length >= 30) return sendJson(res, 400, { error: "30 sites maximum." });
  let slug = existing ? existing.slug : slugify(b.slug || name) || "site";
  if (!existing) { const base = slug; let i = 2; while (db.sites.some((x) => x.slug === slug)) slug = base.slice(0, 26) + "-" + i++; }
  if (host && db.sites.some((x) => x.host === host && x.id !== (existing && existing.id))) return sendJson(res, 409, { error: "Ce domaine est déjà utilisé par un autre site." });
  const data = { name, theme, accent, host, phone: clean(b.phone, 20), company: clean(String(b.company || "").replace(/[^\p{L}\p{N} '’&.,\-]/gu, ""), 80) };
  let site;
  if (existing) { Object.assign(existing, data); site = existing; }
  else { site = { id: crypto.randomUUID().slice(0, 8), slug, ...data, createdAt: Date.now() }; db.sites.push(site); }
  saveDb();
  sendJson(res, existing ? 200 : 201, siteView(site));
}
function siteDelete(req, res, id) {
  const i = db.sites.findIndex((x) => x.id === id);
  if (i < 0) return sendJson(res, 404, { error: "Introuvable" });
  db.sites.splice(i, 1); saveDb();
  sendJson(res, 200, { ok: true });
}


// --- le propriétaire est aussi chauffeur : son identifiant chauffeur est enregistré par l'admin (priorité et reprise de course)
function ownerGet(req, res) { sendJson(res, 200, { driverId: db.ownerId || null, prioritySeconds: OWNER_PRIORITY_MS / 1000 }); }
async function ownerSet(req, res) {
  const b = await readBody(req);
  const id = clean(b.driverId, 60);
  if (!id) return sendJson(res, 400, { error: "driverId requis" });
  db.ownerId = id; saveDb();
  sendJson(res, 200, { ok: true, driverId: id });
}
// Reprendre une course acceptée par un chauffeur de l'appli (tant que le client n'est pas monté)
async function takeoverRide(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  const did = clean(b.driverId, 60), p = b.driver || {};
  if (!did) return sendJson(res, 400, { error: "driverId requis" });
  if (r.status !== "accepted" || !r.driver || r.driver.external) return sendJson(res, 409, { error: "Seule une course acceptée par un chauffeur de l’appli, pas encore démarrée, peut être reprise." });
  if (r.driverId === did) return sendJson(res, 409, { error: "Cette course est déjà la vôtre." });
  if (isSoon(r, Date.now()) && driverIsBusy(did)) return sendJson(res, 409, { error: "Vous avez déjà une course en cours." });
  const prev = { id: r.driverId, name: (r.driver && r.driver.name) || "le chauffeur" };
  touchDriver(did, p.name, false);
  if (!db.ownerId) db.ownerId = did;
  r.driverId = did; r.acceptedAt = Date.now(); r.takenFrom = prev.name;
  r.driver = { name: clean(p.name, 40) || "Chauffeur", phone: clean(p.phone, 20), vehicle: clean(p.vehicle, 50), color: clean(p.color, 20), plate: clean(p.plate, 15) };
  saveDb();
  addEvent("accepted", r, "Course " + r.number + " reprise à " + prev.name + " par " + r.driver.name + roleTag(r.driverId) + " (" + rideLine(r) + ")");
  const pd = db.drivers[prev.id];
  if (pd && (pd.push || []).length) pushList(pd.push.map((sub) => ({ holder: pd.push, sub })), { title: "Course reprise", body: "La course " + rideLine(r) + " vous a été retirée par la centrale.", tag: "takeover-" + r.id, url: "/driver" }, { urgency: "high" });
  sendJson(res, 200, { ...r, bonToken: bonToken(r.id) });
}


// --- lien de suivi en direct (à envoyer au client : commande par téléphone, ou n'importe quelle course)
const findByTrack = (token) => (/^[A-Za-z0-9_-]{16}$/.test(token || "") ? Object.values(db.rides).find((r) => r.trackToken === token) || null : null);
function trackExpired(r, now) {
  if (!["completed", "cancelled", "expired"].includes(r.status)) return false;
  return now - (r.completedAt || r.cancelledAt || r.expiredAt || r.createdAt) > TRACK_LINK_MS;
}
function promoView(r) {   // l'offre « −10 % prochain trajet » telle que le client la voit (ou null)
  const pc = promoCodeOf(r);
  return pc && !r.promoUsedAt && r.promoExpires > Date.now() ? { code: r.promoUnlocked ? pc : "", unlocked: !!r.promoUnlocked, pct: PROMO_PCT, expiresAt: r.promoExpires } : null;
}
function trackView(r) {
  const now = Date.now();
  const site = r.siteId ? db.sites.find((x) => x.id === r.siteId) : null;
  const hold = r.source === "app" && !r.confirmedAt && r.pickupAt && r.pickupAt > now + 30 * 60 * 1000;   // réservation pas encore confirmée : pas de chauffeur visible
  const t = hold ? null : trackingFor(r, true);
  const dr = !hold && r.driver && ["accepted", "in_progress", "completed"].includes(r.status) ? { name: r.driver.anon ? "" : r.driver.name, vehicle: r.driver.vehicle || "", color: r.driver.color || "", plate: r.driver.plate || "", phone: r.driver.phone || "", external: !!r.driver.external } : null;
  const promo = promoView(r);
  return { promo, status: r.status, siteSlug: site ? site.slug : "", number: r.number, vehicleClass: r.vehicleClass || "berline", pickup: r.pickup, dropoff: r.dropoff, fare: r.fare, finalFare: r.finalFare || null, estimate: r.estimate || null, pickupAt: r.pickupAt || null, confirmedAt: r.confirmedAt || null, completedAt: r.completedAt || null, driver: dr, driverPos: t ? t.driverPos : null, eta: t ? t.eta : null, rating: r.rating || null, enrouteAt: r.enrouteAt || null, arrivedAt: r.arrivedAt || null, companyPhone: (site && site.phone) || COMPANY.phone || "", siteName: site ? site.name : null };
}
function trackApi(req, res, token) {
  if (limited("track:" + ipOf(req), 240, 60 * 1000)) return sendJson(res, 429, { error: "Trop de requêtes." });
  expireOld();
  const r = findByTrack(token);
  if (!r) return sendJson(res, 404, { error: "Lien de suivi introuvable." });
  if (trackExpired(r, Date.now())) return sendJson(res, 410, { error: "Ce lien de suivi a expiré." });
  res.setHeader("Cache-Control", "no-store");
  sendJson(res, 200, trackView(r));
}
function trackPage(req, res, token) {
  const msg = (code, text) => { res.writeHead(code, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" }); res.end('<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Suivi</title></head><body style="font-family:system-ui,sans-serif;max-width:420px;margin:18vh auto;padding:0 24px;text-align:center;color:#223"><h2>' + esc(text) + '</h2><p style="color:#667">Pour toute question, contactez directement votre chauffeur ou notre équipe.</p></body></html>'); };
  const r = findByTrack(token);
  if (!r) return msg(404, "Lien de suivi introuvable");
  if (trackExpired(r, Date.now())) return msg(410, "Ce lien de suivi a expiré");
  servePage(res, "client", r.siteId ? db.sites.find((x) => x.id === r.siteId) || null : null, token);
}


// --- lien pour un chauffeur extérieur (sans application) : il voit la course, ouvre le GPS, et signale « client à bord » / « course terminée »
const extTokenOf = (r) => { if (!r.extToken) { r.extToken = crypto.randomBytes(12).toString("base64url"); trackDirty = true; } return r.extToken; };
const findByExt = (token) => (/^[A-Za-z0-9_-]{16}$/.test(token || "") ? Object.values(db.rides).find((r) => r.extToken === token && r.driver && r.driver.external) || null : null);
function extView(r) {
  const site = r.siteId ? db.sites.find((x) => x.id === r.siteId) : null;
  return { signName: site ? site.name : "", number: r.number, status: r.status, pickup: r.pickup, dropoff: r.dropoff, pickupAt: r.pickupAt || null, clientName: r.clientName, clientPhone: r.clientPhone || "", notes: r.notes || "", enrouteAt: r.enrouteAt || null, arrivedAt: r.arrivedAt || null, fare: r.fare, customFare: !!r.customFare, finalFare: r.finalFare || null, commissionPct: r.extCommissionPct || 0, commission: commissionOf(r), distanceKm: r.distanceKm, durationMin: r.durationMin, vehicleClass: r.vehicleClass || "berline", driverName: r.driver && !r.driver.anon ? r.driver.name : "", companyPhone: (site && site.phone) || COMPANY.phone || "", vehicle: r.driver ? { vehicle: r.driver.vehicle || "", color: r.driver.color || "", plate: r.driver.plate || "" } : null };
}
const extExpired = (r) => ["completed", "cancelled", "expired"].includes(r.status) && Date.now() - (r.completedAt || r.cancelledAt || r.expiredAt || r.createdAt) > TRACK_LINK_MS;
function extApi(req, res, token) {
  if (limited("ext:" + ipOf(req), 240, 60 * 1000)) return sendJson(res, 429, { error: "Trop de requêtes." });
  expireOld();
  const r = findByExt(token);
  if (!r) return sendJson(res, 404, { error: "Lien introuvable ou course retirée." });
  if (extExpired(r)) return sendJson(res, 410, { error: "Ce lien a expiré." });
  res.setHeader("Cache-Control", "no-store");
  sendJson(res, 200, extView(r));
}
async function extPosition(req, res, token) {
  if (limited("extpos:" + ipOf(req), 30, 60 * 1000)) return sendJson(res, 429, { error: "Trop de requêtes." });
  const b = await readBody(req);
  const r = findByExt(token);
  if (!r || (r.status !== "accepted" && r.status !== "in_progress")) return sendJson(res, 404, { error: "Course non active." });
  if (!isNum(b.lat) || !isNum(b.lng) || Math.abs(b.lat) > 90 || Math.abs(b.lng) > 180) return sendJson(res, 400, { error: "Position invalide" });
  const h = { pos: r.extPos };
  applyPosition(h, b, "ext");
  r.extPos = h.pos; trackDirty = true;
  sendJson(res, 200, { ok: true });
}
// le chauffeur extérieur écrit lui-même son véhicule (tout est facultatif)
async function extVehicle(req, res, token) {
  if (limited("extveh:" + ipOf(req), 30, 60 * 1000)) return sendJson(res, 429, { error: "Trop de requêtes." });
  const b = await readBody(req);
  const r = findByExt(token);
  if (!r) return sendJson(res, 404, { error: "Lien introuvable ou course retirée." });
  const v = { vehicle: clean(b.vehicle, 50), color: clean(b.color, 20), plate: clean(b.plate, 15) };
  Object.assign(r.driver, v);
  const nm = clean(b.name, 40);
  if (nm && nm !== r.driver.name) { r.driver.name = nm; delete r.driver.anon; }
  const e = db.externals.find((x) => "ext:" + x.id === r.driverId);
  if (e) Object.assign(e, v);
  saveDb();
  sendJson(res, 200, extView(r));
}

// --- Modifier la course (administration, chauffeur de la course, associés, chauffeur extérieur — jamais le client)
const EDITABLE = ["searching", "accepted", "in_progress"];
function applyEdit(r, b, by, isAdminEdit) {
  if (!EDITABLE.includes(r.status)) return { error: "Cette course n’est plus modifiable." };
  const ch = [];
  const pk = b.pickup && validPlace(b.pickup) ? { label: clean(b.pickup.label, 160), lat: b.pickup.lat, lng: b.pickup.lng } : null;
  const dp = b.dropoff && validPlace(b.dropoff) ? { label: clean(b.dropoff.label, 160), lat: b.dropoff.lat, lng: b.dropoff.lng } : null;
  if ((b.pickup && !pk) || (b.dropoff && !dp)) return { error: "Adresse invalide." };
  const moved = (pk && pk.label !== r.pickup.label) || (dp && dp.label !== r.dropoff.label);
  if (moved) {
    if (!isNum(b.distanceKm) || b.distanceKm <= 0 || b.distanceKm > 500) return { error: "Distance invalide : choisissez de nouveau l’adresse dans la liste." };
    if (pk && pk.label !== r.pickup.label) { r.pickup = pk; ch.push("départ"); }
    if (dp && dp.label !== r.dropoff.label) { r.dropoff = dp; ch.push("destination"); }
    r.distanceKm = round2(b.distanceKm);
    r.durationMin = isNum(b.durationMin) ? Math.round(Math.max(1, Math.min(600, b.durationMin))) : r.durationMin;
    if (pk && ch.includes("départ")) r.cityKm = isNum(b.cityKm) && b.cityKm >= 0 && b.cityKm <= 500 ? round2(b.cityKm) : null;
    // nouveau tarif calculé seulement si le prix n’a pas été fixé à la main
    if (r.fare > 0 && !r.customFare && !r.finalFare) {
      let pr = priceFor(r.distanceKm, r.pickupAt, r.vehicleClass, Date.now(), { durationMin: r.durationMin, pickup: r.pickup, cityKm: r.cityKm });
      if (r.discountPct > 0) { pr = applyPromo(pr, r.discountPct); r.discountAmt = pr.discountAmt; }
      r.fare = pr.fare; r.pricing = pr; r.estimate = { low: Math.floor(pr.fare * (1 - ESTIMATE_PERCENT / 100)), high: Math.ceil(pr.fare) };
    }
    trackDirty = true;
  }
  if (b.clientName !== undefined) { const v = clean(b.clientName, 40); if (v && v !== r.clientName) { r.clientName = v; ch.push("nom du client"); } }
  if (b.clientPhone !== undefined) { const v = clean(b.clientPhone, 20); if (v && v.replace(/\D/g, "").length >= 6 && v !== r.clientPhone) { r.clientPhone = v; ch.push("téléphone du client"); } }
  if (b.notes !== undefined) { const v = clean(b.notes, 500); if (v !== (r.notes || "")) { r.notes = v; ch.push("note"); } }
  if (b.pickupAt !== undefined && b.pickupAt !== null && b.pickupAt !== "" && isAdminEdit !== "ext") {
    const t = Number(b.pickupAt), now = Date.now();
    if (!Number.isFinite(t) || t < now - 10 * 60 * 1000 || t > now + 60 * 24 * 3600 * 1000) return { error: "Date de prise en charge invalide." };
    const v = t <= now + 5 * 60 * 1000 ? null : Math.round(t);
    if (v !== (r.pickupAt || null)) { r.pickupAt = v; r.remind60 = false; r.remind30 = false; ch.push("heure"); }
  }
  if (r.driver && (b.vehicle !== undefined || b.color !== undefined || b.plate !== undefined)) {
    const v = { vehicle: clean(b.vehicle === undefined ? r.driver.vehicle : b.vehicle, 50), color: clean(b.color === undefined ? r.driver.color : b.color, 20), plate: clean(b.plate === undefined ? r.driver.plate : b.plate, 15) };
    if (v.vehicle !== (r.driver.vehicle || "") || v.color !== (r.driver.color || "") || v.plate !== (r.driver.plate || "")) { Object.assign(r.driver, v); ch.push("véhicule"); }
    const e = db.externals.find((x) => "ext:" + x.id === r.driverId);
    if (e) Object.assign(e, v);
  }
  if (!ch.length) return { changed: [] };
  const txt = "Course " + r.number + " modifiée par " + by + " (" + ch.join(", ") + ") · " + rideLine(r);
  saveDb();
  addEvent("edited", r, txt, by === "la centrale" ? null : "Course modifiée");
  // prévenir le chauffeur de l’application si ce n’est pas lui qui a modifié
  const d = r.driverId && db.drivers[r.driverId];
  if (d && d.push && d.push.length && by !== (r.driver && r.driver.name) && !ch.every((c) => c === "véhicule")) {
    pushList(d.push.map((sub) => ({ holder: d.push, sub })), { title: "Course modifiée", body: txt, tag: "edit-" + r.id, url: "/driver" }, { urgency: "high" });
  }
  return { changed: ch };
}
async function adminEditRide(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  if (!r) return sendJson(res, 404, { error: "Course introuvable" });
  const o = applyEdit(r, b, "la centrale", "admin");
  if (o.error) return sendJson(res, 400, { error: o.error });
  sendJson(res, 200, { ok: true, changed: o.changed });
}
async function driverEditRide(req, res, id) {
  const b = await readBody(req);
  const r = db.rides[id];
  const driverId = clean(b.driverId, 60);
  if (!r || !driverId) return sendJson(res, 404, { error: "Course introuvable" });
  const mine = r.driverId === driverId || (r.postedBy && r.postedBy.id === driverId && r.status === "searching");
  if (!mine && !isPartner(driverId)) return sendJson(res, 403, { error: "Vous ne pouvez pas modifier cette course." });
  if (r.status === "searching" && !visibleTo(r, driverId)) return sendJson(res, 403, { error: "Vous ne pouvez pas modifier cette course." });
  const by = (db.drivers[driverId] && db.drivers[driverId].name) || "un chauffeur";
  const o = applyEdit(r, b, by, "driver");
  if (o.error) return sendJson(res, 400, { error: o.error });
  sendJson(res, 200, { ok: true, changed: o.changed, ride: forDriverFull(r) });
}
// Le chauffeur extérieur transmet une demande de retour (client qui veut revenir) : nouvelle course à la centrale, adresses inversées
async function extReturnRide(req, res, token) {
  if (limited("extret:" + token, 5, 60 * 60 * 1000)) return sendJson(res, 429, { error: "Trop de demandes. Réessayez plus tard." });
  const b = await readBody(req);
  const r = findByExt(token);
  if (!r || r.status === "cancelled") return sendJson(res, 404, { error: "Lien introuvable ou course retirée." });
  let pickupAt = null;
  if (b.pickupAt !== undefined && b.pickupAt !== null && b.pickupAt !== "") {
    const t = Number(b.pickupAt), now = Date.now();
    if (!Number.isFinite(t) || t < now - 10 * 60 * 1000 || t > now + 60 * 24 * 3600 * 1000) return sendJson(res, 400, { error: "Date de retour invalide." });
    pickupAt = t <= now + 5 * 60 * 1000 ? null : Math.round(t);
  }
  const name = r.driver.name || "Chauffeur extérieur";
  const note = clean(b.note, 300);
  const data = {
    notes: ("Retour de la course " + r.number + " (demandé par " + name + ")" + (note ? " · " + note : "")).slice(0, 500),
    pickupAt, vehicleClass: r.vehicleClass,
    pickup: r.dropoff, dropoff: r.pickup,
    distanceKm: r.distanceKm, durationMin: r.durationMin || null, cityKm: null,
    clientName: r.clientName, clientPhone: r.clientPhone,
  };
  const ride = newRide(data, 0, "ext", { postedBy: { id: r.driverId, name }, declinedBy: [], adminOnly: true, pricing: null, customFare: true });
  ride.notesBy = name; ride.notesAt = Date.now();
  saveDb();
  addEvent("created", ride, "Demande de retour de " + name + " pour " + ride.clientName + " (" + ride.number + ") · " + rideLine(ride) + (pickupAt ? " · " + new Date(pickupAt).toLocaleString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" }) : " · dès que possible") + " · à traiter par la centrale", "Demande de retour · " + name);
  sendJson(res, 201, { ok: true, number: ride.number });
}
async function extEditRide(req, res, token) {
  if (limited("extedit:" + ipOf(req), 40, 60 * 1000)) return sendJson(res, 429, { error: "Trop de requêtes." });
  const b = await readBody(req);
  const r = findByExt(token);
  if (!r) return sendJson(res, 404, { error: "Lien introuvable ou course retirée." });
  const o = applyEdit(r, b, r.driver.name, "ext");
  if (o.error) return sendJson(res, 400, { error: o.error });
  sendJson(res, 200, extView(r));
}

// --- Rappels : 1 h et 30 min avant une course programmée
const REMIND_STEPS = [{ key: "remind60", ms: 60 * 60 * 1000 }, { key: "remind30", ms: 30 * 60 * 1000 }];
function remindRides() {
  const now = Date.now();
  let dirty = false;
  for (const r of Object.values(db.rides)) {
    if (!r.pickupAt || !["searching", "accepted"].includes(r.status)) continue;
    const due = REMIND_STEPS.filter((s) => now >= r.pickupAt - s.ms);
    if (!due.length || due.every((s) => r[s.key])) continue;
    const urgent = due[due.length - 1];
    const wasSent = !!r[urgent.key];
    due.forEach((s) => { r[s.key] = true; });
    dirty = true;
    if (wasSent || now > r.pickupAt + 5 * 60 * 1000) continue;
    const mins = Math.max(0, Math.round((r.pickupAt - now) / 60000));
    const lead = mins >= 50 ? "1 h" : mins + " min";
    const who = r.driver ? "chauffeur : " + r.driver.name + (r.driver.external ? " (extérieur)" : "") : "⚠️ pas encore de chauffeur";
    const txt = "Rappel : course " + r.number + " dans " + lead + " (" + new Date(r.pickupAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" }) + ") · " + rideLine(r) + " · " + who;
    addEvent("reminder", r, txt, "Rappel course dans " + lead);
    const d = r.driverId && db.drivers[r.driverId];
    if (d && d.push && d.push.length) pushList(d.push.map((sub) => ({ holder: d.push, sub })), { title: "Rappel : course dans " + lead, body: txt, tag: "remind-" + r.id + "-" + urgent.key, url: "/driver" }, { urgency: "high" });
  }
  if (dirty) saveDb();
}
async function extDo(req, res, token) {
  if (limited("extdo:" + ipOf(req), 60, 60 * 1000)) return sendJson(res, 429, { error: "Trop de requêtes." });
  const b = await readBody(req);
  const r = findByExt(token);
  if (!r) return sendJson(res, 404, { error: "Lien introuvable ou course retirée." });
  if (b.fare !== undefined && b.fare !== "" && b.fare !== null) { const fe = setFinalFare(r, b.fare, r.driver.name); if (fe) return sendJson(res, 400, { error: fe }); }
  if (b.action === "fare") { saveDb(); return sendJson(res, 200, extView(r)); }
  if (!extStep(r, b.action)) return sendJson(res, 409, { error: "Action impossible à ce stade." });
  saveDb();
  sendJson(res, 200, extView(r));
}
function extPage(req, res, token) {
  const msg = (code, text) => { res.writeHead(code, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" }); res.end('<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Course</title></head><body style="font-family:system-ui,sans-serif;max-width:420px;margin:18vh auto;padding:0 24px;text-align:center;color:#223"><h2>' + esc(text) + '</h2><p style="color:#667">Contactez directement la personne qui vous a envoyé ce lien.</p></body></html>'); };
  const r = findByExt(token);
  if (!r) return msg(404, "Lien introuvable ou course retirée");
  if (extExpired(r)) return msg(410, "Ce lien a expiré");
  servePage(res, "client", r.siteId ? db.sites.find((x) => x.id === r.siteId) || null : null, null, null, token);
}


// --- logos : le logo de l'application (« main ») et celui de chaque site, envoyés depuis l'admin (images PNG préparées dans le navigateur)
function readBigBody(req, max) {
  return new Promise((resolve, reject) => {
    let raw = "", over = false;
    req.on("data", (c) => { if (over) return; raw += c; if (raw.length > max) { over = true; raw = ""; reject(new Error("Image trop volumineuse")); } });   // on continue de lire (sans garder) pour pouvoir répondre proprement
    req.on("end", () => { if (over) return; try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(new Error("JSON invalide")); } });
    req.on("error", reject);
  });
}
function pngFromDataUrl(s, maxBytes, w, h) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(s || ""));
  if (!m) return null;
  const buf = Buffer.from(m[1], "base64");
  if (buf.length < 70 || buf.length > maxBytes || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) return null;
  const W = buf.readUInt32BE(16), H = buf.readUInt32BE(20);
  if (w ? W !== w || H !== h : W < 16 || W > 1200 || H < 16 || H > 800) return null;
  return buf;
}
const logoKeyOf = (site) => (site ? site.id : "main");
function logoUrl(kind, key) { const l = db.logos[key]; return l ? "/brand/" + kind + "/" + key + "?v=" + l.v : null; }
function logosList(req, res) { sendJson(res, 200, Object.fromEntries(Object.entries(db.logos).map(([k, l]) => [k, { v: l.v }]))); }
async function logoSave(req, res) {
  let b; try { b = await readBigBody(req, 1500000); } catch (e) { return sendJson(res, 413, { error: e.message }); }
  const target = String(b.target || "");
  if (target !== "main" && !db.sites.some((x) => x.id === target)) return sendJson(res, 404, { error: "Site introuvable" });
  const logo = pngFromDataUrl(b.logo, 300000), i512 = pngFromDataUrl(b.icon512, 300000, 512, 512), i192 = pngFromDataUrl(b.icon192, 120000, 192, 192);
  if (!logo || !i512 || !i192) return sendJson(res, 400, { error: "Image invalide ou trop lourde (PNG attendu : logo, icône 512 et icône 192)." });
  db.logos[target] = { logo: logo.toString("base64"), i512: i512.toString("base64"), i192: i192.toString("base64"), v: Date.now() };
  saveDb();
  sendJson(res, 200, { ok: true, v: db.logos[target].v });
}
async function logoDelete(req, res) {
  const b = await readBody(req);
  const target = String(b.target || "");
  if (!db.logos[target]) return sendJson(res, 404, { error: "Aucun logo" });
  delete db.logos[target]; saveDb();
  sendJson(res, 200, { ok: true });
}
function serveLogo(res, kind, key) {
  const l = db.logos[key];
  if (!l || !["logo", "icon-192", "icon-512"].includes(kind)) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Introuvable"); }
  const buf = Buffer.from(kind === "logo" ? l.logo : kind === "icon-192" ? l.i192 : l.i512, "base64");
  res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=604800", "X-Content-Type-Options": "nosniff", "Content-Length": buf.length });
  res.end(buf);
}


// --- propositions d'adresses pendant la saisie (comme Google Maps) : IGN Géoplateforme (adresses + lieux, gratuit, sans clé), puis OpenStreetMap en secours
const GEOCODE_URL = process.env.GEOCODE_URL || "https://data.geopf.fr/geocodage/completion/";
const NOMINATIM_URL = process.env.NOMINATIM_URL || "https://nominatim.openstreetmap.org/search";
const geoCache = new Map();
async function fetchJsonTimeout(url, ms, headers) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal, headers }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); } finally { clearTimeout(t); }
}
const geoShort = (l) => String(l || "").split(",").slice(0, 3).join(",").trim();
async function geocodeApi(req, res, url) {
  if (limited("geo:" + ipOf(req), 120, 60 * 1000)) return sendJson(res, 429, { error: "Trop de recherches, patientez un instant." });
  const q = clean(url.searchParams.get("q"), 120).trim();
  if (q.length < 3) return sendJson(res, 200, { results: [] });
  const key = q.toLowerCase(), hit = geoCache.get(key), now = Date.now();
  if (hit && now - hit.at < 10 * 60 * 1000) return sendJson(res, 200, { results: hit.results, source: hit.source, cached: true });
  let results = [], source = "ign", failed = 0;
  const add = (label, lat, lng) => { label = String(label || "").trim(); if (label && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !results.some((r) => r.label === label)) results.push({ label, lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 }); };
  try {
    const j = await fetchJsonTimeout(GEOCODE_URL + "?" + new URLSearchParams({ text: q, maximumResponses: "7", type: "StreetAddress,PositionOfInterest" }), 4000);
    for (const it of (j.results || [])) add(it.fulltext, Number(it.y), Number(it.x));
  } catch (e) { failed++; }
  if (results.length < 2) {
    try {
      const j = await fetchJsonTimeout(NOMINATIM_URL + "?" + new URLSearchParams({ format: "jsonv2", limit: "5", countrycodes: "fr", "accept-language": "fr", q }), 4000, { "User-Agent": "M-Drivers/1.0 (reservation de chauffeur)" });
      if (Array.isArray(j)) { if (results.length === 0) source = "osm"; for (const x of j) add(geoShort(x.display_name), parseFloat(x.lat), parseFloat(x.lon)); }
    } catch (e) { failed++; }
  }
  if (!results.length && failed >= 2) return sendJson(res, 502, { error: "Recherche d’adresses indisponible." });
  results = results.slice(0, 6);
  if (geoCache.size > 500) geoCache.delete(geoCache.keys().next().value);
  if (results.length) geoCache.set(key, { at: now, results, source });
  sendJson(res, 200, { results, source });
}


// --- lien de configuration du suivi GPS : l'admin l'envoie par WhatsApp au chauffeur (page simple, sans connexion)
const originOf = (req) => String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim() + "://" + String(req.headers.host || "");
function adminGpsLink(req, res, id) {
  const d = db.drivers[id];
  if (!d) return sendJson(res, 404, { error: "Chauffeur inconnu" });
  const key = gpsKeyOf(d); saveDb();
  sendJson(res, 200, { url: originOf(req) + "/gps/" + key });
}
function gpsSetupInfo(req, res, key) {
  if (limited("gpssetup:" + ipOf(req), 120, 60 * 1000)) return sendJson(res, 429, { error: "Trop de requêtes." });
  const d = findByGpsKey(key);
  if (!d) return sendJson(res, 404, { error: "Lien introuvable." });
  const now = Date.now();
  res.setHeader("Cache-Control", "no-store");
  sendJson(res, 200, { name: String(d.name || "").split(" ")[0], serverUrl: originOf(req), key: d.gpsKey, ageSec: d.gpsAt ? Math.round((now - d.gpsAt) / 1000) : null, accepting: isAvailable(d, now) || driverIsBusy(d.id) });
}
function gpsSetupPage(req, res, key) {
  const d = findByGpsKey(key);
  if (!d) { res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" }); return res.end('<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Lien introuvable</title></head><body style="font-family:system-ui,sans-serif;max-width:420px;margin:18vh auto;padding:0 24px;text-align:center;color:#223"><h2>Lien introuvable</h2><p style="color:#667">Demandez un nouveau lien à votre responsable.</p></body></html>'); }
  servePage(res, "driver", null, null, key);
}

/* ---------------- Serveur ---------------- */
// Routes réservées au propriétaire (l'équipe) ou refusées au « gestionnaire »
const TEAM_ONLY = (p, parts) => p === "/api/admin/team" || parts[2] === "team";
const MANAGER_DENIED = (p, parts, m) => m === "POST" && (p === "/api/admin/events/clear" || p === "/api/admin/reset-rides" || p === "/api/admin/rides/delete" || p === "/api/admin/logo" || p === "/api/admin/logo/delete" || p === "/api/admin/owner" || p === "/api/admin/sites" || (parts[2] === "sites" && parts[4] === "delete") || (parts[2] === "drivers" && (parts[4] === "delete" || parts[4] === "partner")) || (parts[2] === "externals" && parts[4] === "delete"));
async function teamRoutes(req, res, p, parts, m, who) {
  if (p === "/api/admin/me" && m === "GET") return sendJson(res, 200, { id: who.id, name: who.name, role: who.role });
  if (who.role !== "owner" || !ADMIN_KEY) return sendJson(res, 403, { error: "Réservé au propriétaire." });
  const pub = (a) => ({ id: a.id, name: a.name, role: a.role, createdAt: a.createdAt, lastSeen: a.lastSeen || null });
  if (p === "/api/admin/team" && m === "GET") return sendJson(res, 200, { members: db.admins.map(pub), events: db.events.filter((e) => e.by).slice(0, 12) });
  if (p === "/api/admin/team" && m === "POST") {
    const b = await readBody(req), name = clean(b.name, 30), role = b.role === "manager" ? "manager" : "full";
    if (name.length < 2) return sendJson(res, 400, { error: "Indiquez un prénom." });
    if (db.admins.length >= 20) return sendJson(res, 400, { error: "20 personnes maximum." });
    const key = newTeamKey(), a = { id: crypto.randomUUID(), name, role, keyHash: keyHash(key), createdAt: Date.now(), lastSeen: null };
    db.admins.push(a); saveDb();
    return sendJson(res, 201, { ...pub(a), key });
  }
  if (parts[3] && parts[4] === "rekey" && m === "POST") {
    const a = db.admins.find((x) => x.id === parts[3]); if (!a) return sendJson(res, 404, { error: "Personne introuvable." });
    const key = newTeamKey(); a.keyHash = keyHash(key); saveDb(); return sendJson(res, 200, { ...pub(a), key });
  }
  if (parts[3] && parts[4] === "role" && m === "POST") {
    const a = db.admins.find((x) => x.id === parts[3]); if (!a) return sendJson(res, 404, { error: "Personne introuvable." });
    const b = await readBody(req); a.role = b.role === "manager" ? "manager" : "full"; saveDb(); return sendJson(res, 200, pub(a));
  }
  if (parts[3] && parts[4] === "delete" && m === "POST") {
    const n = db.admins.length; db.admins = db.admins.filter((x) => x.id !== parts[3]); saveDb();
    return sendJson(res, n === db.admins.length ? 404 : 200, { ok: n !== db.admins.length });
  }
  return null;
}
async function adminRoute(req, res, p, parts, m, who) {
  if (p === "/api/admin/me" || TEAM_ONLY(p, parts)) { await teamRoutes(req, res, p, parts, m, who); return; }
  if (who.role === "manager" && MANAGER_DENIED(p, parts, m)) return sendJson(res, 403, { error: "Réservé au propriétaire ou aux administrateurs complets." });
  if (p === "/api/admin/rides/delete" && m === "POST") return await adminDeleteRides(req, res);
  if (p === "/api/admin/stats" && m === "GET") return adminStats(req, res);
  if (p === "/api/admin/rides" && m === "GET") return adminRides(req, res);
  if (p === "/api/admin/rides" && m === "POST") return await adminCreateRide(req, res);
  if (p === "/api/admin/drivers" && m === "GET") return adminDrivers(req, res);
  if (p === "/api/admin/events" && m === "GET") return adminEvents(req, res);
  if (p === "/api/admin/events/clear" && m === "POST") { db.events = []; saveDb(); return sendJson(res, 200, { ok: true }); }
  if (p === "/api/admin/reset-rides" && m === "POST") { const n = Object.keys(db.rides).length; db.rides = {}; db.events = []; db.counter = 0; saveDb(); return sendJson(res, 200, { ok: true, deleted: n }); }
  if (p === "/api/admin/sms" && m === "GET") return smsInfo(req, res);
  if (parts[2] === "rides" && parts[4] === "confirm" && m === "POST") return await confirmRide(req, res, parts[3]);
  if (parts[2] === "drivers" && parts[4] === "gps-link" && m === "GET") return adminGpsLink(req, res, parts[3]);
  if (p === "/api/admin/logos" && m === "GET") return logosList(req, res);
  if (p === "/api/admin/logo" && m === "POST") return await logoSave(req, res);
  if (p === "/api/admin/logo/delete" && m === "POST") return await logoDelete(req, res);
  if (p === "/api/admin/owner" && m === "GET") return ownerGet(req, res);
  if (p === "/api/admin/owner" && m === "POST") return await ownerSet(req, res);
  if (parts[2] === "rides" && parts[4] === "takeover" && m === "POST") return await takeoverRide(req, res, parts[3]);
  if (p === "/api/admin/sites" && m === "GET") return sitesList(req, res);
  if (p === "/api/admin/sites" && m === "POST") return await siteSave(req, res);
  if (parts[2] === "sites" && parts[4] === "delete" && m === "POST") return siteDelete(req, res, parts[3]);
  if (p === "/api/admin/externals" && m === "GET") return externalsList(req, res);
  if (p === "/api/admin/externals" && m === "POST") return await externalAdd(req, res);
  if (parts[2] === "externals" && parts[4] === "commission" && m === "POST") return await externalCommission(req, res, parts[3]);
  if (parts[2] === "rides" && parts[4] === "commission" && m === "POST") return await adminRideCommission(req, res, parts[3]);
  if (parts[2] === "rides" && parts[4] === "edit" && m === "POST") return await adminEditRide(req, res, parts[3]);
  if (parts[2] === "rides" && parts[4] === "final-fare" && m === "POST") return await adminFinalFare(req, res, parts[3]);
  if (parts[2] === "externals" && parts[4] === "delete" && m === "POST") return externalDelete(req, res, parts[3]);
  if (parts[2] === "drivers" && parts[4] === "delete" && m === "POST") return adminDriverDelete(req, res, parts[3]);
  if (parts[2] === "drivers" && parts[4] === "partner" && m === "POST") return await adminPartner(req, res, parts[3]);
  if (parts[2] === "rides" && parts[4] === "release" && m === "POST") return await adminRelease(req, res, parts[3]);
  if (parts[2] === "rides" && parts[4] === "assign-external" && m === "POST") return await assignExternal(req, res, parts[3]);
  if (parts[2] === "rides" && parts[4] === "action" && m === "POST") return await externalAction(req, res, parts[3]);
  if (p === "/api/admin/push/test" && m === "POST") return await adminPushTest(req, res);
  if (p === "/api/admin/messages" && m === "GET") return adminMessages(req, res);
  if (p === "/api/admin/messages" && m === "POST") return await adminMessageSend(req, res);
  if (parts[2] === "messages" && parts[4] === "delete" && m === "POST") return adminMessageDelete(req, res, parts[3]);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://" + (req.headers.host || "localhost"));
    const p = url.pathname.replace(/\/+$/, "") || "/";
    const parts = p.split("/").filter(Boolean);
    // Formulaire d'un site externe autorisé : seule la création de commande est ouverte (CORS)
    if (p === "/api/rides") {
      const origin = req.headers.origin;
      if (origin && BOOKING_ORIGINS.includes(origin)) {
        res.setHeader("Access-Control-Allow-Origin", origin); res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS"); res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      }
      if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
    }

    if ((p === "/api/gps" || (p === "/" && url.searchParams.has("id") && url.searchParams.has("lat"))) && (req.method === "GET" || req.method === "POST")) return await gpsReceive(req, res, url);
    if (req.method === "GET" || req.method === "HEAD") {
      if (ROLES[p]) return servePage(res, ROLES[p], p === "/" ? siteByHost(req.headers.host) : null);
      if (parts[0] === "gps" && parts.length === 2) return gpsSetupPage(req, res, parts[1]);
      if (parts[0] === "brand" && parts.length === 3) return serveLogo(res, parts[1], parts[2]);
      if (parts[0] === "suivi" && parts.length === 2) return trackPage(req, res, parts[1]);
      if (parts[0] === "course" && parts.length === 2) return extPage(req, res, parts[1]);
      if (parts[0] === "s" && parts.length === 2) {
        const st = siteBySlug(parts[1]);
        if (!st) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Site introuvable"); }
        return servePage(res, "client", st);
      }
      // application Android (Play Store) : fichier qui prouve que l'appli appartient bien à ce site (sans lui, la barre d'adresse reste visible)
      if (p === "/.well-known/assetlinks.json") {
        const pk = String(process.env.ANDROID_PACKAGE || "").trim(), fp = String(process.env.ANDROID_SHA256 || "").split(",").map((x) => x.trim()).filter(Boolean);
        const body = pk && fp.length ? [{ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: pk, sha256_cert_fingerprints: fp } }] : [];
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" }); return res.end(JSON.stringify(body));
      }
      // politique de confidentialité (exigée par Google Play)
      if (p === "/confidentialite") {
        const tel = esc(process.env.COMPANY_PHONE || "");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
        return res.end('<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Confidentialité — ' + esc(APP_NAME) + '</title><style>body{font:16px/1.55 system-ui,sans-serif;max-width:680px;margin:0 auto;padding:20px;color:#1E2B4A}h1{font-size:22px}h2{font-size:17px;margin-top:22px}</style></head><body><h1>Politique de confidentialité — ' + esc(APP_NAME) + '</h1>'
          + '<p>Cette application permet de réserver et d\'effectuer des courses de transport avec chauffeur.</p>'
          + '<h2>Données collectées</h2><p>Nom, numéro de téléphone, adresses de départ et d\'arrivée, détails de la course, et — pour les chauffeurs, avec leur accord — la position GPS pendant une course.</p>'
          + '<h2>Utilisation</h2><p>Ces données servent uniquement à organiser et suivre la course, à prévenir le client et le chauffeur, et à établir les justificatifs de transport. Elles ne sont ni vendues ni utilisées pour de la publicité.</p>'
          + '<h2>Partage</h2><p>Le chauffeur assigné voit les informations nécessaires à la course. Le client reçoit un lien de suivi limité dans le temps. Les données sont hébergées en sécurité chez notre prestataire d\'hébergement.</p>'
          + '<h2>Conservation et vos droits</h2><p>Les données sont conservées le temps nécessaire à l\'activité et aux obligations légales. Vous pouvez demander l\'accès, la correction ou la suppression de vos données en nous contactant' + (tel ? ' au ' + tel : '') + '.</p>'
          + '<h2>Notifications</h2><p>Les notifications ne sont envoyées qu\'avec votre accord et peuvent être désactivées à tout moment dans les réglages de votre téléphone.</p></body></html>');
      }
      if (p === "/manifest.json") { const rl = ["client", "driver", "admin"].includes(url.searchParams.get("role")) ? url.searchParams.get("role") : "client"; return serveManifest(res, rl, rl === "client" ? siteBySlug(url.searchParams.get("site")) || siteByHost(req.headers.host) : null); }
      if (p === "/icon-192.png") { res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" }); return res.end(ICON_192); }
      if (p === "/icon-512.png") { res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" }); return res.end(ICON_512); }
      if (p === "/sw.js") { res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-cache", "Service-Worker-Allowed": "/" }); return res.end(swJs()); }
      if (parts[0] === "bon" && parts.length === 2) return serveBon(res, parts[1], url.searchParams.get("t"));
      if (parts[0] === "facture" && parts.length === 2) return serveFacture(res, parts[1], url.searchParams.get("t"));
      if (p === "/healthz") { res.writeHead(200, { "Content-Type": "text/plain" }); return res.end("ok"); }
    }

    if (parts[0] !== "api") { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Page introuvable"); }
    const m = req.method;

    // --- public
    if (p === "/api/config" && m === "GET") return sendJson(res, 200, { baseFare: BASE_FARE, perKm: PRICE_PER_KM, minFare: MIN_FARE, bookingFee: BOOKING_FEE, nightStart: NIGHT_START, nightEnd: NIGHT_END, nightPricePerKm: NIGHT_PRICE_PER_KM, bookingLeadMinutes: LEAD_MS / 60000, estimatePercent: ESTIMATE_PERCENT, companyPhone: (siteBySlug(url.searchParams.get("site")) || {}).phone || COMPANY.phone, siteName: (siteBySlug(url.searchParams.get("site")) || {}).name || null, vehicleClasses: CLASSES.map((c) => ({ key: c.key, label: c.label, percent: c.percent })) });
    if (p === "/api/quote" && m === "GET") {
      const km = Number(url.searchParams.get("km")), at = url.searchParams.get("at") ? Number(url.searchParams.get("at")) : null;
      if (!Number.isFinite(km) || km <= 0 || km > 500 || (at !== null && !Number.isFinite(at))) return sendJson(res, 400, { error: "Paramètres invalides" });
      const byClass = {};
      const ex = { cityKm: url.searchParams.get("ck") !== null && Number.isFinite(Number(url.searchParams.get("ck"))) ? Number(url.searchParams.get("ck")) : null, durationMin: Number(url.searchParams.get("min")) || 0, pickup: url.searchParams.get("plat") && url.searchParams.get("plng") ? { lat: Number(url.searchParams.get("plat")), lng: Number(url.searchParams.get("plng")) } : null };
      const pm = promoFind(url.searchParams.get("promo")), pd = (x) => (pm ? applyPromo(x, PROMO_PCT) : x);
      for (const c of CLASSES) byClass[c.key] = pd(priceFor(km, at, c.key, undefined, ex));
      return sendJson(res, 200, { ...pd(priceFor(km, at, url.searchParams.get("class"), undefined, ex)), byClass });
    }
    if (p === "/api/nearby" && m === "GET") return nearbyDrivers(req, res, url);
    if (parts[0] === "api" && parts[1] === "gps-setup" && parts.length === 3 && m === "GET") return gpsSetupInfo(req, res, parts[2]);
    if (p === "/api/geocode" && m === "GET") return await geocodeApi(req, res, url);
    if (parts[0] === "api" && parts[1] === "ext" && parts.length === 3 && m === "GET") return extApi(req, res, parts[2]);
    if (parts[0] === "api" && parts[1] === "ext" && parts.length === 4 && parts[3] === "position" && m === "POST") return await extPosition(req, res, parts[2]);
    if (parts[0] === "api" && parts[1] === "ext" && parts.length === 4 && parts[3] === "vehicle" && m === "POST") return await extVehicle(req, res, parts[2]);
    if (parts[0] === "api" && parts[1] === "ext" && parts.length === 4 && parts[3] === "return" && m === "POST") return await extReturnRide(req, res, parts[2]);
    if (parts[0] === "api" && parts[1] === "ext" && parts.length === 4 && parts[3] === "edit" && m === "POST") return await extEditRide(req, res, parts[2]);
    if (parts[0] === "api" && parts[1] === "ext" && parts.length === 4 && parts[3] === "do" && m === "POST") return await extDo(req, res, parts[2]);
    if (parts[0] === "api" && parts[1] === "track" && parts.length === 3 && m === "GET") return trackApi(req, res, parts[2]);
    if (parts[0] === "api" && parts[1] === "track" && parts.length === 4 && parts[3] === "rate" && m === "POST") return await rateByTrack(req, res, parts[2]);
    if (p === "/api/push/key" && m === "GET") return sendJson(res, 200, { publicKey: b64u(VAPID.pub) });
    if (p === "/api/push/subscribe" && m === "POST") return await pushSubscribe(req, res);
    if (p === "/api/push/unsubscribe" && m === "POST") return await pushUnsubscribe(req, res);
    if (parts[1] === "rides" && parts[3] === "note" && m === "POST") return await noteRide(req, res, parts[2]);
    if (p === "/api/rides" && m === "POST") return await createRide(req, res);
    if (parts[1] === "rides" && parts.length === 3 && parts[2] !== "pending" && m === "GET") return getRide(req, res, parts[2], url);
    if (parts[1] === "rides" && parts[3] === "cancel" && m === "POST") return cancelRide(req, res, parts[2]);
    if (parts[1] === "rides" && parts[3] === "rate" && m === "POST") return await rateRide(req, res, parts[2]);

    // --- chauffeurs
    const isDriverRoute = (parts[1] === "rides" && (parts[2] === "pending" || ["accept", "decline", "enroute", "arrived", "start", "complete", "release", "withdraw", "client-cancelled", "edit"].includes(parts[3]))) || parts[1] === "driver" || p === "/api/bourse";
    if (isDriverRoute && denyIfBad(req, res, driverAuthOk(req), "Code chauffeur incorrect.")) return;
    if (p === "/api/rides/pending" && m === "GET") return listPending(req, res, url);
    if (p === "/api/bourse" && m === "GET") return bourse(req, res, url);
    if (parts[1] === "rides" && parts[3] === "edit" && m === "POST") return await driverEditRide(req, res, parts[2]);
    if (parts[1] === "rides" && parts[3] === "withdraw" && m === "POST") return await withdrawRide(req, res, parts[2]);
    if (parts[1] === "rides" && parts[3] === "client-cancelled" && m === "POST") return await driverCancelRide(req, res, parts[2]);
    if (p === "/api/driver/ping" && m === "GET") { touchDriver(clean(url.searchParams.get("driverId"), 60), url.searchParams.get("name"), false); return sendJson(res, 200, { ok: true }); }
    if (p === "/api/driver/status" && m === "POST") return await driverStatus(req, res);
    if (p === "/api/driver/me" && m === "GET") return driverMe(req, res, url);
    if (p === "/api/driver/messages" && m === "GET") return driverMessages(req, res, url);
    if (p === "/api/driver/messages" && m === "POST") return await driverMessageSend(req, res);
    if (p === "/api/driver/messages/delete" && m === "POST") return await driverMessageDelete(req, res);
    if (p === "/api/driver/people" && m === "GET") return driverPeople(req, res, url);
    if (p === "/api/driver/location" && m === "POST") return await driverLocation(req, res);
    if (p === "/api/driver/company" && m === "POST") return await driverCompany(req, res);
    if (parts[0] === "api" && parts[1] === "facture" && parts.length === 4 && parts[3] === "company" && m === "POST") return await factureCompany(req, res, parts[2], url.searchParams.get("t"));
    if (parts[0] === "api" && parts[1] === "facture" && parts.length === 4 && parts[3] === "payment" && m === "POST") return await facturePayment(req, res, parts[2], url.searchParams.get("t"));
    if (p === "/api/driver/gps" && m === "GET") return driverGpsInfo(req, res, url);
    if (p === "/api/driver/gps/reset" && m === "POST") return await driverGpsReset(req, res);
    if (p === "/api/driver/ext-action" && m === "POST") return await partnerExtAction(req, res);
    if (p === "/api/driver/rides" && m === "GET") return driverRides(req, res, url);
    if (p === "/api/driver/rides" && m === "POST") return await driverCreateRide(req, res);
    if (parts[1] === "rides" && parts[3] === "accept" && m === "POST") return await acceptRide(req, res, parts[2]);
    if (parts[1] === "rides" && parts[3] === "decline" && m === "POST") return await declineRide(req, res, parts[2]);
    if (parts[1] === "rides" && parts[3] === "price" && m === "POST") return await driverPrice(req, res, parts[2]);
    if (parts[1] === "rides" && ["enroute", "arrived", "start", "complete", "release"].includes(parts[3]) && m === "POST") return await driverAction(req, res, parts[2], parts[3]);

    // --- admin
    if (parts[1] === "admin") {
      if (denyIfBad(req, res, adminAuthOk(req), "Clé administrateur incorrecte.")) return;
      const who = adminWho(req);
      await actorStore.run({ who }, () => adminRoute(req, res, p, parts, m, who));
      if (res.headersSent) return;
    }
    sendJson(res, 404, { error: "Route inconnue" });
  } catch (err) {
    console.error(err);
    sendJson(res, err.message === "JSON invalide" || err.message === "Requête trop volumineuse" ? 400 : 500, { error: err.message === "JSON invalide" ? "JSON invalide" : "Erreur serveur" });
  }
});

server.listen(PORT, () => {
  setInterval(() => { try { remindRides(); } catch (e) { console.error(e); } }, Number(process.env.REMIND_TICK_MS) || 30 * 1000);
  console.log("Route démarré sur le port " + PORT);
  if (!ADMIN_KEY) console.log("⚠️  ADMIN_KEY non défini : /admin est ouvert à tous.");
  if (!DRIVER_CODE) console.log("⚠️  DRIVER_CODE non défini : /driver est ouvert à tous.");
});
