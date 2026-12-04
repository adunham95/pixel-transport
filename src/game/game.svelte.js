import { SCALE, CITIES, RAILS, ROADS, ROAD_OFF, LANE, roadSide, ENGINES, CARS, PLANES, BOATS, BARGES, TRUCKS, TRAILERS, LEVELS, RATES, SPEED, CITY_PRICE, START_CITIES, JOB_TYPES, MAGLEV_LINES, HQ, WEAR, MAIL, WIDE, CONTAINER, SECURE, GROWTH, SIZE_NAME, DEPOT, TYPE_LABEL, CONTRACTS, SUPERLOAD, ESCORT_LABEL, BREAKDOWN, PROTOTYPE, CELEB, TOURISTS, PROJECTS, CONTINENTS, LUCKY, CARGO_NAMES, WEATHER, USED, RESCUE, LINES, LINE_COLORS, ENERGY } from './data.js';
import { seaLane } from '../map/sea.js';

const KEY = 'pixel-transport-save-v1';
// a repeating vehicle with nothing to carry anywhere on its loop checks again this often (game time)
const LOOP_WAIT = 30 * 1000;
// a self-driving vehicle leaves a job for a repeating route as long as the route gets it there no
// more than this many times as long as driving it there itself would, since that frees it up
const LOOP_SLACK = 1.25;
const JOB_CAP = 6;
// a job left waiting at its town this long (game time) goes elsewhere, so towns can't clog up
export const JOB_TTL = 15 * 60 * 1000;
// mail never goes stale (see MAIL)
export const jobTtl = (j) => (j.celeb ? CELEB.ttl : j.type === 'mail' ? Infinity : j.type === 'secure' ? SECURE.ttl : j.type === 'tour' ? TOURISTS.ttl : JOB_TTL);

export const cityById = Object.fromEntries(CITIES.map((c) => [c.id, c]));

export function dist(a, b) {
  const A = cityById[a], B = cityById[b];
  return Math.hypot(A.x - B.x, A.y - B.y);
}

const adj = Object.fromEntries(CITIES.map((c) => [c.id, []]));
for (const [a, b] of RAILS) {
  const d = dist(a, b);
  adj[a].push([b, d]);
  adj[b].push([a, d]);
}

// maglev guideways are their own network, separate from the rails
const magAdj = Object.fromEntries(CITIES.map((c) => [c.id, []]));
for (const line of MAGLEV_LINES) for (let i = 1; i < line.length; i++) {
  const [a, b] = [line[i - 1], line[i]], d = dist(a, b);
  magAdj[a].push([b, d]);
  magAdj[b].push([a, d]);
}
export const onMaglev = (id) => magAdj[id].length > 0;

const roadAdj = Object.fromEntries(CITIES.map((c) => [c.id, []]));
for (const [a, b] of ROADS) {
  const d = dist(a, b);
  roadAdj[a].push([b, d]);
  roadAdj[b].push([a, d]);
}

// built bridges (PROJECTS with a link) join their two towns by rail and by road. Their edges are
// marked so they can all be taken out again and put back for what's built now.
function relink() {
  for (const a of [adj, roadAdj]) for (const id in a) a[id] = a[id].filter((e) => !e[2]);
  for (const p of PROJECTS) if (p.link && game.projects?.[p.id]?.built) {
    const [x, y] = p.link, d = dist(x, y);
    for (const a of [adj, roadAdj]) { a[x].push([y, d, true]); a[y].push([x, d, true]); }
  }
  railCache.clear();
  reachCache.clear();
  lands = null;
}
// which landmass each continent is part of, with bridges joining some of them up
let lands = null;
export function sameLand(A, B) {
  if (A.cont < 0 || B.cont < 0) return false;
  if (!lands) {
    lands = CONTINENTS.map((_, i) => i);
    for (const p of PROJECTS) if (p.link && game.projects?.[p.id]?.built) {
      const [from, to] = p.link.map((id) => lands[cityById[id].cont]);
      lands = lands.map((l) => (l === from ? to : l));
    }
  }
  return lands[A.cont] === lands[B.cont];
}

const railCache = new Map();
// shortest rail route; with maglev set, over the maglev guideways instead
export function railPath(from, to, maglev = false) {
  if (maglev ? !onMaglev(from) || !onMaglev(to) : !cityById[from]?.rail || !cityById[to]?.rail) return null;
  const key = `${from}>${to}${maglev ? '~' : ''}`;
  if (!railCache.has(key)) railCache.set(key, findPath(maglev ? magAdj : adj, from, to));
  return railCache.get(key);
}

// shortest road route between two mainland towns
export function roadPath(from, to) {
  if (!cityById[from]?.road || !cityById[to]?.road) return null;
  const key = `${from}>${to}#`;
  if (!railCache.has(key)) railCache.set(key, findPath(roadAdj, from, to));
  return railCache.get(key);
}

// where a truck drives along a road route: each stretch shifted over to the road beside
// the rails and into the right hand lane, joining up again in each town
function roadPts(ids) {
  const pts = [];
  for (let i = 1; i < ids.length; i++) {
    const A = cityById[ids[i - 1]], B = cityById[ids[i]];
    const [sx, sy] = roadSide(A.x, A.y, B.x, B.y), L = Math.hypot(B.x - A.x, B.y - A.y);
    const rx = -(B.y - A.y) / L, ry = (B.x - A.x) / L;
    const ox = sx * ROAD_OFF + rx * LANE, oy = sy * ROAD_OFF + ry * LANE;
    pts.push([A.x + ox, A.y + oy], [B.x + ox, B.y + oy]);
  }
  return pts;
}

function findPath(adjs, from, to) {
  const D = {}, prev = {}, seen = new Set();
  for (const c of CITIES) D[c.id] = Infinity;
  D[from] = 0;
  for (;;) {
    let u = null;
    for (const id in D) if (!seen.has(id) && D[id] < Infinity && (u === null || D[id] < D[u])) u = id;
    if (u === null) return null;
    if (u === to) break;
    seen.add(u);
    for (const [v, w] of adjs[u]) if (D[u] + w < D[v]) { D[v] = D[u] + w; prev[v] = u; }
  }
  const ids = [to];
  while (ids[0] !== from) ids.unshift(prev[ids[0]]);
  return { ids, len: D[to] };
}

export function posAt(pts, d) {
  const ang = (i) => Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]);
  if (d <= 0) return { x: pts[0][0], y: pts[0][1], ang: ang(1) };
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const L = Math.hypot(bx - ax, by - ay);
    if (d <= L) { const f = L ? d / L : 0; return { x: ax + (bx - ax) * f, y: ay + (by - ay) * f, ang: ang(i) }; }
    d -= L;
  }
  const l = pts[pts.length - 1];
  return { x: l[0], y: l[1], ang: ang(pts.length - 1) };
}

export function tripProgress(trip, now) {
  return Math.min(1, Math.max(0, (now - trip.startAt) / trip.dur));
}

const SPECS = { train: ENGINES, plane: PLANES, boat: BOATS, truck: TRUCKS };
export function spec(v) { return SPECS[v.kind][v.model]; }
// what a train, truck or tug hooks up behind it: cars, trailers or barges
const TAILS = { train: CARS, truck: TRAILERS, boat: BARGES };
const TAIL_NAME = { train: 'car', truck: 'trailer', boat: 'barge' };
export function tailSpecs(v) { return TAILS[v.kind]; }
export function tailName(v) { return TAIL_NAME[v.kind]; }

const none = () => Object.fromEntries(JOB_TYPES.map((t) => [t, 0]));

export function capacity(v) {
  const cap = none();
  if (v.kind === 'plane') { const p = PLANES[v.model]; cap.pax = p.pax; cap.cargo = p.cargo; Object.assign(cap, p.hold); }
  else {
    Object.assign(cap, spec(v).cap);
    const tails = tailSpecs(v);
    for (const c of v.cars ?? []) cap[tails[c].holds] += tails[c].cap;
  }
  return cap;
}

export function used(v) {
  const u = none();
  for (const j of v.cargo) u[j.type]++;
  return u;
}

export function canLoad(v, job) {
  // a superload carrier carries one superload of its own kind (road, rail or sea) and nothing else
  if (job.escort) return v.kind === SUPER_KIND[job.by ?? 'road'] && !!spec(v).superload && !v.cargo.some((j) => j.escort);
  // celebrities only ride in style
  if (job.celeb && !spec(v).celebrity) return false;
  return used(v)[job.type] < capacity(v)[job.type];
}

// how much extra fuel a vehicle burns from the miles on it, from 0 up to WEAR.max
export function wear(v) {
  return Math.min(WEAR.max, Math.floor((v.miles ?? 0) / WEAR.per) * WEAR.step);
}
// what a model's power costs: electric models run far cheaper than fuel burners
export const energy = (s) => (s.electric ? ENERGY.electric : ENERGY.fuel);
const fuel = (v, base) => Math.max(1, Math.ceil(base * energy(spec(v)) * (1 + wear(v))));

// one hop between two cities for this vehicle, or null if it can't make it. Weather it passes
// through slows it down or speeds it up, and changes the fuel it burns (wx is which kind).
export function leg(v, from, to) {
  const l = baseLeg(v, from, to), w = l && weatherOn(v.kind, l.pts);
  if (!w) return l;
  const k = WEATHER.kinds[w.kind];
  return { ...l, time: l.time * k.time, cost: Math.max(1, Math.ceil(l.cost * k.fuel)), wx: w.kind };
}
function baseLeg(v, from, to) {
  // vehicles can't stop at locked towns (trains may still roll through them on the way)
  if (!from || from === to || !isOpen(to)) return null;
  if (v.kind === 'train') {
    const e = ENGINES[v.model];
    const p = railPath(from, to, !!e.maglev);
    if (!p) return null;
    return {
      from, to, len: p.len,
      pts: p.ids.map((id) => [cityById[id].x, cityById[id].y]),
      cost: fuel(v, p.len * (e.run + 0.04 * v.cars.length)),
      time: p.len / (e.speed * SPEED),
    };
  }
  if (v.kind === 'truck') {
    const t = TRUCKS[v.model], p = roadPath(from, to);
    if (p) return {
      from, to, len: p.len, pts: roadPts(p.ids),
      cost: fuel(v, p.len * (t.run + 0.03 * v.cars.length)),
      time: p.len / (t.speed * SPEED),
    };
    // an amphibious truck with no road there swims, port to port
    const lane = t.amphibious && cityById[from].port && cityById[to].port && seaLane(from, to);
    if (!lane) return null;
    return { from, to, len: lane.len, pts: lane.pts, sea: true, cost: fuel(v, lane.len * t.run), time: lane.len / (t.swim * SPEED) };
  }
  if (v.kind === 'boat') {
    const b = BOATS[v.model];
    if (!canBase('boat', v.model, cityById[from]) || !canBase('boat', v.model, cityById[to])) return null;
    const lane = seaLane(from, to);
    if (!lane) return null;
    return { from, to, len: lane.len, pts: lane.pts, cost: fuel(v, lane.len * (b.run + 0.02 * (v.cars?.length ?? 0))), time: lane.len / (b.speed * SPEED) };
  }
  const A = cityById[from], B = cityById[to], p = PLANES[v.model];
  if (!canBase('plane', v.model, A) || !canBase('plane', v.model, B)) return null;
  const d = Math.hypot(A.x - B.x, A.y - B.y);
  if (d > p.range) return null;
  return { from, to, len: d, pts: [[A.x, A.y], [B.x, B.y]], cost: fuel(v, d * p.fuel), time: d / (p.speed * SPEED) };
}

export function route(v, to) {
  return leg(v, v.city, to);
}

export function destinations(v, from = v.city) {
  return CITIES.map((c) => leg(v, from, c.id)).filter(Boolean);
}

// legs for a list of stops starting where the vehicle is parked; a null leg means that hop is out of reach
export function planLegs(v, stops) {
  let from = v.city;
  return stops.map((to) => { const l = leg(v, from, to); from = to; return l; });
}

// fewest-miles chain of hops from one city to another (planes may need fuel stops on the way)
function hops(v, from) {
  const D = { [from]: 0 }, prev = {}, seen = new Set();
  for (;;) {
    let u = null;
    for (const id in D) if (!seen.has(id) && (u === null || D[id] < D[u])) u = id;
    if (u === null) break;
    seen.add(u);
    for (const l of destinations(v, u)) if (D[u] + l.len < (D[l.to] ?? Infinity)) { D[l.to] = D[u] + l.len; prev[l.to] = u; }
  }
  return { D, path: (to) => { const ids = []; for (let c = to; c !== from; c = prev[c]) ids.unshift(c); return ids; } };
}

const reachCache = new Map();
// can this vehicle get there from where it's parked, stopping along the way if needed?
export function canReach(v, to) {
  if (!v.city || v.city === to || !isOpen(to)) return false;
  // every port is on the same ocean, so boats never need a stop on the way
  if (v.kind === 'train') return !!railPath(v.city, to, !!ENGINES[v.model].maglev);
  if (v.kind === 'truck' && !TRUCKS[v.model].amphibious) return !!roadPath(v.city, to);
  if (v.kind === 'boat') return !!leg(v, v.city, to);
  const key = `${v.model}@${v.city}`;
  if (!reachCache.has(key)) reachCache.set(key, new Set(Object.keys(hops(v, v.city).D)));
  return reachCache.get(key).has(to);
}

// visit every on-board destination (or the town a job is being taken to for a transfer), nearest
// first, adding fuel stops where needed
export function autoPlan(v) {
  const left = new Set(v.cargo.map((j) => j.hop ?? j.to).filter((to) => canReach(v, to)));
  const stops = [];
  let at = v.city;
  while (left.size) {
    const h = hops(v, at);
    let best = null;
    for (const id of left) if (h.D[id] != null && (best === null || h.D[id] < h.D[best])) best = id;
    if (best === null) break;
    for (const id of h.path(best)) { stops.push(id); left.delete(id); }
    at = best;
  }
  return stops;
}

function pickWeighted(items) {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [k, w] of items) { r -= w; if (r <= 0) return k; }
  return items[items.length - 1][0];
}

// the level each job type starts turning up at, and how often it does after that
export const TYPE_LEVEL = { pax: 1, cargo: 1, container: CONTAINER.level, bulk: 4, fuel: 6, mail: MAIL.level, wide: WIDE.level, secure: SECURE.level, tour: TOURISTS.level };
const TYPE_WEIGHT = { pax: 5, cargo: 4, container: 2, fuel: 2, bulk: 2, mail: 3, wide: 1, secure: 2, tour: 2 };

// the job types town A turns up, as [type, weight] pairs, leaning the way the town's mix does
function jobTypes(g, A) {
  const types = ['pax', 'cargo'];
  // fuel and bulk only move by rail car or ship, so they start and end at stations and ports
  if ((A.rail || A.port) && g.level >= TYPE_LEVEL.fuel) types.push('fuel');
  if ((A.rail || A.port) && g.level >= TYPE_LEVEL.bulk) types.push('bulk');
  // containers are swapped between trucks, trains and ships at stations and ports, so start and end there too
  if ((A.rail || A.port) && g.level >= CONTAINER.level) types.push('container');
  if (g.level >= MAIL.level) types.push('mail');
  if (g.level >= SECURE.level) types.push('secure');
  if (A.road && g.level >= WIDE.level && jobDests(g, A, 'wide').length) types.push('wide');
  // only show-off vehicles carry tourists, so none turn up until there's one in the fleet
  if (g.level >= TOURISTS.level && g.vehicles.some((v) => capacity(v).tour)) types.push('tour');
  const mix = mixOf(A.id, g);
  return types.map((t) => [t, TYPE_WEIGHT[t] * (mix[t] ?? 1)]).filter(([, w]) => w > 0);
}

// where a job of this type leaving town A could be headed, as [id, weight] pairs. lean is a
// town to count as wanted by a contract, on top of the ones that are.
function jobDests(g, A, type, lean = null) {
  const heavy = type === 'fuel' || type === 'bulk', yard = heavy || type === 'container';
  // wide loads only go overland (by road or rail), so they stay on their own landmass
  const cands = CITIES.filter((c) => c.id !== A.id && g.unlocked[c.id] && (!yard || c.rail || c.port) && (type !== 'wide' || (c.road && sameLand(c, A))));
  // heavy loads leaving a port lean toward other ports, so ships have work too, jobs lean toward
  // towns a contract or a megaproject wants them in, tourists toward the sights, and containers go
  // twice as far as most, so they often need more than one ride
  const wanted = (c) => c.id === lean || (g.contracts?.active ?? []).some((k) => k.type === type && k.to === c.id) || projectWants(type, c.id, g);
  const reach = (type === 'container' ? 140 : 70) * SCALE;
  const weight = (c) => (1 / (1 + (dist(A.id, c.id) / reach) ** 2)) * (heavy && A.port && c.port ? 3 : 1) * (wanted(c) ? 3 : 1) * (type === 'tour' ? 1 + 2 * sightOf(c.id, g) : 1);
  return cands.map((c) => [c.id, weight(c)]);
}

// a new job at an unlocked town, headed to another unlocked town (null if there's nowhere to go)
function makeJob(g, from, forceTo, forceType) {
  const A = cityById[from];
  // bulk comes three at a time, so it's held to half the town's room, leaving space for everything else
  const bulkFull = g.jobs[from].filter((j) => j.from === from && j.type === 'bulk').length + 3 > jobCap(from, g) / 2;
  // mail never goes stale, so it's held to its share of the room too, or it'd crowd out everything else
  const mailFull = g.jobs[from].filter((j) => j.from === from && j.type === 'mail').length + 1 > jobCap(from, g) * MAIL.share;
  const types = forceType ? null : jobTypes(g, A).filter(([t]) => (t !== 'bulk' || !bulkFull) && (t !== 'mail' || !mailFull));
  if (types && !types.length) return null;
  const type = forceType ?? pickWeighted(types);
  const dests = jobDests(g, A, type);
  if (!forceTo && !dests.length) return null;
  const to = forceTo ?? pickWeighted(dests);
  // bigger towns and some landmarks pay more for what leaves them, and tourists pay more to see the sights
  const pay = Math.round((10 + dist(from, to) * RATES[type]) * (1 + 0.1 * (townSize(from, g) - 1) + boostAt(from, 'pay', g)) * (type === 'tour' ? 1 + sightOf(to, g) : 1));
  const j = { id: g.nextId++, type, from, to, pay };
  if (LUCKY.types.includes(type) && Math.random() < LUCKY.chance) j.lucky = true;
  else j.what = pick(CARGO_NAMES[type]);
  return j;
}

function pick(list) { return list[Math.floor(Math.random() * list.length)]; }

// what a job is ("iron ore", "honeymooners"), or null for lucky cargo, superloads and celebrities.
// Jobs from saves before names had none, so they get one that stays put, from their id.
export function jobWhat(j) {
  if (j.lucky || j.escort || j.celeb) return null;
  const list = CARGO_NAMES[j.type];
  return j.what ?? (list ? list[(j.id * 2654435761 >>> 0) % list.length] : null);
}

function newVehicle(g, kind, model, city, cars) {
  const s = SPECS[kind][model];
  const n = g.vehicles.filter((v) => v.model === model).length + 1;
  const v = { id: g.nextId++, kind, model, name: `${s.name} ${n}`, city, cargo: [], trip: null };
  if (s.maxCars != null) v.cars = cars ?? [];
  return v;
}

function fresh() {
  const now = Date.now();
  const g = { v: 1, coins: 600, xp: 0, level: 1, nextId: 1, selected: 'frost', vehicles: [], jobs: {}, spawnAt: {}, growth: {}, depots: {}, buildings: { bus: {}, post: {} }, hqContracts: 0, hqSuperloads: 0, contracts: { offers: [], active: [], nextAt: 0 }, projects: {}, routes: [], rescues: [], scale: SCALE, saved: now };
  g.unlocked = Object.fromEntries(START_CITIES.map((id) => [id, true]));
  g.vehicles.push(newVehicle(g, 'train', 'puffer', 'frost', ['pax', 'box']));
  g.vehicles.push(newVehicle(g, 'plane', 'sparrow', 'frost'));
  g.vehicles.push(newVehicle(g, 'boat', 'coaster', 'frost'));
  g.vehicles.push(newVehicle(g, 'truck', 'pickup', 'iron'));
  g.vehicles.push(newVehicle(g, 'truck', 'tow', 'frost'));
  for (const c of CITIES) {
    g.jobs[c.id] = [];
    g.spawnAt[c.id] = now + 4000 + Math.random() * 8000;
  }
  // a friendly start at Frostholm: Ironvale for the train, Puffin Rock for the plane and boat, and
  // cargo waiting at Ironvale for the pickup, so it isn't fighting the train over the same loads
  g.jobs.frost.push(makeJob(g, 'frost', 'iron', 'pax'), makeJob(g, 'frost', 'iron', 'cargo'), makeJob(g, 'frost', 'iron', 'pax'));
  g.jobs.frost.push(makeJob(g, 'frost', 'puffin', 'pax'), makeJob(g, 'frost', 'puffin', 'pax'), makeJob(g, 'frost', 'puffin', 'cargo'));
  g.jobs.frost.push(makeJob(g, 'frost', 'puffin', 'cargo'), makeJob(g, 'frost', 'puffin', 'pax'), makeJob(g, 'frost', 'puffin', 'cargo'));
  g.jobs.iron.push(makeJob(g, 'iron', 'frost', 'cargo'), makeJob(g, 'iron', 'frost', 'cargo'));
  for (let i = 0; i < 4; i++) g.jobs.iron.push(makeJob(g, 'iron')), g.jobs.puffin.push(makeJob(g, 'puffin'));
  return g;
}

function load() {
  try {
    const s = localStorage.getItem(KEY);
    if (!s) return null;
    const g = JSON.parse(s);
    if (!g || g.v !== 1) return null;
    // older saves predate the bigger world: give new towns a job board
    for (const c of CITIES) { g.jobs[c.id] ??= []; g.spawnAt[c.id] ??= Date.now() + (g.skew ?? 0) + Math.random() * 8000; }
    g.growth ??= {};
    g.depots ??= {};
    // saves from before the steeper level curve keep their level, with XP lifted to where it now starts
    g.xp = Math.max(g.xp ?? 0, LEVELS[Math.min(g.level, LEVELS.length) - 1] ?? 0);
    // bus stops and post offices built, by kind and town (saves from the first take on lines kept them in lines)
    g.buildings ??= g.lines ?? {};
    for (const k in LINES) g.buildings[k] ??= {};
    delete g.lines;
    delete g.lineRoutes;
    for (const v of g.vehicles) {
      if (v.loop?.line) delete v.loop;
      if (typeof v.lapRoute === 'string') { delete v.lapRoute; delete v.lapAt; }
    }
    g.hqContracts ??= 0;
    g.hqSuperloads ??= 0;
    g.contracts ??= { offers: [], active: [], nextAt: 0 };
    g.projects ??= {};
    g.routes ??= [];
    g.rescues ??= [];
    // saves from before the map was spread out: stretch anything on the move, and the weather, to match
    const k = SCALE / (g.scale ?? 1);
    if (k !== 1) {
      const fit = (l) => { if (l?.pts) { l.pts = l.pts.map(([x, y]) => [x * k, y * k]); l.len *= k; } };
      for (const v of g.vehicles) { fit(v.trip); (v.next ?? []).forEach(fit); }
      for (const w of g.weather ?? []) { w.x *= k; w.y *= k; w.r *= k; }
    }
    g.scale = SCALE;
    if (!g.unlocked) {
      // older saves predate unlocking: keep the starting towns plus anywhere the fleet is, is headed or has cargo for
      const keep = new Set(['bay', 'mill', 'gull']); // the starting towns back then
      for (const v of g.vehicles) {
        if (v.city) keep.add(v.city);
        if (v.trip) keep.add(v.trip.to);
        for (const l of v.next ?? []) keep.add(l.to);
        for (const j of v.cargo) keep.add(j.to);
      }
      g.unlocked = Object.fromEntries([...keep].map((id) => [id, true]));
      for (const id in g.jobs) g.jobs[id] = keep.has(id) ? g.jobs[id].filter((j) => keep.has(j.to)) : [];
    }
    return g;
  } catch { return null; }
}

const loaded = load();
export const game = $state(loaded ?? fresh());
relink();
export const ui = $state({
  tab: 'city', sheetOpen: true, activeVehicle: null, picking: false, plan: [], repeat: false, relay: false, escort: false, sendJob: null,
  focusVehicle: null, routeEdit: null, toasts: [], focus: null, follow: null, track: null, shopTab: 'plane', shopType: null, shopMore: false, shopModel: null, hqPage: false, queue: null, fleetFind: '', fleetKind: null, fleetStatus: null,
});
// Game time runs ahead of the wall clock when dev mode speeds it up. The extra is kept
// in skew, which is saved so trips stay in place across reloads.
let skew = game.skew ?? 0, lastReal = Date.now();
export const dev = $state({ on: (() => { try { return localStorage.getItem(KEY + '-dev') === '1'; } catch { return false; } })(), speed: 1 });
export function gameNow() {
  const r = Date.now();
  skew += (r - lastReal) * (dev.speed - 1);
  lastReal = r;
  return r + skew;
}
export const clock = $state({ now: gameNow() });

// one whole day and night, in game time
export const DAY_LEN = 8 * 60 * 1000;
// how dark it is, from 0 through the day to 1 in the dead of night, easing in at dusk and out at dawn
export function darkness(now) {
  const t = (((now + (game.dayShift ?? 0)) % DAY_LEN) + DAY_LEN) % DAY_LEN / DAY_LEN;
  const d = 0.5 - 0.5 * Math.cos(2 * Math.PI * t); // 0 at noon, 1 at midnight
  const k = Math.min(1, Math.max(0, (d - 0.45) / 0.35));
  return k * k * (3 - 2 * k);
}

export function save() {
  try { game.saved = Date.now(); game.skew = skew; localStorage.setItem(KEY, JSON.stringify($state.snapshot(game))); } catch {}
}

let tid = 0;
let quiet = false;
export function toast(text, kind = 'info') {
  if (quiet) return;
  // the simulator (sim/engine.mjs) listens in here to log what the player would have seen
  globalThis.__simToast?.(text, kind);
  const id = ++tid;
  ui.toasts.push({ id, text, kind });
  if (ui.toasts.length > 3) ui.toasts.shift();
  setTimeout(() => {
    const i = ui.toasts.findIndex((t) => t.id === id);
    if (i >= 0) ui.toasts.splice(i, 1);
  }, 3400);
}

export const fmt = (n) => Math.round(n).toLocaleString('en-US');
// money shortened for tight spots: 950, 3.1K, 31K, 1.2M, 4.5B
export function fmtShort(n) {
  const a = Math.abs(n);
  // from just under a million it's 1M, not 1000K
  for (const [d, u] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) if (a >= d * (u === 'K' ? 1 : 0.9995)) {
    const x = a / d;
    return `${n < 0 ? '-' : ''}${x < 10 ? +x.toFixed(1) : Math.round(x)}${u}`;
  }
  return fmt(n);
}
export function fmtTime(s) {
  s = Math.max(0, Math.ceil(s));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}
export function etaText(v) {
  if (!v.trip) return '';
  return fmtTime((v.trip.startAt + v.trip.dur - clock.now) / 1000);
}

// the whole route a moving vehicle is on, from where it set out to its last stop
export function tripInfo(v, now = clock.now) {
  const t = v.trip, rest = v.next ?? [];
  const left = (1 - tripProgress(t, now)) * t.len + rest.reduce((s, l) => s + l.len, 0);
  // saves from before routes were tracked only know about the current leg
  const d = v.depart ?? { from: t.from, at: t.startAt, len: t.len + rest.reduce((s, l) => s + l.len, 0) };
  const endAt = tripEnd(v) + rest.reduce((s, l) => s + l.dur, 0);
  return {
    from: d.from, to: rest.length ? rest[rest.length - 1].to : t.to, next: t.to, stops: rest.length,
    departAt: d.at, nextAt: tripEnd(v), endAt, len: d.len, left,
    progress: Math.min(1, Math.max(0, (now - d.at) / (endAt - d.at))),
  };
}

function unlocksAt(level) {
  const out = level === HQ.level ? ['Headquarters'] : [];
  if (level === CONTRACTS.level) out.push('Contracts');
  for (const p of PROJECTS) if (p.level === level) out.push(p.name);
  for (const s of [...Object.values(PLANES), ...Object.values(ENGINES), ...Object.values(CARS), ...Object.values(BOATS), ...Object.values(BARGES), ...Object.values(TRUCKS), ...Object.values(TRAILERS)]) if (s.level === level) out.push(s.short ?? s.name);
  return out;
}

// while the fleet runs on without you (catching up after time away, or with the tab hidden) it
// earns XP at a cut rate and can go up at most one level
const AWAY_XP = 0.5;
let away = null;
function goAway() {
  if (away) return;
  away = { cap: game.level + 1 < LEVELS.length ? Math.max(game.xp, LEVELS[game.level + 1] - 1) : Infinity, coins: game.coins, xp: game.xp, at: Date.now() };
}
// say what the fleet made while you were gone, if you were gone a while
function comeBack(minAway = 60000) {
  if (!away) return;
  const { coins, xp, at } = away;
  away = null;
  if (game.coins > coins && Date.now() - at >= minAway) toast(`Welcome back. Your fleet earned $${fmt(game.coins - coins)} and ${fmt(game.xp - xp)} XP while you were away.`, 'good');
}

function earn(amount) {
  game.coins += amount;
  const xp = Math.max(4, Math.round(amount / 8));
  if (away) game.xp = Math.min(away.cap, game.xp + Math.round(xp * AWAY_XP));
  else game.xp += xp;
  while (game.level < LEVELS.length && game.xp >= LEVELS[game.level]) {
    game.level++;
    const n = unlocksAt(game.level);
    const was = quiet; quiet = false;
    toast(`Level ${game.level}! ${n.length ? `New in the shop: ${n.join(', ')}` : ''}`, 'level');
    quiet = was;
  }
}

const tripEnd = (v) => v.trip.startAt + v.trip.dur;

// what a vehicle has earned and spent on fuel since it joined the fleet (game time)
function books(v) { return (v.books ??= { earned: 0, fuel: 0, since: gameNow() }); }

// hand over everything on board that's for this town, and get paid for it; at is when (game time).
// by is the kind of vehicle that brought it here (a truck's ferry or cargo plane, if it rode one).
function dropOff(v, to, at = gameNow(), by = v.kind) {
  let total = 0, n = 0;
  for (const j of v.cargo) if (j.type === 'container') ridden(j, by);
  // lucky cargo pays whatever turns out to be inside
  const finds = [];
  const pay = (j) => {
    const f = j.lucky ? pickWeighted(LUCKY.finds.map((x) => [x, x.weight])) : null;
    if (f) finds.push(f);
    return Math.round(j.pay * payBoost(v, j) * viaBoost(j) * (f?.mult ?? 1));
  };
  v.cargo = v.cargo.filter((j) => {
    if (j.to === to) { total += pay(j); n++; grow(j.to); grow(j.from); countToward(j, at); countProject(j); return false; }
    // carried part of the way on a loop: left here for something else to take on, paid when it gets there
    if (j.hop === to) { delete j.hop; if (j.from === to) j.at = at; game.jobs[to].push(j); return false; }
    return true;
  });
  if (n) { earn(total); books(v).earned += total; const st = lapStats(v); if (st) st.earned += total; }
  finishContracts();
  finishProjects();
  if (n && !quiet) fx.push({ x: cityById[to].x, y: cityById[to].y, text: `+$${fmt(total)}`, t: Date.now() });
  for (const f of finds) {
    toast(`Lucky cargo at ${cityById[to].name}: ${f.what}! It paid ${f.mult}×`, f.mult > 1 ? 'good' : 'info');
    if (f.mult >= 3 && !quiet) fx.push({ x: cityById[to].x, y: cityById[to].y - 8, text: `Lucky ${f.mult}×!`, t: Date.now() + 300 });
  }
  return { n, total };
}

// short lived effects for the map to draw, like money floating up from a drop off
export const fx = [];

// at is when the leg finished, so chained legs line up even when catching up after time away
function arrive(v, at) {
  const to = v.trip.to, pick = v.trip.pick;
  const { n, total } = dropOff(v, to, at);
  const name = cityById[to].name;
  const next = v.next?.shift();
  if (!next) releaseEscorts(v, to);
  if (pick != null) collect(v, to, pick, next);
  if (next) {
    if (v.loop) pickUp(v, to);
    v.trip = { ...next, startAt: at };
    noteFill(v);
    rollBreakdown(v);
    if (n) toast(`${v.name} dropped off ${n} at ${name}. +$${fmt(total)}`, 'good');
    return;
  }
  v.city = to;
  v.trip = null;
  delete v.depart;
  // planes can now land wherever this carrier has parked
  if (v.kind === 'boat' && isCarrier(v.model)) reachCache.clear();
  if (v.loop) {
    // back home: load up and go round again, without a toast every lap
    if (n) toast(`${v.name} delivered ${n} at ${name}. +$${fmt(total)}`, 'good');
    runLoop(v, at);
    return;
  }
  closeLap(v, at);
  if (ui.track === v.id) ui.track = null;
  // partway along a route that stops at each town: wait here to be sent on (any service waits till the end)
  if (v.held) {
    toast(`${v.name} stopped at ${name}${n ? `, delivered ${n} +$${fmt(total)}` : ''}. Continue to ${cityById[v.held.stops[0]].name} or abandon the route.`, n ? 'good' : 'info');
    return;
  }
  if (n) toast(`${v.name} delivered ${n} at ${name}. +$${fmt(total)}`, 'good');
  else if (!v.serviceDue) toast(`${v.name} arrived at ${name}`);
  if (v.serviceDue) serviceOffRoute(v, at);
}

// ---------- breakdowns and rescues ----------

// what a vehicle needs sent out if it breaks down, by escort kind, or null if it can't break down:
// planes, escorts, superload convoys, and anything whose rescuers aren't in the shop yet
function rescueNeeds(v) {
  const s = spec(v), open = (kind, specs) => Object.values(specs).some((x) => (x.escort ?? x.helps) === kind && game.level >= x.level);
  if (v.kind === 'plane' || s.escort || s.superload || v.escorting != null || escortsOf(v).length) return null;
  const fuel = v.cargo.some((j) => j.type === 'fuel');
  if (v.kind === 'truck') {
    const need = { tow: 1 };
    if (fuel && open('fire', TRUCKS)) need.fire = 1;
    else if (open('police', TRUCKS) && Math.random() < BREAKDOWN.crash) need.police = 1;
    return need;
  }
  if (v.kind === 'boat') return open('tug', BOATS) ? { tug: 1, ...(fuel && open('fireboat', BOATS) ? { fireboat: 1 } : {}) } : null;
  return open('helper', ENGINES) ? { helper: 1 } : null;
}

// as a leg starts, decide whether it breaks down on the way, and how far along
function rollBreakdown(v) {
  if (v.trip.rescue != null || Math.random() >= (wear(v) + (spec(v).prototype ? PROTOTYPE.glitch : 0)) * BREAKDOWN.chance) return;
  const need = rescueNeeds(v);
  if (need) v.trip.breakAt = { at: 0.25 + Math.random() * 0.5, need };
}

// a broken down vehicle stays put: its trip is held at the point it stopped
function tickBreakdowns(now) {
  for (const v of game.vehicles) {
    const t = v.trip;
    if (!t || t.rescue != null) continue;
    if (!v.broken && t.breakAt && now >= t.startAt + t.breakAt.at * t.dur) {
      v.broken = { at: t.breakAt.at, need: { ...t.breakAt.need }, since: now };
      delete t.breakAt;
      toast(`${v.name} broke down on the way to ${cityById[t.to].name}. It needs ${escortText(v.broken.need)}.`, 'bad');
    }
    if (!v.broken) continue;
    t.startAt = now - v.broken.at * t.dur;
    if (v.broken.fixAt && now >= v.broken.fixAt) fixed(v, 'The roadside service');
    else if (game.hqAuto && !v.broken.fixAt && now >= (v.broken.autoAt ?? 0)) { v.broken.autoAt = now + 5000; sendHelp(v, true); }
  }
}

// where a broken down vehicle is, as a point on the map
export function breakdownAt(v) {
  const t = v.trip;
  return posAt(t.pts, v.broken.at * t.len);
}
// the points of a route from the start of these points to d along them
function ptsTo(pts, d) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const L = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (d <= L) { const f = L ? d / L : 0; out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f]); return out; }
    out.push(pts[i]);
    d -= L;
  }
  return out;
}
// how a parked rescuer would get to a breakdown: to the town the broken vehicle set off from, then
// along its route to where it stopped. Null if it can't.
function rescueRoute(x, v) {
  const t = v.trip, part = ptsTo(t.pts, v.broken.at * t.len), partLen = v.broken.at * t.len;
  if (x.kind !== v.kind) return null;
  const l = x.city === t.from ? { pts: [], len: 0, cost: 0, time: 0 } : leg(x, x.city, t.from);
  if (!l) return null;
  const rate = l.len ? l.cost / l.len : (spec(x).run ?? 0.05) * energy(spec(x)), speed = l.len ? l.len / l.time : spec(x).speed * SPEED;
  return { pts: [...l.pts, ...part], len: l.len + partLen, cost: Math.max(1, Math.round(l.cost + partLen * rate)), time: l.time + partLen / speed };
}
// the rescuers still needed, by kind, after counting the ones on their way and the ones already there
export function stillNeeded(v) {
  const need = { ...v.broken.need };
  for (const x of game.vehicles) if (x.trip?.rescue === v.id || x.escorting === v.id) need[escortAs(x)]--;
  return Object.fromEntries(Object.entries(need).filter(([, n]) => n > 0));
}
// send the nearest free rescuer of each kind still needed. Returns how many set off.
export function sendHelp(v, auto = false) {
  if (!v.broken || v.broken.fixAt) return 0;
  const need = stillNeeded(v);
  let sent = 0, missing = [];
  for (const [kind, n] of Object.entries(need)) for (let i = 0; i < n; i++) {
    const free = game.vehicles.filter((x) => x.city && !x.trip && !x.loop && escortAs(x) === kind).map((x) => ({ x, r: rescueRoute(x, v) })).filter((o) => o.r).sort((a, b) => a.r.len - b.r.len);
    const o = free[0];
    if (!o || game.coins < o.r.cost) { missing.push(kind); continue; }
    const { x, r } = o;
    game.coins -= r.cost;
    books(x).fuel += r.cost;
    x.miles = (x.miles ?? 0) + r.len;
    x.trip = { from: x.city, to: v.trip.from, pts: r.pts, len: r.len, dur: Math.max(1000, r.time * 1000), cost: r.cost, startAt: gameNow(), rescue: v.id };
    x.next = [];
    x.city = null;
    sent++;
  }
  if (!auto) toast(sent ? `Sent ${sent} to help ${v.name}${missing.length ? `. No free ${missing.map((k) => ESCORT_LABEL[k]).join(' or ')} can get there` : ''}` : `No free ${missing.map((k) => ESCORT_LABEL[k]).join(' or ')} can get to ${v.name}`, sent ? 'good' : 'bad');
  else if (sent) toast(`Auto dispatch sent help to ${v.name}`);
  return sent;
}
// a rescuer reaches the breakdown: it joins the broken vehicle and goes the rest of the way with it
function reachBreakdown(x, at) {
  const v = game.vehicles.find((y) => y.id === x.trip.rescue), town = x.trip.to;
  x.trip = null;
  delete x.next;
  // fixed already (by the roadside service, say): it parks at the town it went out by
  if (!v?.broken) { x.city = town; return; }
  x.escorting = v.id;
  // fixed once every rescuer it needs is there
  if (Object.entries(v.broken.need).every(([k, n]) => escortsOf(v).filter((y) => escortAs(y) === k).length >= n)) fixed(v);
}
function fixed(v, who = null) {
  delete v.broken;
  v.miles = Math.max(0, (v.miles ?? 0) - WEAR.per);
  toast(`${who ? `${who} fixed ${v.name}` : `Help reached ${v.name}`}. It’s on its way again.`, 'good');
}
// the roadside service: no rescuer needed, just money and a wait
export const calloutCost = (v) => Math.round(BREAKDOWN.calloutBase + spec(v).price * BREAKDOWN.callout);
export function callRoadside(v) {
  if (!v.broken || v.broken.fixAt) return;
  const cost = calloutCost(v);
  if (game.coins < cost) { toast(`The roadside service costs $${fmt(cost)}`, 'bad'); return; }
  game.coins -= cost;
  books(v).fuel += cost;
  v.broken.fixAt = gameNow() + BREAKDOWN.calloutTime;
  toast(`The roadside service is on its way to ${v.name}`, 'good');
}
export const brokenVehicles = () => game.vehicles.filter((v) => v.broken);

// ---------- rescues ----------
// see RESCUE in data.js. Each one is { id, kind, city, until (game time), boosted (Thunderbird 1
// has been) }; a vehicle sent to one by sendRescue carries its id in v.respond until it gets there.

// which vehicles can do each job at a rescue: escorts by their kind (a tugboat only when it's
// empty), an aircraft that lands anywhere (not a balloon or a drone), and Thunderbird 4 for a sub
const RESCUE_ROLE = {
  tow: (v) => escortAs(v) === 'tow',
  police: (v) => escortAs(v) === 'police',
  fire: (v) => escortAs(v) === 'fire',
  tug: (v) => escortAs(v) === 'tug',
  fireboat: (v) => escortAs(v) === 'fireboat',
  air: (v) => v.kind === 'plane' && !!PLANES[v.model].vtol && !PLANES[v.model].balloon && !PLANES[v.model].auto,
  sub: (v) => v.model === 'thunderbird4',
};
// Thunderbird 2 brings gear in its pod for anything but a sub
const standsIn = (v) => v.model === 'thunderbird2';
const fills = (v, role) => RESCUE_ROLE[role](v) || (role !== 'sub' && standsIn(v));
// match responders to the roles needed, each vehicle once: the ones built for a role first, so a
// Thunderbird 2 is kept for whatever's left. Returns the vehicles used and the roles still missing.
function matchRoles(needs, pool) {
  const left = [...pool], got = [], missing = [];
  for (const r of needs) {
    const i = left.findIndex((v) => RESCUE_ROLE[r](v) && !standsIn(v));
    if (i >= 0) got.push(left.splice(i, 1)[0]); else missing.push(r);
  }
  for (const r of [...missing]) {
    const i = left.findIndex((v) => fills(v, r));
    if (i >= 0) { got.push(left.splice(i, 1)[0]); missing.splice(missing.indexOf(r), 1); }
  }
  return { got, missing };
}
// "a tow truck and 2 rescue aircraft"
export function rolesText(roles) {
  const n = {};
  for (const r of roles) n[r] = (n[r] ?? 0) + 1;
  const parts = Object.entries(n).map(([r, k]) => (k > 1 ? `${k} ${RESCUE.roles[r][1]}` : `a ${RESCUE.roles[r][0]}`));
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? '';
}
// parked at a town and free to help: not running a route, broken down or riding aboard something
const onScene = (id) => game.vehicles.filter((v) => v.city === id && !v.trip && !v.loop && v.aboard == null && !v.broken);
// could this vehicle ever go out on a rescue: not a superload or an aircraft carrier, nothing aboard
// that needs a convoy, and not riding aboard another vehicle
const canRespond = (v) => !spec(v).superload && !isCarrier(v.model) && v.aboard == null && !v.cargo.some((j) => j.escort) && Object.keys(RESCUE_ROLE).some((r) => fills(v, r));
// where a vehicle is, or will be once this leg is done
const whereAt = (v) => v.city ?? v.trip?.to ?? null;

export const rescueAt = (id) => (game.rescues ?? []).find((r) => r.city === id) ?? null;
// what a rescue still needs: who's there already, who's on the way, and the roles nobody covers yet
export function rescueStatus(inc) {
  const k = RESCUE.kinds[inc.kind], here = onScene(inc.city);
  const coming = game.vehicles.filter((v) => v.respond === inc.id && v.trip);
  const now = matchRoles(k.needs, here), all = matchRoles(k.needs, [...here, ...coming]);
  return { here: now.got, coming: all.got.filter((v) => !now.got.includes(v)), missing: all.missing };
}

// parked and free to go out on a rescue now: not on a route, stopped partway along one, broken
// down, or already answering a rescue
const freeToRespond = (v) => !!v.city && !v.trip && !v.loop && !v.held && !v.broken && v.respond == null && canRespond(v);
// the role a vehicle would cover at a rescue, of the ones still missing: one it's built for first
const roleFor = (v, missing) => missing.find((r) => RESCUE_ROLE[r](v)) ?? missing.find((r) => fills(v, r)) ?? null;

// every vehicle that could set off for a rescue now to cover a role nobody's covering yet, with
// that role and its leg there: ones built for the job before a Thunderbird 2, empty ones first,
// then the nearest
export function rescueCandidates(inc) {
  const { missing } = rescueStatus(inc);
  if (!missing.length) return [];
  return game.vehicles
    .filter((v) => freeToRespond(v) && v.city !== inc.city)
    .map((v) => ({ v, role: roleFor(v, missing), l: leg(v, v.city, inc.city) }))
    .filter((o) => o.role && o.l)
    .sort((a, b) => standsIn(a.v) - standsIn(b.v) || (a.v.cargo.length > 0) - (b.v.cargo.length > 0) || a.l.len - b.l.len);
}

// the rescues a vehicle could go to now, for its own page
export function rescuesFor(v) {
  if (!freeToRespond(v)) return [];
  return (game.rescues ?? []).filter((inc) => inc.city !== v.city && roleFor(v, rescueStatus(inc).missing) && leg(v, v.city, inc.city));
}

// send this vehicle to a rescue. False if it can't go.
export function sendToRescue(v, inc, { silent = false } = {}) {
  const k = RESCUE.kinds[inc.kind], town = cityById[inc.city].name;
  if (!freeToRespond(v) || !roleFor(v, rescueStatus(inc).missing)) { if (!silent) toast(`${v.name} can’t help with the ${k.name.toLowerCase()} at ${town}`, 'bad'); return false; }
  const l = leg(v, v.city, inc.city);
  if (!l) { if (!silent) toast(`${v.name} can’t get to ${town}`, 'bad'); return false; }
  if (game.coins < l.cost) { if (!silent) toast(`You need $${fmt(l.cost)} for ${v.name}’s fuel to ${town}`, 'bad'); return false; }
  const was = quiet;
  quiet = true;
  let ok = false;
  try { ok = dispatch(v, [inc.city]); } finally { quiet = was; }
  if (!ok) return false;
  v.respond = inc.id;
  if (!silent) toast(`${v.name} is on its way to the ${k.name.toLowerCase()} at ${town}, ${fmtTime(l.time)}`, 'good');
  return true;
}

// send the best free vehicle for each role nobody's covering yet. Returns how many set off.
export function sendRescue(inc) {
  let sent = 0;
  for (let n = rescueStatus(inc).missing.length; n > 0; n--) {
    const o = rescueCandidates(inc).find((o) => game.coins >= o.l.cost);
    if (!o || !sendToRescue(o.v, inc, { silent: true })) break;
    sent++;
  }
  const town = cityById[inc.city].name, left = rescueStatus(inc).missing;
  if (sent) toast(`Sent ${sent} to the ${RESCUE.kinds[inc.kind].name.toLowerCase()} at ${town}${left.length ? `. Nothing free can bring ${rolesText(left)}` : ''}`, 'good');
  else if (left.length) toast(`Nothing free can bring ${rolesText(left)} to ${town}`, 'bad');
  return sent;
}

// can the fleet cover a rescue of this kind at this town: every role by a vehicle there already
// or able to get there
function coverable(k, c) {
  const pool = game.vehicles.filter((v) => canRespond(v) && whereAt(v) && (whereAt(v) === c.id || !!baseLeg(v, whereAt(v), c.id)));
  return !matchRoles(k.needs, pool).missing.length;
}
// how long a rescue of this kind at this town gets: RESCUE.ttl, or longer when the fleet is far
// away, so the nearest vehicle for each role it needs can make it with time to spare (rescueSlack)
function rescueTime(k, c) {
  let slowest = 0;
  for (const r of new Set(k.needs)) {
    // timed by the vehicles built for the role; a Thunderbird 2 only when nothing else can do it,
    // since it can't be in two places at once
    const own = game.vehicles.some((v) => whereAt(v) && canRespond(v) && RESCUE_ROLE[r](v) && !standsIn(v));
    let best = Infinity;
    for (const v of game.vehicles) {
      const at = whereAt(v);
      if (!at || !canRespond(v) || !(own ? RESCUE_ROLE[r](v) && !standsIn(v) : fills(v, r))) continue;
      const l = at === c.id ? { time: 0 } : baseLeg(v, at, c.id);
      // still on a leg: count what's left of it too
      if (l) best = Math.min(best, l.time + (v.trip ? Math.max(0, tripEnd(v) - gameNow()) / 1000 : 0));
    }
    if (best < Infinity) slowest = Math.max(slowest, best);
  }
  return Math.max(RESCUE.ttl, Math.ceil((slowest * RESCUE.slack * 1000 + 60000) / 30000) * 30000);
}
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const rescueGap = () => RESCUE.every[0] + Math.random() * (RESCUE.every[1] - RESCUE.every[0]);

// dev: start a rescue (that kind, or any that fits) at the selected town, in place of any there,
// whatever the level and whether the fleet could cover it
export function devRescue(kind = null) {
  const c = cityById[game.selected], now = gameNow();
  if (!isOpen(c.id) || c.anchor) { toast(`${c.name} needs to be an open town`, 'bad'); return; }
  const fits = ([, k]) => k.where === 'any' || (k.where === 'road' ? c.road : c.port);
  const ok = Object.entries(RESCUE.kinds).filter(fits).filter(([id]) => !kind || id === kind);
  if (!ok.length) { toast(`No ${kind ? RESCUE.kinds[kind].name.toLowerCase() : 'rescue'} at ${c.name}: it has no ${RESCUE.kinds[kind]?.where === 'port' ? 'port' : 'roads'}`, 'bad'); return; }
  const [id, k] = ok[Math.floor(Math.random() * ok.length)];
  const ttl = rescueTime(k, c);
  game.rescues = [...(game.rescues ?? []).filter((r) => r.city !== c.id), { id: game.nextId++, kind: id, city: c.id, until: now + ttl }];
  toast(`${k.name} at ${c.name}! It needs ${rolesText(k.needs)} there within ${fmtTime(ttl / 1000)}.`, 'bad');
}
export function devClearRescues() {
  for (const v of game.vehicles) delete v.respond;
  game.rescues = [];
}

export function setRescues(on) {
  game.rescuesOff = !on;
  if (!on) { for (const v of game.vehicles) delete v.respond; game.rescues = []; }
}

function tickRescues(now) {
  game.rescues ??= [];
  for (const v of game.vehicles) if (v.respond != null && !v.trip) delete v.respond;
  for (const inc of [...game.rescues]) {
    const k = RESCUE.kinds[inc.kind], town = cityById[inc.city].name, here = onScene(inc.city);
    const done = () => { game.rescues = game.rescues.filter((r) => r.id !== inc.id); for (const v of game.vehicles) if (v.respond === inc.id) delete v.respond; };
    if (!inc.boosted && here.some((v) => v.model === 'thunderbird1')) {
      inc.boosted = true;
      inc.until += RESCUE.tb1;
      toast(`Thunderbird 1 is on the scene at ${town}: +${fmtTime(RESCUE.tb1 / 1000)} for the rescue`, 'good');
    }
    const m = matchRoles(k.needs, here);
    if (!m.missing.length) {
      done();
      earn(k.pay);
      toast(`${m.got.map((v) => v.name).join(' and ')} handled the ${k.name.toLowerCase()} at ${town}. +$${fmt(k.pay)}`, 'good');
    } else if (now >= inc.until) {
      done();
      toast(`Too late for the ${k.name.toLowerCase()} at ${town}. Someone else dealt with it.`);
    }
  }
  if (game.rescuesOff || game.level < RESCUE.level) return;
  if (game.rescueAt == null || game.rescueAt - now > RESCUE.every[1]) { game.rescueAt = now + rescueGap(); return; }
  if (now < game.rescueAt) return;
  game.rescueAt = now + rescueGap();
  if (game.rescues.length >= RESCUE.max) return;
  const towns = CITIES.filter((c) => isOpen(c.id) && !c.anchor && !rescueAt(c.id));
  for (const [kind, k] of shuffle(Object.entries(RESCUE.kinds).filter(([, k]) => k.level <= game.level))) {
    // not where the responders are parked already, or there'd be nothing to do
    const c = shuffle(towns.filter((c) => k.where === 'any' || (k.where === 'road' ? c.road : c.port))).find((c) => matchRoles(k.needs, onScene(c.id)).missing.length && coverable(k, c));
    if (!c) continue;
    const ttl = rescueTime(k, c);
    game.rescues.push({ id: game.nextId++, kind, city: c.id, until: now + ttl });
    toast(`${k.name} at ${c.name}! It needs ${rolesText(k.needs)} there within ${fmtTime(ttl / 1000)}.`, 'bad');
    return;
  }
}

// ---------- self-driving vehicles ----------

// with auto dispatch, a parked self-driving vehicle loads any passengers it can take here and sets
// off; with none here, it drives empty to the nearest town with passengers waiting that no other
// self-driving vehicle is already headed to, going first to towns with passengers left there
// partway through their trip. Passengers it can't drive all the way it takes to where your
// repeating routes pick them up (see feedStop). It only drives out for jobs that will still be
// waiting when it gets there. With nowhere to go it checks again in a while.
// will a job waiting at a town still be there at a given time (game time)? Ones left there partway
// through their trip, or held for a contract or megaproject, never go stale (see step)
const outlasts = (j, at, when) => j.from !== at || j.contract != null || j.project != null || (j.at ?? when) + jobTtl(j) > when;
function tickAuto(now) {
  if (!game.hqAuto) return;
  for (const v of game.vehicles) {
    if (!spec(v).auto || !v.city || v.trip || v.loop || v.held || now < (v.autoWait ?? 0)) continue;
    const was = quiet;
    quiet = true;
    try {
      delete v.autoTo;
      if (!v.cargo.length) { autoLoad(v); feedLoad(v); }
      if (v.cargo.length) { const stops = autoPlan(v); if (stops.length && dispatch(v, stops)) continue; }
      // towns another self-driving vehicle is headed to for the same kinds of job
      const mine = capacity(v), headed = new Set(game.vehicles.filter((x) => x !== v && x.autoTo && JOB_TYPES.some((t) => mine[t] && capacity(x)[t])).map((x) => x.autoTo));
      const taken = fetching(), rides = routing();
      const wants = (c) => {
        const lead = leg(v, v.city, c.id)?.time ?? Infinity;
        return (j) => carries(v, j) && !taken.has(j.id) && outlasts(j, c.id, now + lead * 1000) && !loopTakes(j, c.id, rides(j), v, lead) && (canReach(v, j.to) || !!feedStop(v, j, rides(j), c.id));
      };
      const best = CITIES.filter((c) => c.id !== v.city && !headed.has(c.id) && isOpen(c.id) && game.jobs[c.id].some(wants(c)))
        .map((c) => ({ c, l: leg(v, v.city, c.id), relay: game.jobs[c.id].some((j) => j.from !== c.id && wants(c)(j)) })).filter((o) => o.l)
        .sort((a, b) => b.relay - a.relay || a.l.len - b.l.len)[0];
      if (best && dispatch(v, [best.c.id])) v.autoTo = best.c.id;
      else v.autoWait = now + 20000;
    } finally { quiet = was; }
  }
}

// ---------- town growth and depots ----------

// 1 (village) to GROWTH.length (metropolis), from how many jobs to and from it have been delivered
export function townSize(id, g = game) {
  const n = g.growth?.[id] ?? 0;
  let s = 1;
  while (s < GROWTH.length && n >= GROWTH[s]) s++;
  return s;
}
export const sizeName = (id) => SIZE_NAME[townSize(id) - 1];
// deliveries made, and needed for the next size (null once it's as big as it gets)
export function growthOf(id) {
  const n = game.growth[id] ?? 0, s = townSize(id);
  return { n, from: GROWTH[s - 1], next: GROWTH[s] ?? null };
}
function grow(id) {
  if (cityById[id].anchor) return;
  const before = townSize(id);
  game.growth[id] = (game.growth[id] ?? 0) + 1;
  if (townSize(id) > before && !quiet) toast(`${cityById[id].name} grew into a ${sizeName(id).toLowerCase()}. More jobs, better pay.`, 'level');
}
function jobCap(id, g = game) { return JOB_CAP + 2 * (townSize(id, g) - 1) + boostAt(id, 'cap', g); }
// game time until a town's next job; bigger towns and some landmarks turn them up faster. Without random, the average.
const spawnGap = (id, random = 0.5) => (7000 + random * 8000) / (1 + 0.25 * (townSize(id) - 1) + boostAt(id, 'spawn'));

// your HQ: built once, in any town. Older saves that bought repeating routes before the HQ
// came along build theirs for free.
export const hqPrice = () => (game.repeatRoutes ? 0 : HQ.price);
export function buildHQ(id) {
  if (game.hq || cityById[id].anchor) return;
  if (!spend(hqPrice(), HQ.level, 'Headquarters')) return;
  game.hq = id;
  game.repeatRoutes = true;
  toast(`HQ built at ${cityById[id].name}. Repeating routes and company colors are unlocked.`, 'good');
}
// the next contracts perk to buy at the HQ, or null once you have them all
export const nextContractsPerk = () => HQ.contracts[game.hqContracts] ?? null;
export function buyContractsPerk() {
  const p = nextContractsPerk();
  if (!game.hq || !p) return;
  if (!spend(p.price, p.level, 'Contracts office')) return;
  game.hqContracts++;
  toast(`You can work on ${contractSlots()} contracts at a time now`, 'good');
}
export const contractSlots = () => CONTRACTS.active + game.hqContracts;
// the next superloads perk, or null once you have them all
export const nextSuperloadsPerk = () => HQ.superloads[game.hqSuperloads] ?? null;
export function buySuperloadsPerk() {
  const p = nextSuperloadsPerk();
  if (!game.hq || !p) return;
  if (!spend(p.price, p.level, 'Heavy haul office')) return;
  game.hqSuperloads++;
  toast(`You can run ${superloadSlots()} superloads of each kind at a time now`, 'good');
}
// how many superloads of each kind (road, rail, sea) can be under way at once
export const superloadSlots = () => 1 + game.hqSuperloads;
export function buyAutoPerk() {
  if (!game.hq || game.hqAuto) return;
  if (!spend(HQ.auto.price, HQ.auto.level, 'Auto dispatch')) return;
  game.hqAuto = true;
  toast('Auto dispatch is on. Self-driving vehicles are in the Shop, and rescuers now set off on their own.', 'good');
}
const contractOffers = () => CONTRACTS.offers + game.hqContracts;

// company colors, { body, accent }, for a vehicle, or null for its factory paint. Only the lead
// unit is painted: cars, trailers and barges keep the colors that show what they carry.
export function paintFor(kind, model) {
  const s = SPECS[kind][model];
  return game.livery?.on && !s.escort && !s.factoryPaint ? game.livery : null;
}
export const paintOf = (v) => (v.factoryPaint ? null : paintFor(v.kind, v.model));
export function setLivery(changes) {
  if (!game.hq) return;
  game.livery = { body: '#2a6fd6', accent: '#f2c14e', on: false, ...game.livery, ...changes };
}

export function buyDepot(id) {
  if (game.depots[id] || cityById[id].anchor) return;
  if (!spend(DEPOT.price, DEPOT.level, 'Depots')) return;
  game.depots[id] = true;
  toast(`Depot built at ${cityById[id].name}`, 'good');
}

// ---------- bus stops and post offices ----------

// build a bus stop (kind 'bus') or post office ('post') in a town with roads
export function buyLine(kind, id) {
  const L = LINES[kind], c = cityById[id];
  if (game.buildings[kind][id] || c.anchor || !c.road) return;
  if (!spend(L.price, L.level, `${L.name}s`)) return;
  game.buildings[kind][id] = true;
  toast(`${L.name} built at ${c.name}. Add it to a ${L.line.toLowerCase()} to put ${L.type === 'pax' ? 'buses' : 'mail vans'} on it.`, 'good');
}
// the towns with a bus stop (or post office) built
export const lineTowns = (kind) => Object.keys(game.buildings?.[kind] ?? {}).filter((id) => game.buildings[kind][id] && isOpen(id));
// can this vehicle work a line of this kind: a road vehicle with room for its kind of job
export const lineFits = (v, kind) => v.kind === 'truck' && capacity(v)[LINES[kind].type] > 0 && !offRoutes(v);
// the bus (or mail) lines that stop at a town
export const linesAt = (kind, id) => game.routes.filter((r) => r.line === kind && r.stops.some((s) => s.city === id));

// a line's name: the region its first stop is in and a color no other line of its kind there has
// yet, like Westmark Blue. Mail lines add Mail, so they don't read like a bus line.
function lineName(kind, id) {
  const c = cityById[id], region = c.cont < 0 ? c.name : CONTINENTS[c.cont].name, tail = kind === 'post' ? ' Mail' : '';
  const taken = new Set(game.routes.filter((r) => r.line === kind && r.region === region).map((r) => r.color));
  const free = LINE_COLORS.find(([, hex]) => !taken.has(hex));
  if (free) return { name: `${region} ${free[0]}${tail}`, color: free[1], region };
  // every color's gone: go round again with a number
  const [label, hex] = LINE_COLORS[taken.size % LINE_COLORS.length];
  return { name: `${region} ${label} ${Math.floor(taken.size / LINE_COLORS.length) + 1}${tail}`, color: hex, region };
}

// a new bus or mail line, starting at a town if given. It's a saved route that only stops at towns
// with its kind of building, only takes road vehicles that carry its kind of job, and needs no HQ.
// Until its first stop is picked it goes by a stand in name, then takes its region and color.
export function createLine(kind, id = null) {
  const L = LINES[kind];
  if (game.level < L.level) { toast(`${L.line}s unlock at level ${L.level}`, 'bad'); return null; }
  const r = { id: game.nextId++, name: `New ${L.line.toLowerCase()}`, stops: [], line: kind, autoName: true, color: LINE_COLORS[0][1] };
  game.routes.push(r);
  const made = game.routes[game.routes.length - 1];
  if (id) addRouteStop(made, id);
  return made;
}

function ownJobs(id) { return game.jobs[id].filter((j) => j.from === id).length; }
function addJob(id) {
  const j = (game.level >= CELEB.level && Math.random() < CELEB.chance * (mixOf(id).celeb ?? 1) && makeCeleb(id)) || makeJob(game, id);
  if (!j) return;
  game.jobs[id].push(j);
  // bulk comes in batches of three loads headed the same way, and tourists in groups
  const more = j.type === 'bulk' ? 2 : j.type === 'tour' ? TOURISTS.group - 1 : 0;
  for (let i = 0; i < more; i++) game.jobs[id].push({ ...j, id: game.nextId++ });
}

// a celebrity wanting a ride to a town a limo can drive to or a gold jet can fly to, or null
function makeCeleb(id) {
  const A = cityById[id];
  const ok = (c) => (A.road && c.road && roadPath(A.id, c.id)) || (A.air && c.air);
  const dests = jobDests(game, A, 'pax').filter(([to]) => ok(cityById[to]));
  if (!dests.length) return null;
  const j = makeJob(game, id, pickWeighted(dests), 'pax');
  return { ...j, pay: j.pay * CELEB.mult, celeb: CELEB.who[Math.floor(Math.random() * CELEB.who.length)], lucky: undefined };
}

// ---------- contracts ----------

// is there somewhere open that would send jobs of this type to this town?
function canSend(type, to) {
  const T = cityById[to];
  if (T.anchor || !isOpen(to)) return false;
  const yard = type === 'fuel' || type === 'bulk' || type === 'container';
  if (yard && !T.rail && !T.port) return false;
  if (type === 'wide' && !T.road) return false;
  return CITIES.some((c) => c.id !== to && isOpen(c.id) && !c.anchor && (!yard || c.rail || c.port) && (type !== 'wide' || (c.road && sameLand(c, T))));
}

// how many jobs of this type would turn up a game minute headed for this town, with a contract
// leaning them its way, if every open town had room on its board; and on average how far they'd come
function supply(type, to) {
  let rate = 0, d = 0;
  if (!game.unlocked[to]) return { rate, d };
  for (const A of CITIES) {
    if (A.id === to || A.anchor || !isOpen(A.id)) continue;
    const types = jobTypes(game, A), w = types.find(([t]) => t === type)?.[1];
    if (!w) continue;
    const dests = jobDests(game, A, type, to), here = dests.find(([id]) => id === to)?.[1];
    if (!here) continue;
    const odds = (w / types.reduce((s, [, x]) => s + x, 0)) * (here / dests.reduce((s, [, x]) => s + x, 0));
    // bulk turns up in batches of three, and tourists in groups
    const r = (60000 / spawnGap(A.id)) * odds * (type === 'bulk' ? 3 : type === 'tour' ? TOURISTS.group : 1);
    rate += r;
    d += r * dist(A.id, to);
  }
  return { rate, d: rate ? d / rate : 0 };
}

function makeContract(now) {
  const { offers, active } = game.contracts;
  const taken = new Set([...offers, ...active].map((k) => `${k.type}>${k.to}`));
  const opts = [];
  for (const t of JOB_TYPES) if (game.level >= TYPE_LEVEL[t]) for (const c of CITIES) if (!taken.has(`${t}>${c.id}`) && canSend(t, c.id)) opts.push([[t, c.id], TYPE_WEIGHT[t]]);
  // only somewhere jobs of that type actually come from: tourists don't turn up at all until the
  // fleet has a show-off vehicle, and with nothing coming the wait (and the reward) is infinite
  let type, to, s;
  for (;;) {
    if (!opts.length) return null;
    const pick = pickWeighted(opts);
    s = supply(pick[0], pick[1]);
    if (s.rate > 0) { [type, to] = pick; break; }
    opts.splice(opts.findIndex(([o]) => o === pick), 1);
  }
  const [lo, hi] = CONTRACTS.size[type];
  let n = lo + Math.floor(Math.random() * (hi - lo + 1));
  // bulk turns up in batches of three
  if (type === 'bulk') n = Math.max(3, Math.round(n / 3) * 3);
  // time to wait for the jobs to turn up, plus a couple of trips' worth at an everyday speed for
  // this level. The bonus goes by the time it takes, so scarce jobs and far off towns pay more.
  const lv = game.level - 1, speed = CONTRACTS.speed + CONTRACTS.speedUp * lv;
  const wait = (n / s.rate) * 60000, trip = (s.d / (speed * SPEED)) * 1000;
  const time = Math.ceil((CONTRACTS.waitSlack * wait + CONTRACTS.trips * trip + CONTRACTS.extra) / 60000) * 60000;
  const reward = Math.round(((time / 60000) * CONTRACTS.perMin * (1 + CONTRACTS.payUp * lv)) / 10) * 10;
  return { id: game.nextId++, type, to, n, done: 0, reward, time, until: now + CONTRACTS.offerTtl };
}

// what carries each way a superload can go, and the towns and routes it can use
export const SUPER_KIND = { road: 'truck', rail: 'train', sea: 'boat' };
const SUPER_TOWN = { road: (c) => c.road, rail: (c) => c.rail, sea: (c) => c.port && !c.anchor };
const SUPER_ROUTE = { road: roadPath, rail: (a, b) => railPath(a, b), sea: seaLane };
// what a superload going this way needs to carry it: "superload tractor", "heavy haul engine"...
export function superloadCarrier(by = 'road') {
  return Object.values(SPECS[SUPER_KIND[by]]).find((s) => s.superload).name.toLowerCase();
}

// a superload offer: one named load between two towns it can go between (by road, rail or sea),
// or null if there's no such pair open yet. from fixes where it starts and to where it's headed
// (from somewhere far off if it can, or anywhere it can come from if not); any picks from every
// load, whatever the level; load picks that one; skip leaves out those ways (road, rail, sea).
function makeSuperload(now, { from = null, to = null, any = false, load: only = null, skip = [] } = {}) {
  const loads = only ? [only] : SUPERLOAD.loads.filter((l) => (any || game.level >= l.level) && !skip.includes(l.by ?? 'road'));
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  for (let tries = 0; loads.length && tries < 24; tries++) {
    const load = pick(loads), by = load.by ?? 'road';
    const towns = CITIES.filter((c) => SUPER_TOWN[by](c) && isOpen(c.id));
    let A, B;
    if (to) {
      B = cityById[to];
      if (!towns.includes(B)) continue;
      const can = towns.filter((c) => c !== B && SUPER_ROUTE[by](c.id, B.id)), far = can.filter((c) => dist(c.id, B.id) >= SUPERLOAD.minDist);
      A = pick(far.length ? far : can);
    } else {
      A = from ? cityById[from] : pick(towns);
      if (!A || !towns.includes(A)) continue;
      B = pick(towns.filter((c) => c !== A && dist(A.id, c.id) >= SUPERLOAD.minDist && SUPER_ROUTE[by](A.id, c.id)));
    }
    if (!A || !B) continue;
    const reward = Math.round(((SUPERLOAD.base + SUPERLOAD.perUnit * dist(A.id, B.id)) * load.mult) / 10) * 10;
    return { id: game.nextId++, super: true, by, name: load.name, trailer: load.trailer, needs: { ...load.needs }, type: 'wide', from: A.id, to: B.id, n: 1, done: 0, reward, until: now + CONTRACTS.offerTtl };
  }
  return null;
}

const isSuper = (c) => !!c.super;
const byOf = (c) => c.by ?? 'road';
// what a contract asks for, for toasts
export function contractText(c) {
  return c.super ? `${c.name} from ${cityById[c.from].name} to ${cityById[c.to].name}` : `${c.n} ${TYPE_LABEL[c.type].toLowerCase()} to ${cityById[c.to].name}`;
}

// keep the board stocked, and let contracts and offers whose time is up go (superloads never run out of time)
function tickContracts(now) {
  const k = game.contracts, late = (c) => c.until != null && now > c.until;
  // clear out any broken contract an older version made (an infinite reward, saved as null)
  const broken = (c) => !c.super && !(Number.isFinite(c.reward) && Number.isFinite(c.time));
  if (k.offers.some(broken)) k.offers = k.offers.filter((c) => !broken(c));
  if (k.active.some(broken)) k.active = k.active.filter((c) => !broken(c));
  if (k.offers.some(late)) k.offers = k.offers.filter((o) => !late(o));
  for (const c of k.active.filter(late)) toast(`Contract missed: ${c.done} of ${contractText(c)}`, 'bad');
  if (k.active.some(late)) k.active = k.active.filter((c) => !late(c));
  if (game.level < CONTRACTS.level) return;
  // an empty board fills right up; after that a new offer turns up every so often. Superload
  // offers don't take up room on the board, but there's at most one of each kind (road, rail, sea).
  const fill = !k.offers.length;
  while (k.offers.filter((o) => !o.super).length < contractOffers() && (fill || now >= k.nextAt)) {
    const offered = k.offers.filter(isSuper).map(byOf);
    const sup = game.level >= SUPERLOAD.level && offered.length < 3 && Math.random() < SUPERLOAD.chance;
    const o = (sup && makeSuperload(now, { skip: offered })) || makeContract(now);
    if (!o) break;
    k.offers.push(o);
    k.nextAt = now + CONTRACTS.every;
  }
}

// a superload counts toward its own contract; other jobs toward one wanting their type in their town
function counts(c, j, at) {
  return j.contract != null ? c.id === j.contract : j.project == null && !c.super && c.type === j.type && c.to === j.to && at <= c.until;
}

function countToward(j, at) {
  for (const c of game.contracts.active) if (counts(c, j, at)) c.done = Math.min(c.n, c.done + 1);
}

function finishContracts() {
  const k = game.contracts, done = k.active.filter((c) => c.done >= c.n);
  if (!done.length) return;
  k.active = k.active.filter((c) => c.done < c.n);
  for (const c of done) {
    earn(c.reward);
    if (!quiet) fx.push({ x: cityById[c.to].x, y: cityById[c.to].y - 6, text: `Contract +$${fmt(c.reward)}`, t: Date.now() });
    toast(`Contract done: ${contractText(c)}. +$${fmt(c.reward)}`, 'good');
  }
}

// the active contract a job would count toward when it's delivered, if any
export function contractFor(j) {
  return game.contracts.active.find((c) => (j.contract != null ? c.id === j.contract : j.project == null && !c.super && c.type === j.type && c.to === j.to)) ?? null;
}

// superloads don't take up one of the usual contract slots, but only so many of each kind (road,
// rail, sea) can be under way at a time
export function canAccept(c) {
  const a = game.contracts.active;
  return c.super ? a.filter((x) => x.super && byOf(x) === byOf(c)).length < superloadSlots() : a.filter((x) => !x.super).length < contractSlots();
}

export function acceptContract(id) {
  const k = game.contracts, i = k.offers.findIndex((o) => o.id === id);
  if (i < 0) return;
  if (!canAccept(k.offers[i])) { toast(k.offers[i].super ? `You can run ${superloadSlots()} superload${superloadSlots() > 1 ? 's' : ''} by ${byOf(k.offers[i])} at a time. Finish one first.` : `You can work on ${contractSlots()} contracts at a time`, 'bad'); return; }
  const [c] = k.offers.splice(i, 1);
  if (c.super) {
    // no time limit: the load waits at its town until a convoy comes for it
    c.until = null;
    game.jobs[c.from].push({ id: game.nextId++, type: 'wide', from: c.from, to: c.to, pay: Math.round(10 + dist(c.from, c.to) * RATES.wide), name: c.name, trailer: c.trailer, by: c.by ?? 'road', escort: { ...c.needs }, contract: c.id });
  } else c.until = gameNow() + c.time;
  k.active.push(c);
  toast(`Contract taken: ${contractText(c)}`, 'good');
}

// giving up a superload takes the load away too, wherever it is
export function dropContract(id) {
  const k = game.contracts;
  k.active = k.active.filter((c) => c.id !== id);
  for (const t in game.jobs) if (game.jobs[t].some((j) => j.contract === id)) game.jobs[t] = game.jobs[t].filter((j) => j.contract !== id);
  for (const v of game.vehicles) if (v.cargo.some((j) => j.contract === id)) v.cargo = v.cargo.filter((j) => j.contract !== id);
}

// where a superload contract's load is: waiting at a town, or on board a vehicle
export function superloadAt(c) {
  for (const v of game.vehicles) if (v.cargo.some((j) => j.contract === c.id)) return { v };
  for (const t in game.jobs) if (game.jobs[t].some((j) => j.contract === c.id)) return { town: t };
  return {};
}

// ---------- superload convoys ----------

// what's hooked up behind a vehicle, for drawing: its cars, trailers or barges, then the trailer
// any superload on board brings with it
export function consistOf(v) {
  const loads = v.cargo.filter((j) => j.trailer).map((j) => ({ kind: 'load', model: j.trailer }));
  return loads.length ? [...(v.cars ?? []), ...loads] : v.cars ?? [];
}

// the kind of escort a vehicle is built to be, if any
export const escortKind = (v) => spec(v).escort ?? null;
// the kind of escort it can ride along as right now: its own, or the one it helps out as when it's empty
export const escortAs = (v) => escortKind(v) ?? (v.cargo.length ? null : spec(v).helps ?? null);
// the escorts the loads on board need, by kind
export function convoyNeeds(v) {
  const need = {};
  for (const j of v.cargo) for (const k in j.escort ?? {}) need[k] = Math.max(need[k] ?? 0, j.escort[k]);
  return need;
}
// escorts parked here, free to join a convoy
export function freeEscorts(at, but = null) {
  return game.vehicles.filter((x) => x.id !== but && x.city === at && !x.trip && !x.loop && escortAs(x));
}
// which free escorts would go with this vehicle, or what's missing: { picked, missing: [[kind, n], ...] }
export function pickEscorts(v) {
  const need = convoyNeeds(v), free = freeEscorts(v.city, v.id), picked = [], missing = [];
  for (const k in need) {
    const got = free.filter((x) => escortAs(x) === k).slice(0, need[k]);
    picked.push(...got);
    if (got.length < need[k]) missing.push([k, need[k] - got.length]);
  }
  return { picked, missing };
}
// "2 pilot cars and 1 police car"
export function escortText(needs) {
  const parts = Object.entries(needs).map(([k, n]) => `${n} ${ESCORT_LABEL[k]}${n > 1 ? 's' : ''}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts.join('');
}
// the escorts driving along with this vehicle
export function escortsOf(v) { return game.vehicles.filter((x) => x.escorting === v.id); }
export function escortee(x) { return x.escorting != null ? game.vehicles.find((v) => v.id === x.escorting) : null; }

// some models pay more for some jobs (pays in their spec), and valuables pay more with a police car riding along
export function payBoost(v, j) {
  const police = j.type === 'secure' && escortsOf(v).some((x) => escortKind(x) === 'police');
  return (spec(v).pays?.[j.type] ?? 1) * (police ? 1 + SECURE.escortBonus : 1);
}

// note that a container has had a ride on this kind of vehicle
function ridden(j, kind) { if (!(j.via ??= []).includes(kind)) j.via.push(kind); }
// a container pays CONTAINER.bonus more for each kind of vehicle past the first that has carried
// it, counting kind (the one taking it now) if given
export function viaBoost(j, kind = null) {
  if (j.type !== 'container') return 1;
  const kinds = new Set([...(j.via ?? []), ...(kind ? [kind] : [])]);
  return 1 + CONTAINER.bonus * Math.max(0, kinds.size - 1);
}

// a free escort here that this vehicle can take along if it likes (an armored car's police car), or null
export function optionalEscort(v) {
  const kind = v.kind === 'truck' ? TRUCKS[v.model].escortedBy : null;
  return kind ? freeEscorts(v.city, v.id).find((x) => escortKind(x) === kind) ?? null : null;
}

// the convoy breaks up where the route ends
function releaseEscorts(v, at) {
  for (const x of escortsOf(v)) { delete x.escorting; x.city = at; }
}

// can this model be based at (start from, stop at) this city?
export function canBase(kind, model, c) {
  if (kind === 'train') return ENGINES[model].maglev ? onMaglev(c.id) : c.rail;
  // only aircraft carriers sail out to the anchorages
  if (kind === 'boat') return c.anchor ? isCarrier(model) : c.port && (!BOATS[model].harbor || c.rail);
  if (kind === 'truck') return c.road || (!!TRUCKS[model].amphibious && c.port && !c.anchor);
  return landsWithout(model, c) || (!!PLANES[model].deckSpace && !!carrierAt(c.id));
}

// ---------- aircraft carriers ----------

export function isCarrier(model) { return BOATS[model]?.deckFor === 'plane'; }
// a carrier parked (anchored or moored) here, if any
export function carrierAt(id) { return game.vehicles.find((v) => v.kind === 'boat' && isCarrier(v.model) && v.city === id); }
// can this plane land here with no carrier's help?
export function landsWithout(model, c) {
  const p = PLANES[model];
  return !c.anchor && (c.air || !!p.vtol || (!!p.seaplane && c.port));
}
// planes that are here, or on their way, only because a carrier is: it can't sail off and leave them
function leaning(f) {
  const c = cityById[f.city], on = (p) => p.kind === 'plane' && !landsWithout(p.model, c);
  return {
    parked: game.vehicles.filter((p) => on(p) && p.city === f.city),
    inbound: game.vehicles.filter((p) => on(p) && p.trip && [p.trip, ...(p.next ?? [])].some((l) => l.to === f.city)),
  };
}

// ---------- megaprojects ----------

export const projectById = Object.fromEntries(PROJECTS.map((p) => [p.id, p]));
// where a project's deliveries go: a bridge's two ends, or the town a landmark is going up in
export function projectTowns(p, g = game) {
  const at = g.projects?.[p.id]?.at;
  return p.link ?? (at ? [at] : []);
}
function isBuilt(p, g = game) { return !!g.projects?.[p.id]?.built; }
// the landmarks built at a town (bridges don't change what a town turns up)
function landmarksAt(id, g = game) {
  return PROJECTS.filter((p) => !p.link && isBuilt(p, g) && g.projects[p.id].at === id);
}
// a town's job mix, with its landmarks leaning it further
export function mixOf(id, g = game) {
  const m = { ...cityById[id].mix };
  for (const p of landmarksAt(id, g)) for (const [t, x] of Object.entries(p.mix ?? {})) m[t] = (m[t] ?? 1) * x;
  return m;
}
// what a town's landmarks add up to for one effect: cap, spawn or pay
function boostAt(id, k, g = game) {
  return landmarksAt(id, g).reduce((s, p) => s + (p[k] ?? 0), 0);
}
// how much tourists want to go here: every landmark built here, and every bridge ending here
export function sightOf(id, g = game) {
  return PROJECTS.filter((p) => isBuilt(p, g) && projectTowns(p, g).includes(id)).reduce((s, p) => s + (p.sight ?? 0), 0);
}
// is a project being built here that still needs this type of job?
function projectWants(type, id, g = game) {
  return PROJECTS.some((p) => { const s = g.projects?.[p.id]; return s && !s.built && (p.needs[type] ?? 0) > (s.got[type] ?? 0) && projectTowns(p, g).includes(id); });
}
// how far along a project is, from 0 to 1
export function projectProgress(p) {
  const s = game.projects[p.id];
  if (!s) return 0;
  if (s.built) return 1;
  const need = Object.values(p.needs).reduce((a, n) => a + n, 0) + (p.supers?.length ?? 0);
  const got = Object.entries(p.needs).reduce((a, [t, n]) => a + Math.min(n, s.got[t] ?? 0), 0) + s.supers;
  return got / need;
}
// the landmark built or being built at a town, if any
export const landmarkAt = (id) => PROJECTS.find((p) => !p.link && game.projects[p.id]?.at === id) ?? null;
// why a landmark can't go up in this town, or '' if it can
export function cantHost(p, c) {
  if (c.anchor || !isOpen(c.id)) return 'Unlock it first';
  if (landmarkAt(c.id)) return `${landmarkAt(c.id).name} is here`;
  if (p.where === 'road' && !c.road) return 'Needs roads';
  if (p.where === 'air' && !c.air) return 'Needs an airport';
  if (p.where === 'port' && !c.port) return 'Needs a port';
  if ((p.needs.bulk || p.needs.fuel) && !c.rail && !c.port) return 'Needs a station or port for bulk and fuel';
  if (p.needs.wide && !c.road) return 'Needs roads for wide loads';
  return '';
}
// the superloads a project is waiting on: where each one is, or done
export function projectLoads(p) {
  const found = [];
  for (const v of game.vehicles) for (const j of v.cargo) if (j.project === p.id) found.push({ name: j.name, by: j.by, v });
  for (const t in game.jobs) for (const j of game.jobs[t]) if (j.project === p.id) found.push({ name: j.name, by: j.by, town: t });
  return found;
}

// pay for a project and get it going. at is the town, for a landmark.
export function startProject(id, at = null) {
  const p = projectById[id], now = gameNow();
  if (game.projects[id]) return;
  const towns = p.link ?? [at];
  if (!p.link && cantHost(p, cityById[at])) { toast(`${p.name}: ${cantHost(p, cityById[at])}`, 'bad'); return; }
  const shut = towns.find((t) => !isOpen(t));
  if (shut) { toast(`Unlock ${cityById[shut].name} first`, 'bad'); return; }
  // every superload it needs has to have somewhere to come from, before any money's spent
  const loads = [];
  for (const [i, name] of (p.supers ?? []).entries()) {
    const o = makeSuperload(now, { load: SUPERLOAD.loads.find((l) => l.name === name), to: towns[i % towns.length] });
    if (!o) { toast(`Nowhere open can send a ${name.toLowerCase()} to ${cityById[towns[i % towns.length]].name} yet. Unlock more towns.`, 'bad'); return; }
    loads.push(o);
  }
  if (!spend(p.price, p.level, p.name)) return;
  game.projects[id] = { at: p.link ? null : at, got: {}, supers: 0, since: now };
  for (const o of loads) game.jobs[o.from].push({ id: game.nextId++, type: 'wide', from: o.from, to: o.to, pay: Math.round(10 + dist(o.from, o.to) * RATES.wide), name: o.name, trailer: o.trailer, by: o.by, escort: { ...o.needs }, project: id });
  toast(`${p.name} is under way. Deliver ${projectNeedsText(p)}${towns.length > 1 ? ' to either end' : ` to ${cityById[at].name}`}.`, 'good');
}
// "45 bulk, 30 cargo and 2 bridge beams"
export function projectNeedsText(p) {
  const parts = Object.entries(p.needs).map(([t, n]) => `${n} ${TYPE_LABEL[t].toLowerCase()}`);
  if (p.supers?.length) parts.push(`${p.supers.length} superload${p.supers.length > 1 ? 's' : ''}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts.join('');
}

// a delivered job counts toward the first project being built where it was headed that still needs it
function countProject(j) {
  if (j.project != null) { const s = game.projects[j.project]; if (s && !s.built) s.supers++; return; }
  for (const p of PROJECTS) {
    const s = game.projects[p.id];
    if (!s || s.built || (s.got[j.type] ?? 0) >= (p.needs[j.type] ?? 0) || !projectTowns(p).includes(j.to)) continue;
    s.got[j.type] = (s.got[j.type] ?? 0) + 1;
    return;
  }
}

function finishProjects() {
  for (const p of PROJECTS) {
    const s = game.projects[p.id];
    if (!s || s.built || projectProgress(p) < 1) continue;
    s.built = true;
    if (p.link) relink();
    const [x, y] = projectTowns(p).map((id) => cityById[id]).reduce((a, c, _, all) => [a[0] + c.x / all.length, a[1] + c.y / all.length], [0, 0]);
    if (!quiet) fx.push({ x, y: y - 8, text: `${p.name} built!`, t: Date.now() });
    const was = quiet; quiet = false;
    toast(`${p.name} is built! ${p.about}`, 'level');
    quiet = was;
  }
}

// a spaceport sends a rocket up every so often, and gets paid for it
function tickLaunches(now) {
  for (const p of PROJECTS) {
    const s = game.projects[p.id];
    if (!p.launch || !s?.built) continue;
    s.launchAt ??= now + p.launch.every;
    while (now >= s.launchAt) {
      s.lastLaunch = s.launchAt;
      s.launchAt += p.launch.every;
      earn(p.launch.pay);
      const c = cityById[s.at];
      if (!quiet) fx.push({ x: c.x, y: c.y - 10, text: `Launch! +$${fmt(p.launch.pay)}`, t: Date.now() });
      toast(`Liftoff at ${c.name}! +$${fmt(p.launch.pay)}`, 'good');
    }
  }
}

// ---------- weather ----------

// does a route (a list of points) pass through this circle of weather?
function crosses(pts, w) {
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((w.x - ax) * dx + (w.y - ay) * dy) / L)) : 0;
    if (Math.hypot(ax + dx * t - w.x, ay + dy * t - w.y) <= w.r) return true;
  }
  return false;
}
// the first spell of weather on this route that does anything to this kind of vehicle, if any
function weatherOn(kind, pts) {
  return (game.weather ?? []).find((w) => WEATHER.kinds[w.kind].hits.includes(kind) && crosses(pts, w)) ?? null;
}
// a spell of weather settling over a town (picked at random if not given), or null if there's nowhere for it
function makeWeather(now, kind = null, at = null) {
  const kinds = Object.keys(WEATHER.kinds);
  kind ??= kinds[Math.floor(Math.random() * kinds.length)];
  // somewhere you'll see it: around an open town (snow only up north, storms only by the sea, and
  // only storms out over an anchorage)
  const towns = at ? [cityById[at]] : CITIES.filter((c) => isOpen(c.id) && (!c.anchor || kind === 'storm') && (kind !== 'snow' || c.y < WEATHER.north) && (kind !== 'storm' || c.port || c.anchor));
  if (!towns.length) return null;
  const c = towns[Math.floor(Math.random() * towns.length)], span = ([a, b]) => a + Math.random() * (b - a);
  const w = { id: game.nextId++, kind, x: c.x + (Math.random() - 0.5) * 30 * SCALE, y: c.y + (Math.random() - 0.5) * 30 * SCALE, r: span(WEATHER.radius), since: now, until: now + span(WEATHER.last) };
  (game.weather ??= []).push(w);
  const k = WEATHER.kinds[kind];
  toast(`${k.name} around ${c.name}: ${k.about} through it for a while`, kind === 'tailwind' ? 'good' : 'info');
  return w;
}
function tickWeather(now) {
  game.weather ??= [];
  if (game.weather.some((w) => now >= w.until)) game.weather = game.weather.filter((w) => now < w.until);
  if (game.level < WEATHER.level || now < (game.weatherAt ?? 0)) return;
  game.weatherAt = now + WEATHER.every * (0.5 + Math.random());
  if (game.weather.length < WEATHER.max) makeWeather(now);
}

// ---------- the used lot ----------

// a secondhand vehicle from a level or two ahead, waiting at a town that can take it, or null if there's none
function makeUsed(now) {
  const opts = [];
  for (const [kind, specs] of Object.entries(SPECS)) for (const [model, s] of Object.entries(specs)) {
    // no escorts, superload carriers, self-driving, prototype, celebrity or show-off models: they're special orders
    if (s.level <= game.level || s.level > game.level + USED.ahead) continue;
    if (s.escort || s.superload || s.auto || s.prototype || s.celebrity || s.cap?.tour || s.hold?.tour || isCarrier(model)) continue;
    const towns = CITIES.filter((c) => isOpen(c.id) && !c.anchor && canBase(kind, model, c));
    if (towns.length) opts.push({ kind, model, towns });
  }
  if (!opts.length) return null;
  const pick = (list) => list[Math.floor(Math.random() * list.length)], o = pick(opts), [lo, hi] = USED.miles;
  return {
    kind: o.kind, model: o.model, at: pick(o.towns).id,
    price: Math.round((SPECS[o.kind][o.model].price * USED.price) / 10) * 10,
    miles: WEAR.per * (lo + Math.floor(Math.random() * (hi - lo + 1))),
    until: now + USED.every,
  };
}
function tickUsed(now) {
  const u = game.usedLot;
  if (u ? now < u.until : now < (game.usedAt ?? 0)) return;
  game.usedLot = makeUsed(now);
  if (!game.usedLot) game.usedAt = now + USED.after;
}
export function buyUsed() {
  const u = game.usedLot;
  if (!u) return;
  const c = cityById[u.at], s = SPECS[u.kind][u.model];
  if (game.coins < u.price) { toast(`You need $${fmt(u.price)} for that`, 'bad'); return; }
  game.coins -= u.price;
  const v = newVehicle(game, u.kind, u.model, c.id, s.maxCars != null ? [] : undefined);
  v.miles = u.miles;
  game.vehicles.push(v);
  game.usedLot = null;
  game.usedAt = gameNow() + USED.after;
  toast(`${v.name} is waiting at ${c.name}. It has some miles on it: service it to get it running like new.`, 'good');
  ui.tab = 'fleet';
  ui.focusVehicle = v.id;
}

// ---------- unlocking towns ----------

// anchorages are always open: there's nothing there to unlock
export function isOpen(id) { return !!game.unlocked[id] || !!cityById[id]?.anchor; }
// can vehicles be bought or spawned here?
function shopHere(c) {
  if (c.anchor) { toast(`${c.name} is open sea. Pick a town to buy vehicles.`, 'bad'); return false; }
  if (!isOpen(c.id)) { toast(`Unlock ${c.name} first`, 'bad'); return false; }
  return true;
}
export function connections(c) { return c.rail + c.air + c.port; }
export function unlockPrice(c) { return CITY_PRICE * connections(c); }

export function unlockCity(id) {
  const c = cityById[id], price = unlockPrice(c);
  if (isOpen(id)) return;
  if (game.coins < price) { toast(`You need $${fmt(price)} to unlock ${c.name}`, 'bad'); return; }
  game.coins -= price;
  game.unlocked[id] = true;
  reachCache.clear();
  for (let i = 0; i < 4; i++) addJob(id);
  toast(`${c.name} is open for business`, 'good');
}

function step() {
  const now = gameNow();
  const taken = fetching();
  // earliest arrival first, again and again, since one arrival can start a leg that's also done
  for (;;) {
    let v = null;
    for (const x of game.vehicles) if (x.trip && !x.broken && now >= tripEnd(x) && (!v || tripEnd(x) < tripEnd(v))) v = x;
    if (!v) break;
    if (v.trip.rescue != null) reachBreakdown(v, tripEnd(v));
    else arrive(v, tripEnd(v));
  }
  tickBreakdowns(now);
  tickRescues(now);
  tickAuto(now);
  for (const v of game.vehicles) books(v);
  tickContracts(now);
  tickLaunches(now);
  tickWeather(now);
  tickUsed(now);
  tickInbox(now);
  for (const v of game.vehicles) if (v.loop && v.city && !v.trip && now >= (v.loop.wait ?? 0)) runLoop(v, now);
  for (const c of CITIES) {
    // jobs are stamped the first time they're seen waiting; ones dropped off for a transfer, or with
    // a vehicle on its way to fetch them, never expire
    const list = game.jobs[c.id], stale = (j) => j.from === c.id && j.contract == null && j.project == null && !taken.has(j.id) && now - j.at > jobTtl(j);
    for (const j of list) j.at ??= now;
    if (list.some(stale)) game.jobs[c.id] = list.filter((j) => !stale(j));
    if (now >= game.spawnAt[c.id]) {
      game.spawnAt[c.id] = now + spawnGap(c.id, Math.random());
      if (isOpen(c.id) && !c.anchor && ownJobs(c.id) < jobCap(c.id)) addJob(c.id);
    }
  }
  // vehicles resting at a depot slowly lose their age
  const dt = now - (game.repairAt ?? now);
  game.repairAt = now;
  if (dt > 0) for (const v of game.vehicles) if (v.city && game.depots[v.city] && v.miles) v.miles = Math.max(0, v.miles - (DEPOT.repair * dt) / 60000);
}

let started = false;
export function start() {
  if (started) return;
  started = true;
  quiet = true;
  goAway();
  step();
  for (const c of CITIES) if (isOpen(c.id) && !c.anchor) for (let i = ownJobs(c.id); i < 4; i++) addJob(c.id);
  quiet = false;
  // opened in a background tab: stay away until it's looked at
  if (!document.hidden) loaded ? comeBack(0) : (away = null);
  setInterval(() => { clock.now = gameNow(); step(); }, 250);
  setInterval(save, 3000);
  document.addEventListener('visibilitychange', save);
  document.addEventListener('visibilitychange', () => (document.hidden ? goAway() : comeBack()));
  addEventListener('pagehide', save);
}

// ---------- actions ----------

export function selectCity(id, focus = false) {
  game.selected = id;
  ui.tab = 'city';
  ui.sheetOpen = true;
  ui.picking = false;
  ui.plan = [];
  ui.sendJob = null;
  ui.hqPage = false;
  const av = game.vehicles.find((v) => v.id === ui.activeVehicle);
  if (!av || av.city !== id) ui.activeVehicle = null;
  if (focus) ui.focus = { x: cityById[id].x, y: cityById[id].y, t: Date.now() };
}

// open the HQ's own page, from anywhere: it lives in the Town tab, over its town's page
export function openHQ() {
  if (!game.hq) return;
  selectCity(game.hq, true);
  ui.activeVehicle = null;
  ui.hqPage = true;
}

// open a parked vehicle's load screen; escorts carry nothing, so they go straight to planning a route
export function openLoad(v) {
  if (!v.city) return;
  selectCity(v.city, true);
  ui.activeVehicle = v.id;
  if (escortKind(v)) ui.picking = true;
}

// ---------- idle vehicles ----------

// parked in town with nothing to do: not repeating, not an escort, which only moves with a convoy
// or to a breakdown, not a superload carrier or aircraft carrier, which never take everyday jobs,
// and not self-driving with auto dispatch on, which finds its own work. One stopped partway along
// a route (v.held) counts too: it's waiting on you to Continue it
export const isIdle = (v) => !!v.city && !v.trip && !v.loop && !escortKind(v) && !spec(v).superload && !isCarrier(v.model) && !(spec(v).auto && game.hqAuto);
export const idleVehicles = () => game.vehicles.filter(isIdle);

// load the best paying jobs it can deliver and set off on the nearest-first route, all in one go.
// False if there was nothing to take, or it couldn't leave. Superload carriers wait for their convoy,
// and one stopped on a route waits to be continued.
export function quickSend(v) {
  if (!isIdle(v) || v.held || spec(v).superload || spec(v).auto) return false;
  const was = quiet;
  quiet = true;
  try {
    if (!v.cargo.length) autoLoad(v);
    const stops = v.cargo.length ? autoPlan(v) : [];
    return stops.length > 0 && dispatch(v, stops);
  } finally { quiet = was; }
}
export function quickSendAll() {
  const idle = idleVehicles().filter((v) => !v.held), sent = idle.filter(quickSend).length, stuck = idle.length - sent;
  toast(sent ? `Sent ${sent} vehicle${sent > 1 ? 's' : ''}${stuck ? `. ${stuck} had nothing to take` : ''}` : 'Nothing for the idle vehicles to take right now', sent ? 'good' : 'info');
}

// sending idle vehicles one at a time: each one's load panel opens in turn, skipping any passed over
export function startQueue() {
  ui.queue = { skipped: [] };
  nextInQueue();
}
export function nextInQueue(skip = null) {
  if (!ui.queue) return;
  if (skip != null) ui.queue.skipped.push(skip);
  ui.picking = false; ui.plan = [];
  const v = idleVehicles().find((x) => !ui.queue.skipped.includes(x.id));
  if (v) { openLoad(v); return; }
  ui.queue = null;
  ui.activeVehicle = null;
  toast('That’s every idle vehicle', 'good');
}
// how many more are waiting after the one open now
export const queueLeft = () => (ui.queue ? idleVehicles().filter((x) => x.id !== ui.activeVehicle && !ui.queue.skipped.includes(x.id)).length : 0);

export function followVehicle(v) {
  ui.follow = v.id;
  ui.track = v.id;
}

export function loadJob(v, job) {
  const list = game.jobs[v.city];
  const i = list.findIndex((j) => j.id === job.id);
  if (i < 0 || !canLoad(v, job) || fetcher(job)) return;
  const [j] = list.splice(i, 1);
  v.cargo.push(j);
}

export function unloadJob(v, job) {
  if (!v.city) return;
  const i = v.cargo.findIndex((j) => j.id === job.id);
  if (i < 0) return;
  const [j] = v.cargo.splice(i, 1);
  delete j.hop;
  // put back at its own town, it gets a fresh wait
  if (j.from === v.city) j.at = gameNow();
  game.jobs[v.city].push(j);
}

// the order vehicles load jobs waiting at a town on their own: ones left here partway through
// their trip first, so they don't get stuck behind fresh ones, then best paying
const loadOrder = (at) => (a, b) => (b.from !== at) - (a.from !== at) || b.pay - a.pay;

// type, if given, loads only that kind of job (the load screen's filter)
export function autoLoad(v, type = null) {
  // only jobs this vehicle can get to their destination. A self-driving one leaves any a repeating
  // route here will carry on about as quickly, so the loops do the long runs and it finishes them off
  const taken = fetching(), rides = spec(v).auto && routing();
  const list = [...game.jobs[v.city]].filter((j) => (!type || j.type === type) && canReach(v, j.to) && !taken.has(j.id) && !(rides && loopTakes(j, v.city, rides(j), v))).sort(loadOrder(v.city));
  let n = 0;
  for (const j of list) if (canLoad(v, j)) { loadJob(v, j); n++; }
  const what = type ? `${TYPE_LABEL[type].toLowerCase()} ` : '';
  if (!n) toast(list.length ? 'Nothing more fits on board' : `No ${what}jobs here that ${v.name} can deliver`);
}

// make sure the route being planned gets to a town: add it (with any stops needed on the way) after
// the last stop, unless it's already on it. False if it can't get there.
export function addStopFor(v, id) {
  const p = ui.plan;
  if (p.includes(id) || id === v.city) return true;
  if (!isOpen(id)) return false;
  const h = hops(v, p.length ? p[p.length - 1] : v.city);
  if (h.D[id] == null) return false;
  p.push(...h.path(id));
  return true;
}
// load every job waiting here for one town (of one type, if given) that fits, best paying first. How many went aboard.
export function loadFor(v, to, type = null) {
  const taken = fetching();
  const list = [...(game.jobs[v.city] ?? [])].filter((j) => j.to === to && (!type || j.type === type) && !taken.has(j.id)).sort((a, b) => b.pay - a.pay);
  let n = 0;
  for (const j of list) if (canLoad(v, j)) { loadJob(v, j); n++; }
  return n;
}
// add a stop to the route being planned, or take it off again if it's the last one
export function toggleStop(v, id) {
  const p = ui.plan;
  if (p.length && p[p.length - 1] === id) { p.pop(); return; }
  if (!isOpen(id)) { toast(`${cityById[id].name} is locked. Unlock it from its city panel.`, 'bad'); return; }
  if (leg(v, p.length ? p[p.length - 1] : v.city, id)) p.push(id);
  else toast(`${v.name} can’t reach ${cityById[id].name} from ${cityById[p.length ? p[p.length - 1] : v.city].name}`, 'bad');
}

// the stops of a repeating route: always ending back where it started
export function loopStops(v, stops) {
  return stops.length && stops[stops.length - 1] !== v.city ? [...stops, v.city] : stops;
}

// fuel for the whole route is paid up front. With repeat, the vehicle comes back to where it
// started and goes round again; lap is for those later laps, which set off at a given time quietly.
// escort: take along the optional escort parked here (see optionalEscort); on later laps it just
// comes if it's still free. relay: a repeating route also carries jobs headed off the loop part of
// the way (see relayStop). hold: a one-off route that parks at each stop until it's sent on (see
// continueRoute), paying each leg's fuel as it sets off; the stops still to go wait in v.held
export function dispatch(v, stops, { repeat = false, lap = null, escort = false, relay = false, route = null, hold = false } = {}) {
  if (route) { repeat = true; stops = routeStops(route, v.city); }
  // bus and mail lines (routes with a line kind, see LINES) need no HQ
  if (repeat && !route?.line && !game.repeatRoutes) { toast('Build an HQ to unlock repeating routes', 'bad'); return false; }
  if (repeat && !route) stops = loopStops(v, stops);
  let held = null;
  if (hold && !repeat && stops.length > 1) { held = stops.slice(1); stops = stops.slice(0, 1); }
  // a carrier takes the planes that need it along, and waits for any still flying in to land
  let stow = [];
  if (v.kind === 'boat' && isCarrier(v.model) && v.city) {
    const { parked, inbound } = leaning(v);
    if (inbound.length) { toast(`${v.name} can’t leave while ${inbound[0].name} is flying in to land on it`, 'bad'); return false; }
    if (deckUsed(v) + parked.reduce((s, p) => s + deckSize(p), 0) > deckRoom(v)) { toast(`No room on ${v.name}’s deck for every plane parked here. Fly some off first.`, 'bad'); return false; }
    stow = parked;
  }
  const legs = planLegs(v, stops);
  const bad = legs.findIndex((l) => !l);
  if (!legs.length || bad >= 0) { toast(`${v.name} can’t reach ${cityById[stops[Math.max(0, bad)]].name} on this route`, 'bad'); return false; }
  // a superload can't set off without its escorts, who pay their own fuel to drive along
  let escorts = [];
  if (v.cargo.some((j) => j.escort)) {
    if (repeat) { toast('A superload convoy can’t run a repeating route', 'bad'); return false; }
    const { picked, missing } = pickEscorts(v);
    if (missing.length) { toast(`${v.name} needs ${escortText(Object.fromEntries(missing))} more parked at ${cityById[v.city].name} to set off`, 'bad'); return false; }
    escorts = picked.map((x) => ({ x, cost: planLegs(x, stops).reduce((s, l) => s + (l?.cost ?? 0), 0) }));
  } else if (escort) {
    const x = optionalEscort(v);
    if (!x && lap == null) { toast(`No free ${ESCORT_LABEL[TRUCKS[v.model].escortedBy]} parked at ${cityById[v.city].name} to ride along`, 'bad'); return false; }
    if (x) escorts = [{ x, cost: planLegs(x, stops).reduce((s, l) => s + (l?.cost ?? 0), 0) }];
  }
  const cost = legs.reduce((s, l) => s + l.cost, 0) + escorts.reduce((s, e) => s + e.cost, 0);
  if (game.coins < cost) { toast(lap == null ? `Not enough coins for fuel. You need $${fmt(cost)}.` : `${v.name} stopped repeating. It needs $${fmt(cost)} for fuel.`, 'bad'); return false; }
  game.coins -= cost;
  books(v).fuel += cost;
  v.miles = (v.miles ?? 0) + legs.reduce((s, l) => s + l.len, 0);
  // the lap before this one is done; a saved route starts counting a new one
  closeLap(v, lap ?? gameNow());
  if (route) {
    const st = routeStats(route);
    st.laps++; st.fuel += cost;
    v.lapRoute = route.id; v.lapAt = lap ?? gameNow();
  }
  for (const p of stow) { p.aboard = v.id; p.city = null; delete p.loop; }
  for (const { x, cost: c } of escorts) {
    books(x).fuel += c;
    books(v).fuel -= c;
    x.miles = (x.miles ?? 0) + legs.reduce((s, l) => s + l.len, 0);
    x.escorting = v.id;
    x.city = null;
  }
  if (v.kind === 'boat' && isCarrier(v.model)) reachCache.clear();
  const [first, ...rest] = legs.map((l) => ({ from: l.from, to: l.to, pts: l.pts, len: l.len, dur: l.time * 1000, cost: l.cost, sea: l.sea }));
  v.trip = { ...first, startAt: lap ?? gameNow() };
  rollBreakdown(v);
  v.next = rest;
  v.depart = { from: v.city, at: v.trip.startAt, len: legs.reduce((s, l) => s + l.len, 0) };
  noteFill(v);
  if (route) v.loop = { route: route.id, stops };
  else if (repeat) v.loop = { stops, ...(escort && { escort }), ...(relay && { relay }) };
  else if (lap == null) delete v.loop;
  if (held) v.held = { stops: held, ...(escort && { escort }) };
  else delete v.held;
  v.city = null;
  if (lap == null) toast(held ? `${v.name} left for ${cityById[first.to].name}, ${held.length} more stop${held.length > 1 ? 's' : ''} after. Fuel $${fmt(cost)}` : route ? `${v.name} is running ${route.name}. Fuel $${fmt(cost)} a lap` : repeat ? `${v.name} is running a ${legs.length} stop loop. Fuel $${fmt(cost)} a lap` : rest.length ? `${v.name} left on a ${legs.length} stop route. Fuel $${fmt(cost)}` : `${v.name} left for ${cityById[first.to].name}. Fuel $${cost}`);
  return true;
}

// ---------- sending a parked vehicle to fetch a job from another town ----------

// the stops from one town to another: straight there, or by way of fuel stops for planes
function stopsTo(v, from, to) {
  if (v.kind !== 'plane') return leg(v, from, to) ? [to] : null;
  const h = hops(v, from);
  return h.D[to] != null ? h.path(to) : null;
}

// which vehicle is on its way to fetch each job, by job id. A job is spoken for while some
// route has a leg that picks it up, so ending that route early lets it go again.
function fetching() {
  const m = new Map();
  for (const v of game.vehicles) if (v.trip) for (const l of [v.trip, ...(v.next ?? [])]) if (l.pick != null) m.set(l.pick, v);
  return m;
}
export function fetcher(job) { return fetching().get(job.id) ?? null; }

// how a parked vehicle would go and get a job waiting at a town and take it where it's headed, or
// why it can't: { why } or { stops, pick (index of the pick up stop), cost, time, pickIn }. One
// parked in that town already loads it there and sets off, with pick -1.
export function fetchPlan(v, job, at) {
  if (!v.city || v.trip) return { why: 'Out on a trip' };
  if (v.loop) return { why: 'Running a repeating route' };
  const cap = capacity(v)[job.type];
  if (job.escort) return { why: 'Superloads need their escorts. Drive over with them and load it there.' };
  if (job.celeb && !spec(v).celebrity) return { why: 'Only rides in a gold limo or gold jet' };
  if (!cap) return { why: `Can’t carry ${TYPE_LABEL[job.type].toLowerCase()}` };
  if (used(v)[job.type] >= cap) return { why: 'No room left on board' };
  const there = v.city === at ? [] : stopsTo(v, v.city, at);
  if (!there) return { why: `Can’t reach ${cityById[at].name}` };
  const on = stopsTo(v, at, job.to);
  if (!on) return { why: `Can’t get it to ${cityById[job.to].name}` };
  const stops = [...there, ...on], legs = planLegs(v, stops);
  if (legs.some((l) => !l)) return { why: `Can’t reach ${cityById[at].name}` };
  const sum = (ls, k) => ls.reduce((s, l) => s + l[k], 0);
  return { stops, pick: there.length - 1, cost: sum(legs, 'cost'), time: sum(legs, 'time'), pickIn: sum(legs.slice(0, there.length), 'time') };
}

export function sendFor(v, job, at) {
  const p = fetchPlan(v, job, at), f = fetcher(job);
  if (f) { toast(`${f.name} is already on its way for that`, 'bad'); return false; }
  if (p.why) { toast(`${v.name}: ${p.why}`, 'bad'); return false; }
  // already here: load it and go, putting it back if it can't set off
  if (p.pick < 0) {
    loadJob(v, job);
    if (dispatch(v, p.stops)) return true;
    unloadJob(v, job);
    return false;
  }
  if (!dispatch(v, p.stops)) return false;
  (p.pick ? v.next[p.pick - 1] : v.trip).pick = job.id;
  return true;
}

// a vehicle sent to fetch a job loads it, along with anything else here headed for its later stops that fits
function collect(v, at, id, next) {
  const list = game.jobs[at], i = list.findIndex((j) => j.id === id);
  if (i >= 0 && canLoad(v, list[i])) v.cargo.push(...list.splice(i, 1));
  const ahead = new Set([next, ...(v.next ?? [])].filter(Boolean).map((l) => l.to)), taken = fetching();
  for (const j of [...list].sort(loadOrder(at))) {
    if (!ahead.has(j.to) || taken.has(j.id) || j.escort || !canLoad(v, j)) continue;
    list.splice(list.indexOf(j), 1);
    v.cargo.push(j);
  }
}

// ---------- repeating routes ----------

// can self-driving vehicle x take a job from town a to town b by itself: by road for a truck, along
// the rails for a train, and in one hop for a boat or drone
function autoLink(x, a, b) {
  if (a === b || !isOpen(b)) return false;
  if (x.kind === 'truck') return !!roadPath(a, b);
  if (x.kind === 'train') return !!railPath(a, b, !!ENGINES[x.model].maglev);
  return !!baseLeg(x, a, b);
}

// can this vehicle ever carry a job like this one (room aside)
const carries = (x, j) => !j.escort && capacity(x)[j.type] > 0 && (!j.celeb || !!spec(x).celebrity);

// how many more rides a job needs from each town to get where it's going, on your network of
// repeating routes: 1 from any stop on a loop that goes there, or from anywhere a self-driving
// vehicle can drive it, and one more for each loop with transfers on that links a town to one
// already counted. Towns left out can't get it there without you.
function ridesTo(j) {
  const R = { [j.to]: 0 }, loops = game.vehicles.filter((x) => x.loop && carries(x, j));
  const reach = (ids, n) => ids.filter((id) => R[id] == null && (R[id] = n));
  let front = loops.filter((x) => x.loop.stops.includes(j.to)).flatMap((x) => reach(x.loop.stops, 1));
  if (game.hqAuto) for (const x of game.vehicles) {
    const at = spec(x).auto && carries(x, j) && (x.city ?? x.trip?.to);
    if (at && (at === j.to || autoLink(x, at, j.to))) front.push(...reach(CITIES.filter((c) => autoLink(x, c.id, j.to)).map((c) => c.id), 1));
  }
  // a loop takes a job on from its fill stops to a drop off stop already counted
  for (let n = 2; front.length; n++) {
    const was = new Set(front);
    front = loops.filter((x) => x.loop.stops.some((id) => was.has(id) && dropsAt(x, id))).flatMap((x) => reach(x.loop.stops.filter((id) => fillsAt(x, id)), n));
  }
  return R;
}

// where a repeating route takes on jobs headed off it (fill), and leaves them for the next route
// to carry on (drop off). A loop with transfers on does both at every stop; a saved route does
// each at the stops it's set for.
export const routeById = (id) => game.routes.find((r) => r.id === id) ?? null;
function stopFlag(x, id, k) {
  if (x.loop.route == null) return !!x.loop.relay;
  return !!routeById(x.loop.route)?.stops.some((s) => s.city === id && s[k]);
}
const fillsAt = (x, id) => stopFlag(x, id, 'fill');
const dropsAt = (x, id) => stopFlag(x, id, 'drop');
// ridesTo, worked out once for each kind of job and destination
function routing() {
  const memo = new Map();
  return (j) => {
    const k = `${j.type}${j.celeb ? '*' : ''}>${j.to}`;
    if (!memo.has(k)) memo.set(k, ridesTo(j));
    return memo.get(k);
  };
}

// for a job headed off the loop: the stop on it to leave the job at for the next route to take on,
// one on a way there with the fewest rides (nearest its destination when there's a choice). Null
// unless that stop needs fewer rides from it than here, or as many but nearer where it's going (so a
// maglev still runs passengers most of the way for a robotaxi to finish). Either way a job always
// gets closer, and never goes in circles.
function relayStop(v, j, at, R) {
  if (!fillsAt(v, at)) return null;
  let best = null;
  for (const id of v.loop.stops) if (id !== at && dropsAt(v, id) && R[id] != null && (best === null || R[id] < R[best] || (R[id] === R[best] && dist(id, j.to) < dist(best, j.to)))) best = id;
  return best && R[at] != null && (R[best] < R[at] || (R[best] === R[at] && dist(best, j.to) < dist(at, j.to))) ? best : null;
}

// how long until a looping vehicle next gets to one of its stops, and then from there on to a
// later one, in seconds of game time from now, going by its route as it is now. Null if it can't.
function loopEta(x, at, to) {
  const stops = x.loop.stops, n = stops.length, now = gameNow();
  // where it next pulls in and when: the end of the leg it's on, or home where it's waiting
  let i = x.trip ? n - 1 - (x.next?.length ?? 0) : n - 1;
  let t = x.trip ? (tripEnd(x) - now) / 1000 : Math.max(0, (x.loop.wait ?? now) - now) / 1000;
  let place = x.trip ? x.trip.to : x.city, wait = null;
  for (let k = 0; k <= 2 * n; k++) {
    if (wait == null && place === at) wait = t;
    else if (wait != null && place === to) return { wait, ride: t - wait };
    i = (i + 1) % n;
    const l = leg(x, place, stops[i]);
    if (!l) return null;
    t += l.time;
    place = stops[i];
  }
  return null;
}

// will a repeating route that stops here take this job on: straight to where it's going, or (with
// transfers on) to a stop nearer it. Self-driving vehicles leave those jobs to the loop, unless v
// (a self-driving vehicle lead seconds away from here) could drive it there itself well before
// the loop would get it there (see LOOP_SLACK), counting the drive on from where the loop leaves it.
function loopTakes(j, at, R, v = null, lead = 0) {
  const direct = v && leg(v, at, j.to);
  return game.vehicles.some((x) => {
    if (!x.loop?.stops.includes(at) || !carries(x, j)) return false;
    const hop = x.loop.stops.includes(j.to) ? j.to : relayStop(x, j, at, R);
    if (!hop) return false;
    if (!direct) return true;
    const eta = loopEta(x, at, hop), rest = hop === j.to ? 0 : leg(v, hop, j.to)?.time;
    return !!eta && rest != null && eta.wait + eta.ride + rest <= (lead + direct.time) * LOOP_SLACK;
  });
}

// for a self-driving vehicle with a job it can't drive all the way: the town to take it to for your
// repeating routes to carry it on, the one needing the fewest rides from there and then the nearest
// to from. Null if a route already takes it from where it is, or it can't get to any of them itself
// (see autoLink).
function feedStop(v, j, R, from = v.city) {
  if (R[from] != null) return null;
  let best = null;
  for (const id in R) if (R[id] > 0 && isOpen(id) && autoLink(v, from, id) && (best === null || R[id] < R[best] || (R[id] === R[best] && dist(from, id) < dist(from, best)))) best = id;
  return best;
}

// fill any room left on a self-driving vehicle with passengers here it can't get all the way, to take
// to where your repeating routes pick them up
function feedLoad(v) {
  const list = game.jobs[v.city], taken = fetching(), rides = routing();
  for (const j of [...list].sort(loadOrder(v.city))) {
    const hop = !taken.has(j.id) && !canReach(v, j.to) && canLoad(v, j) && feedStop(v, j, rides(j));
    if (!hop) continue;
    list.splice(list.indexOf(j), 1);
    v.cargo.push(Object.assign(j, { hop }));
  }
}

// load jobs here that are headed somewhere else on the loop (in loadOrder), then, if it relays, fill
// any room left with jobs headed off it that the rest of the network can take on from one of its stops
function pickUp(v, at) {
  const ring = new Set(v.loop.stops), list = game.jobs[at], taken = fetching(), rides = routing();
  const waiting = () => [...list].filter((j) => j.to !== at && !taken.has(j.id) && !j.escort).sort(loadOrder(at));
  for (const j of waiting()) {
    if (!ring.has(j.to) || !canLoad(v, j)) continue;
    list.splice(list.indexOf(j), 1);
    v.cargo.push(j);
  }
  if (fillsAt(v, at)) for (const j of waiting()) {
    const hop = !ring.has(j.to) && canLoad(v, j) && relayStop(v, j, at, rides(j));
    if (!hop) continue;
    list.splice(list.indexOf(j), 1);
    v.cargo.push(Object.assign(j, { hop }));
  }
}

// is there anything waiting anywhere on the loop that this vehicle could carry along it?
function loopHasWork(v) {
  const ring = new Set(v.loop.stops), taken = fetching(), rides = routing();
  return v.loop.stops.some((id) => game.jobs[id].some((j) => j.to !== id && !taken.has(j.id) && carries(v, j) && (ring.has(j.to) || relayStop(v, j, id, rides(j)))));
}

// start another lap from home, or wait a while if there's nothing to carry. A vehicle on a saved
// route picks up any changes made to it here, at the start of each lap.
function runLoop(v, at) {
  delete v.loop.wait;
  const r = v.loop.route != null ? routeById(v.loop.route) : null;
  if (v.loop.route != null) {
    if (!r || routeIds(r).length < 2) { delete v.loop; closeLap(v, at); return; }
    // due a service: here, or off to a depot for it and back on the route after
    if (r.autoService && wear(v) >= AUTO_SERVICE && game.coins >= serviceCost(v)) v.loop.service = true;
    if (v.loop.service && serviceStop(v, at)) return;
    // a paused route keeps its vehicles parked here until it's resumed
    if (r.paused) { closeLap(v, at); v.loop.wait = at + LOOP_WAIT; return; }
    v.loop.stops = routeStops(r, v.city);
  }
  pickUp(v, v.city);
  if (!v.cargo.length && !loopHasWork(v)) { v.loop.wait = at + LOOP_WAIT; return; }
  if (!dispatch(v, v.loop.stops, { repeat: true, lap: at, escort: !!v.loop.escort, relay: !!v.loop.relay, route: r })) delete v.loop;
}

// ---------- saved routes ----------

// the towns a route stops at in order. A town can come up more than once, just not twice in a
// row: a repeat straight after itself, or a last stop that's the same as the first, is skipped.
// A route with back set goes back through its stops the other way: A, B, C, D, C, B, then A again.
export function routeIds(r) {
  const ids = r.stops.map((s) => s.city).filter((id, i, a) => i === 0 || id !== a[i - 1]);
  while (ids.length > 1 && ids[0] === ids[ids.length - 1]) ids.pop();
  if (r.back && ids.length > 2) ids.push(...ids.slice(1, -1).reverse());
  return ids;
}

// a lap of a route for a vehicle parked at town at: round from the stop after it (its first visit,
// if the route goes there more than once) and back to it, or, from somewhere off the route, out to
// the first stop and round to the last
export function routeStops(r, at) {
  const ids = routeIds(r), i = ids.indexOf(at);
  return i < 0 ? ids : [...ids.slice(i + 1), ...ids.slice(0, i + 1)];
}

// the ways a route's every hop can be made: by road, rail, sea or air (plane range aside)
export function routeModes(r) {
  const ids = routeIds(r);
  if (ids.length < 2) return [];
  const pairs = ids.map((id, i) => [id, ids[(i + 1) % ids.length]]);
  const C = (id) => cityById[id];
  const ok = {
    truck: ([a, b]) => !!roadPath(a, b),
    train: ([a, b]) => !!railPath(a, b),
    boat: ([a, b]) => C(a).port && C(b).port && !!seaLane(a, b),
    plane: ([a, b]) => C(a).air && C(b).air,
  };
  return Object.keys(ok).filter((k) => pairs.every(ok[k]));
}

// can't vehicles like this run routes at all: escorts, superload carriers, and anything riding aboard another
const offRoutes = (v) => !!escortKind(v) || !!spec(v).superload || v.aboard != null;

// why this vehicle can't run this route, or null if it can: every hop round it, and the drive out
// to it from where it's parked
export function routeProblem(v, r) {
  if (offRoutes(v)) return spec(v).superload ? 'Only carries superloads' : v.aboard != null ? 'Riding aboard another vehicle' : 'Escorts only move with a convoy';
  if (r.line && !lineFits(v, r.line)) return `Only road vehicles that carry ${r.line === 'bus' ? 'passengers' : 'mail'} run a ${LINES[r.line].line.toLowerCase()}`;
  const ids = routeIds(r);
  if (ids.length < 2) return 'Needs at least 2 different stops';
  for (let i = 0; i < ids.length; i++) {
    const a = ids[i], b = ids[(i + 1) % ids.length];
    if (!leg(v, a, b)) return `Can’t get from ${cityById[a].name} to ${cityById[b].name}`;
  }
  if (v.city && !ids.includes(v.city) && !leg(v, v.city, ids[0])) return `Can’t get from ${cityById[v.city].name} to ${cityById[ids[0]].name}`;
  return null;
}

export const routeVehicles = (r) => game.vehicles.filter((v) => v.loop?.route === r.id);

// what's waiting to be dropped off at each town, by town id, for the map to show while you pick
// stops. For a route (or line) being edited: jobs waiting at its stops headed there (for a line,
// only its kind of job). For a trip being planned: what the vehicle has on board headed there.
export function dropCounts({ route = null, vehicle = null } = {}) {
  const out = {};
  if (vehicle) for (const j of vehicle.cargo) out[j.to] = (out[j.to] ?? 0) + 1;
  if (route) {
    const at = new Set(routeIds(route)), type = route.line ? LINES[route.line].type : null;
    for (const id of at) for (const j of game.jobs[id] ?? []) {
      if (j.to === id || j.escort || (type && j.type !== type)) continue;
      out[j.to] = (out[j.to] ?? 0) + 1;
    }
  }
  return out;
}

// ---------- route stats ----------

// running totals for a saved route: laps set off, fuel paid for them, what they earned, how full
// each leg left (fill summed over legs), and how long those laps took, in vehicle-ms of game time
// (summed over every vehicle on it, waiting for work included). A vehicle's lap belongs to the
// route it set off on (v.lapRoute, from v.lapAt), even if it's moved to another one partway round.
const newStats = () => ({ laps: 0, fuel: 0, earned: 0, fill: 0, legs: 0, time: 0 });
export const routeStats = (r) => (r.stats ??= newStats());
function lapStats(v) {
  const r = v.lapRoute != null ? routeById(v.lapRoute) : null;
  return r ? routeStats(r) : null;
}
// the lap a vehicle was on is over: count its time
function closeLap(v, at) {
  const st = lapStats(v);
  if (st && v.lapAt != null) st.time += Math.max(0, at - v.lapAt);
  delete v.lapRoute;
  delete v.lapAt;
}
// how full a vehicle on a route is setting off on this leg, out of everything it can hold
function noteFill(v) {
  const st = lapStats(v);
  if (!st) return;
  const cap = Object.values(capacity(v)).reduce((a, b) => a + b, 0);
  if (!cap) return;
  st.fill += Math.min(1, v.cargo.length / cap);
  st.legs++;
}

// what a route is worth, from its laps so far: fuel, earnings and profit per lap, profit per minute
// across the vehicles on it now, and how full it runs. Null until it has run a lap.
export function routeReport(r, now = gameNow()) {
  const st = r.stats;
  if (!st?.laps) return null;
  // the laps still going count for the time they've taken so far
  let time = st.time;
  for (const v of game.vehicles) if (v.lapRoute === r.id && v.lapAt != null) time += Math.max(0, now - v.lapAt);
  const profit = st.earned - st.fuel, mins = time / 60000;
  // per vehicle-minute, times the vehicles on it now (or one, with none left)
  const perMin = mins >= 0.5 ? (profit / mins) * Math.max(1, routeVehicles(r).length) : null;
  return {
    laps: st.laps,
    fuel: st.fuel / st.laps,
    earned: st.earned / st.laps,
    profit: profit / st.laps,
    perMin,
    lapTime: time / st.laps / 1000,
    full: st.legs ? st.fill / st.legs : null,
  };
}

// ---------- route maintenance ----------

// how worn (see wear) a vehicle on a route set to service itself gets before it goes in
const AUTO_SERVICE = WEAR.max / 2;

// what servicing a vehicle costs at a town: cheaper at a depot
const serviceCostAt = (v, id) => Math.ceil(spec(v).price * wear(v) * WEAR.service * (game.depots[id] ? DEPOT.service : 1));

// the depot to service a vehicle at, if getting there and back is cheaper all in than servicing it
// here: { id, stops }. Null if here is as good.
function serviceDepot(v) {
  const here = serviceCostAt(v, v.city);
  let best = null;
  for (const id in game.depots) {
    if (!game.depots[id] || id === v.city) continue;
    const stops = stopsTo(v, v.city, id);
    const legs = stops && planLegs(v, stops);
    if (!legs || legs.some((l) => !l)) continue;
    // there and about as far back again
    const total = serviceCostAt(v, id) + 2 * legs.reduce((a, l) => a + l.cost, 0);
    if (total < here && (!best || total < best.total)) best = { id, stops, total };
  }
  return best;
}

// a vehicle on a route that's due a service, parked at the end of a lap: off to a depot if that's
// cheaper (true: it's left, and gets serviced once it's there), or serviced here
function serviceStop(v, at) {
  if (!wear(v)) { delete v.loop.service; return false; }
  const d = serviceDepot(v);
  if (d) {
    const was = quiet; quiet = true;
    let ok;
    try { ok = dispatch(v, d.stops, { lap: at }); } finally { quiet = was; }
    if (ok) { toast(`${v.name} is heading to the depot at ${cityById[d.id].name} for a service`); return true; }
  }
  delete v.loop.service;
  service(v);
  return false;
}

export const depotFor = (v) => (v.city && wear(v) ? serviceDepot(v) : null);

// can this vehicle be sent in for a service by itself? Not while it's riding aboard another or
// moving with a convoy
export const canSendService = (v) => !!wear(v) && v.aboard == null && v.escorting == null;

// a vehicle off any route: drive to a depot for its service now (parked), or once its trip ends.
// v.serviceDue stays on until it's serviced, so it gets done when it pulls in at the depot.
export function sendToService(v) {
  if (v.loop) { requestService(v); return; }
  if (!canSendService(v)) return;
  if (v.trip) {
    if (v.serviceDue) { delete v.serviceDue; toast(`${v.name} won’t go in for a service`); return; }
    v.serviceDue = true;
    toast(`${v.name} will go in for a service when it stops`);
    return;
  }
  v.serviceDue = true;
  serviceOffRoute(v, null);
}

// a vehicle off any route due a service, parked (at is when it pulled in, or null for now): off to a
// depot if that's cheaper all in, or serviced here
function serviceOffRoute(v, at) {
  const d = serviceDepot(v);
  if (d) {
    const was = quiet; quiet = at != null;
    let ok;
    try { ok = dispatch(v, d.stops, at != null ? { lap: at } : {}); } finally { quiet = was; }
    if (ok) { toast(`${v.name} is heading to the depot at ${cityById[d.id].name} for a service`); return; }
  }
  delete v.serviceDue;
  service(v);
}

// send a vehicle on a route in for a service at the end of its lap (or now, if it's parked), or
// call that off again. Off a route, a parked vehicle is just serviced where it is.
export function requestService(v) {
  if (!v.loop) { service(v); return; }
  if (v.loop.service) { delete v.loop.service; toast(`${v.name} won’t go in for a service`); return; }
  if (!wear(v)) { toast(`${v.name} is running like new already`); return; }
  v.loop.service = true;
  if (v.city && !v.trip) delete v.loop.wait;
  else toast(`${v.name} will go in for a service at the end of this lap`);
}

// pause a route: its vehicles finish the lap they're on, then park at the end of it until it's resumed
export function setRoutePaused(r, paused) {
  r.paused = paused;
  const runners = routeVehicles(r);
  if (!paused) for (const v of runners) if (v.city && !v.trip) delete v.loop.wait;
  toast(paused ? `${r.name} is paused. ${runners.length ? 'Its vehicles park once they finish this lap.' : ''}` : `${r.name} is running again`);
}

export function setAutoService(r, on) { r.autoService = on; }

// vehicles on it pick this up at the start of their next lap (see runLoop)
export function setRouteBack(r, on) { r.back = on; }

export function resetRouteStats(r) {
  r.stats = newStats();
  const now = gameNow();
  for (const v of game.vehicles) if (v.lapRoute === r.id) v.lapAt = now;
}

export function createRoute() {
  if (!game.repeatRoutes) { toast('Build an HQ to unlock routes', 'bad'); return null; }
  let n = game.routes.length + 1;
  while (game.routes.some((r) => r.name === `Route ${n}`)) n++;
  const r = { id: game.nextId++, name: `Route ${n}`, stops: [] };
  game.routes.push(r);
  return game.routes[game.routes.length - 1];
}

export function deleteRoute(r) {
  for (const v of routeVehicles(r)) delete v.loop;
  game.routes = game.routes.filter((x) => x.id !== r.id);
  if (ui.routeEdit === r.id) ui.routeEdit = null;
}

export function renameRoute(r, name) {
  name = name.trim().slice(0, 24);
  if (name && name !== r.name) { r.name = name; delete r.autoName; }
}
// a line's color, picked from LINE_COLORS
export function setLineColor(r, hex) { r.color = hex; }

// no stop right after the same town. A last stop that's the same as the first is left in, so a
// route can be built up as A, B, A, C; routeIds skips it while it's last.
function tidyStops(r) {
  const out = [];
  for (const s of r.stops) {
    const prev = out[out.length - 1];
    if (prev?.city === s.city) { prev.fill ||= s.fill; prev.drop ||= s.drop; } else out.push(s);
  }
  r.stops = out;
}

// add a town to the end of a route, or take it off again if it's the last stop already
export function addRouteStop(r, id) {
  const last = r.stops[r.stops.length - 1];
  if (last?.city === id) { r.stops.pop(); return; }
  if (!isOpen(id)) { toast(`${cityById[id].name} is locked. Unlock it from its city panel.`, 'bad'); return; }
  if (cityById[id].anchor) { toast('Routes stop at towns, not anchorages', 'bad'); return; }
  // a line only stops where there's a bus stop (or post office), and is named after where it starts
  if (r.line && !game.buildings[r.line][id]) { toast(`Build a ${LINES[r.line].name.toLowerCase()} at ${cityById[id].name} first, from its town page`, 'bad'); return; }
  if (r.line && r.autoName && !r.stops.length) Object.assign(r, lineName(r.line, id));
  // a town on the route more than once does the same thing every time it's visited. Mail lines start
  // each new stop on transfer, so letters change vans wherever two lines meet (see relayStop).
  const same = r.stops.find((s) => s.city === id), hand = r.line === 'post';
  r.stops.push({ city: id, fill: same ? !!same.fill : hand, drop: same ? !!same.drop : hand });
}
export function removeRouteStop(r, i) { r.stops.splice(i, 1); tidyStops(r); }
export function moveRouteStop(r, i, d) {
  const k = i + d;
  if (k < 0 || k >= r.stops.length) return;
  [r.stops[i], r.stops[k]] = [r.stops[k], r.stops[i]];
  tidyStops(r);
}
// what a stop does with jobs headed off the route: nothing (stop: it only drops off and picks up
// jobs between stops on the route), take them on (fill), leave them for another route (drop), or
// both (transfer). It's set per town, so every visit to a town the route goes to more than once matches.
export const STOP_MODES = [
  ['stop', 'Stop', 'Drops off jobs that end here and picks up ones going to another stop on this route'],
  ['fill', 'Fill', 'Also picks up jobs headed off the route, for another route to carry on'],
  ['drop', 'Drop off', 'Also leaves jobs headed off the route here, for another route to carry on'],
  ['transfer', 'Transfer', 'Both: picks up and leaves jobs headed off the route'],
];
export const stopMode = (s) => (s.fill && s.drop ? 'transfer' : s.fill ? 'fill' : s.drop ? 'drop' : 'stop');
export function setStopMode(r, i, mode) {
  const id = r.stops[i].city;
  for (const s of r.stops) if (s.city === id) {
    s.fill = mode === 'fill' || mode === 'transfer';
    s.drop = mode === 'drop' || mode === 'transfer';
  }
}

// put a vehicle on a route. Parked, it sets off now (or waits at its stop for work); out on a
// trip or another loop, it switches over once it's back.
export function assignRoute(v, r) {
  if (!r.line && !game.repeatRoutes) { toast('Build an HQ to unlock routes', 'bad'); return false; }
  const why = routeProblem(v, r);
  if (why) { toast(`${v.name}: ${why}`, 'bad'); return false; }
  if (v.city && !v.trip) {
    closeLap(v, gameNow());
    v.loop = { route: r.id, stops: routeStops(r, v.city) };
    const was = quiet; quiet = true;
    try { runLoop(v, gameNow()); } finally { quiet = was; }
    if (!v.loop) { toast(`${v.name} couldn’t set off on ${r.name}. Check you have coins for fuel.`, 'bad'); return false; }
    toast(v.trip ? `${v.name} is running ${r.name}` : r.paused ? `${v.name} is on ${r.name}, parked at ${cityById[v.city].name} while it’s paused` : `${v.name} is on ${r.name}, waiting at ${cityById[v.city].name} for jobs`, 'good');
    return true;
  }
  const end = v.next?.length ? v.next[v.next.length - 1].to : v.trip?.to;
  if (!end) { toast(`${v.name} can’t be put on a route right now`, 'bad'); return false; }
  v.loop = { route: r.id, stops: routeStops(r, end) };
  toast(`${v.name} will start ${r.name} when it gets to ${cityById[end].name}`, 'good');
  return true;
}

// finish the lap it's on and then stop
export function stopRepeating(v) {
  if (!v.loop) return;
  delete v.loop;
  if (!v.trip) closeLap(v, gameNow());
  toast(v.trip ? `${v.name} will stop repeating at the end of this lap` : `${v.name} stopped repeating`);
}

// drop the rest of the route after the current leg, refunding fuel for legs not flown or driven
export function endRoute(v) {
  if (v.held) { delete v.held; if (!v.next?.length) { toast(`${v.name} will end its route at ${cityById[v.trip.to].name}`); return; } }
  if (!v.next?.length) return;
  const refund = v.next.reduce((s, l) => s + l.cost, 0);
  v.miles -= v.next.reduce((s, l) => s + l.len, 0);
  v.next = [];
  delete v.loop;
  game.coins += refund;
  books(v).fuel -= refund;
  const st = lapStats(v);
  if (st) st.fuel -= refund;
  toast(`${v.name} will stop at ${cityById[v.trip.to].name}. Refunded $${fmt(refund)}`);
}

// a vehicle parked partway along a route that stops at each town: set off for the next stop, or
// give up the rest of the route and stay here
export function continueRoute(v) {
  if (!v.held || !v.city || v.trip) return false;
  return dispatch(v, v.held.stops, { hold: true, escort: !!v.held.escort });
}
export function abandonRoute(v) {
  if (!v.held) return;
  if (v.trip) { endRoute(v); return; }
  delete v.held;
  toast(`${v.name} abandoned its route at ${cityById[v.city].name}`);
  if (v.serviceDue) serviceOffRoute(v, null);
}

function spend(price, level, label) {
  if (game.level < level) { toast(`${label} unlocks at level ${level}`, 'bad'); return false; }
  if (game.coins < price) { toast(`You need $${fmt(price)} for that`, 'bad'); return false; }
  game.coins -= price;
  return true;
}

export function buyPlane(model) {
  const c = cityById[game.selected], p = PLANES[model];
  if (!shopHere(c)) return;
  if (!canBase('plane', model, c)) { toast(`${c.name} has no airport${p.seaplane ? ' or port' : ''}. Pick another city first.`, 'bad'); return; }
  if (p.auto && !game.hqAuto) { toast(`A ${p.name} needs auto dispatch at your HQ`, 'bad'); return; }
  if (!spend(p.price, p.level, p.name)) return;
  const v = newVehicle(game, 'plane', model, c.id);
  game.vehicles.push(v);
  toast(`${v.name} is waiting at ${c.name}`, 'good');
  ui.tab = 'fleet';
  ui.focusVehicle = v.id;
}

export function buyBoat(model) {
  const c = cityById[game.selected], b = BOATS[model];
  if (!shopHere(c)) return;
  if (!canBase('boat', model, c)) { toast(b.harbor ? `${b.name} needs a port with a rail station` : `${c.name} has no port. Pick a port city first.`, 'bad'); return; }
  if (b.auto && !game.hqAuto) { toast(`A ${b.name} needs auto dispatch at your HQ`, 'bad'); return; }
  if (!spend(b.price, b.level, b.name)) return;
  const v = newVehicle(game, 'boat', model, c.id);
  game.vehicles.push(v);
  toast(b.maxCars ? `${v.name} is moored at ${c.name}. Hook up some barges.` : `${v.name} is moored at ${c.name}`, 'good');
  ui.tab = 'fleet';
  ui.focusVehicle = v.id;
}

export function buyTruck(model) {
  const c = cityById[game.selected], t = TRUCKS[model];
  if (!shopHere(c)) return;
  if (!canBase('truck', model, c)) { toast(`${c.name} has no roads. Pick a mainland town first.`, 'bad'); return; }
  if (t.auto && !game.hqAuto) { toast(`A ${t.name} needs auto dispatch at your HQ`, 'bad'); return; }
  if (!spend(t.price, t.level, t.name)) return;
  const v = newVehicle(game, 'truck', model, c.id, []);
  game.vehicles.push(v);
  toast(t.maxCars ? `${v.name} is at ${c.name}. Hook up a trailer.` : `${v.name} is parked at ${c.name}`, 'good');
  ui.tab = 'fleet';
  ui.focusVehicle = v.id;
}

export function buyEngine(model) {
  const c = cityById[game.selected], e = ENGINES[model];
  if (!shopHere(c)) return;
  if (!canBase('train', model, c)) { toast(e.maglev ? `${c.name} isn’t on a maglev line` : `${c.name} has no station. Pick a station city first.`, 'bad'); return; }
  if (e.auto && !game.hqAuto) { toast(`A ${e.name} needs auto dispatch at your HQ`, 'bad'); return; }
  if (!spend(e.price, e.level, e.name)) return;
  const v = newVehicle(game, 'train', model, c.id, []);
  game.vehicles.push(v);
  toast(e.maxCars ? `${v.name} is at ${c.name}. Add some cars to it.` : `${v.name} is at ${c.name}`, 'good');
  ui.tab = 'fleet';
  ui.focusVehicle = v.id;
}

export function addCar(v, type) {
  const car = tailSpecs(v)[type], e = spec(v), what = tailName(v);
  if (!v.city) return;
  if (v.cars.length >= e.maxCars) { toast(`${e.name} can pull ${e.maxCars} ${what}${e.maxCars > 1 ? 's' : ''} at most`, 'bad'); return; }
  if (e.freightOnly && car.holds === 'pax') { toast(`${e.name} only pulls freight cars`, 'bad'); return; }
  if (e.pulls && !e.pulls.includes(type)) { toast(`${e.name} only pulls ${e.pulls.map((k) => tailSpecs(v)[k].name.toLowerCase()).join(' and ')}s`, 'bad'); return; }
  if (!spend(car.price, car.level, car.name)) return;
  v.cars.push(type);
}

export function canRemoveCar(v, i) {
  if (!v.city) return false;
  const after = { ...v, cars: v.cars.filter((_, k) => k !== i) };
  const cap = capacity(after), u = used(v);
  return JOB_TYPES.every((t) => u[t] <= cap[t]);
}

export function removeCar(v, i) {
  if (!canRemoveCar(v, i)) { toast('Drop off what’s in that car first', 'bad'); return; }
  const [t] = v.cars.splice(i, 1);
  game.coins += Math.floor(tailSpecs(v)[t].price / 2);
}

// trains swap engines and trucks swap tractors, keeping what's hooked up behind. It takes a
// workshop: only parked at your HQ or a depot.
export const canRefit = (id) => !!id && (game.hq === id || !!game.depots[id]);
export function upgradeCost(v, model) {
  return SPECS[v.kind][model].price - Math.floor(spec(v).price / 2);
}

export function upgradeEngine(v, model) {
  const e = SPECS[v.kind][model];
  if (!v.city) return;
  if (!canRefit(v.city)) { toast(`Engines are only swapped at your HQ or a depot. ${cityById[v.city].name} has neither.`, 'bad'); return; }
  if (e.maglev && !onMaglev(v.city)) { toast(`${cityById[v.city].name} isn’t on a maglev line`, 'bad'); return; }
  if (e.freightOnly && v.cars.some((c) => tailSpecs(v)[c].holds === 'pax')) { toast(`${e.name} only pulls freight cars. Sell the passenger cars first.`, 'bad'); return; }
  if (e.pulls && v.cars.some((c) => !e.pulls.includes(c))) { toast(`${e.name} only pulls ${e.pulls.map((k) => tailSpecs(v)[k].name.toLowerCase()).join(' and ')}s. Sell the other ${tailName(v)}s first.`, 'bad'); return; }
  if (!spend(upgradeCost(v, model), e.level, e.name)) return;
  v.model = model;
  v.miles = 0;
  // a name you gave it stays
  const n = game.vehicles.filter((x) => x.model === model && x.id !== v.id).length + 1;
  if (!v.named) v.name = `${e.name} ${n}`;
  toast(`Swapped in a ${e.name}`, 'good');
}

// money in and out for a vehicle: profit, profit per game hour once it's been around a few
// minutes, and how much of what it cost (with its cars, trailers or barges) it has made back
export function finances(v, now = clock.now) {
  // read only: this runs while the page draws, and books are started in step()
  const b = v.books ?? { earned: 0, fuel: 0, since: now }, profit = b.earned - b.fuel, age = now - b.since;
  const cost = spec(v).price + (v.cars ?? []).reduce((s, c) => s + tailSpecs(v)[c].price, 0);
  return { ...b, profit, perHour: age > 3 * 60 * 1000 ? profit / (age / 3.6e6) : null, paidBack: profit / cost };
}

// give a vehicle a name of your own; blank goes back to its model's name
export function renameVehicle(v, name) {
  name = name.trim().slice(0, 24);
  if (name) { v.name = name; v.named = true; return; }
  const n = game.vehicles.filter((x) => x.model === v.model && x.id <= v.id).length;
  v.name = `${spec(v).name} ${n}`;
  delete v.named;
}

export function serviceCost(v) {
  return Math.ceil(spec(v).price * wear(v) * WEAR.service * (game.depots[v.city] ? DEPOT.service : 1));
}

// a parked vehicle gets back to burning fuel like new
export function service(v) {
  if (!v.city || !wear(v)) return;
  const cost = serviceCost(v);
  if (game.coins < cost) { toast(`You need $${fmt(cost)} for that`, 'bad'); return; }
  game.coins -= cost;
  v.miles = 0;
  delete v.serviceDue;
  if (v.loop) delete v.loop.service;
  toast(`${v.name} is serviced and running like new`, 'good');
}

export function sellValue(v) {
  const base = Math.floor(spec(v).price / 2);
  return v.cars ? base + v.cars.reduce((s, c) => s + Math.floor(tailSpecs(v)[c].price / 2), 0) : base;
}

export function sellVehicle(v) {
  if (!v.city || v.cargo.length || aboard(v).length || game.vehicles.length <= 1) return;
  game.coins += sellValue(v);
  game.vehicles.splice(game.vehicles.findIndex((x) => x.id === v.id), 1);
  if (ui.activeVehicle === v.id) ui.activeVehicle = null;
  toast(`Sold ${v.name}`);
}

// ---------- carrying vehicles: trucks on car ferries and cargo planes, planes on carriers ----------

// vehicles riding on this ferry, plane or carrier
export function aboard(f) { return game.vehicles.filter((t) => t.aboard === f.id); }
export function carrierOf(t) { return t.aboard != null ? game.vehicles.find((f) => f.id === t.aboard) : null; }
// what kind of vehicle rides on this one's deck
export function deckFor(f) { return spec(f).deckFor ?? 'truck'; }
// how much deck a truck (trailers and all) or a plane takes up
export function deckSize(t) {
  if (t.kind === 'plane') return PLANES[t.model].deckSpace ?? 0;
  return TRUCKS[t.model].deck + t.cars.reduce((s, c) => s + TRAILERS[c].deck, 0);
}
// is it the right kind, and small enough, to come aboard at all?
export function fitsAboard(f, t) {
  if (t.kind !== deckFor(f) || t.cargo.some((j) => j.escort)) return false;
  return t.kind === 'plane' ? !!PLANES[t.model].deckSpace : !TRUCKS[t.model].noFerry;
}
export function deckUsed(f) { return aboard(f).reduce((s, t) => s + deckSize(t), 0); }
// truck spaces on a car ferry or cargo plane (a truck's own deck is the room it takes up)
export function deckRoom(f) { return f.kind === 'truck' ? 0 : spec(f).deck ?? 0; }
export function canBoard(f, t) {
  return !!f.city && t.city === f.city && fitsAboard(f, t) && deckUsed(f) + deckSize(t) <= deckRoom(f);
}

export function driveOn(f, t) {
  if (t.cargo.some((j) => j.escort)) { toast('A superload only goes by road, with its convoy', 'bad'); return; }
  if (!fitsAboard(f, t)) { toast(t.kind === 'plane' ? `A ${PLANES[t.model].name} is too big for a carrier` : `A ${TRUCKS[t.model].name} is too long to carry`, 'bad'); return; }
  if (!canBoard(f, t)) { toast(`No room for ${t.name} on the deck`, 'bad'); return; }
  t.aboard = f.id;
  t.city = null;
  delete t.loop;
  delete t.held;
  if (ui.activeVehicle === t.id) ui.activeVehicle = f.id;
}

// a truck drives off (or a plane takes off) wherever its carrier is parked, dropping off anything it has for this town
export function driveOff(f, t) {
  if (!f.city || t.aboard !== f.id) return;
  delete t.aboard;
  t.city = f.city;
  const { n, total } = dropOff(t, f.city, gameNow(), f.kind);
  if (n) toast(`${t.name} delivered ${n} at ${cityById[f.city].name}. +$${fmt(total)}`, 'good');
}

export function resetGame() {
  if (!confirm('Start a new game? Your current progress will be gone.')) return;
  const g = fresh();
  for (const k of Object.keys(game)) delete game[k];
  Object.assign(game, g);
  relink();
  skew = 0;
  dev.speed = 1;
  Object.assign(ui, { tab: 'city', sheetOpen: true, activeVehicle: null, picking: false, plan: [], repeat: false, relay: false, sendJob: null, focusVehicle: null, routeEdit: null, shopModel: null, hqPage: false, follow: null, track: null, focus: { x: cityById[g.selected].x, y: cityById[g.selected].y, t: Date.now() } });
  save();
}

// ---------- dev mode: for trying things out ----------

export function setDev(on) {
  dev.on = on;
  if (!on) { dev.speed = 1; if (ui.tab === 'dev') ui.tab = 'city'; }
  try { localStorage.setItem(KEY + '-dev', on ? '1' : '0'); } catch {}
}

export function devCoins(n) { game.coins += n; }

// jump the sky half a day on, without moving anything else
export function devSkipHalfDay() { game.dayShift = ((game.dayShift ?? 0) + DAY_LEN / 2) % DAY_LEN; }

export function devMaxLevel() {
  game.level = LEVELS.length;
  game.xp = Math.max(game.xp, LEVELS[LEVELS.length - 1]);
  toast(`Level ${game.level}. Everything in the shop is unlocked.`, 'level');
}

// a free vehicle of any model at the selected city, if it has the right station, airport, port or roads
export function devSpawn(kind, model) {
  const c = cityById[game.selected];
  if (!shopHere(c)) return;
  if (!canBase(kind, model, c)) { toast(`${SPECS[kind][model].name} can’t be based at ${c.name}`, 'bad'); return; }
  const s = SPECS[kind][model];
  const mix = kind === 'truck' ? s.pulls ?? ['van', 'dump', 'tank'] : kind === 'boat' ? ['deck', 'hopper', 'tank'] : s.pulls ?? (s.freightOnly ? ['box', 'tank', 'hopper'] : ['pax', 'box', 'tank', 'hopper']);
  const v = newVehicle(game, kind, model, c.id, s.maxCars ? Array(s.maxCars).fill(0).map((_, i) => mix[i % mix.length]) : undefined);
  game.vehicles.push(v);
  toast(`${v.name} added at ${c.name}`, 'good');
}

// one tick of the game, as the page runs every 250ms: for the simulator (sim/engine.mjs), which
// moves the clock on itself
export function simStep() {
  clock.now = gameNow();
  step();
}
// the player closing the game (or switching tabs) and coming back, as the page's visibility events do
export function simAway(on) {
  if (on) goAway(); else comeBack();
}

// jump every trip to the end of its current leg
export function devFinishLegs() {
  const now = gameNow();
  for (const v of game.vehicles) if (v.trip) v.trip.startAt = now - v.trip.dur;
  step();
}

// a superload offer on the board (that one, or any), starting at the selected town if it can, in
// place of any already there
export function devSuperload(load = null) {
  const c = cityById[game.selected], now = gameNow();
  const o = makeSuperload(now, { from: isOpen(c.id) ? c.id : null, any: true, load }) ?? makeSuperload(now, { any: true, load });
  if (!o) { toast(`No two open towns that ${load ? `a ${load.name.toLowerCase()} can go` : 'a superload can go'} between. Unlock some first.`, 'bad'); return; }
  game.contracts.offers = [...game.contracts.offers.filter((x) => !x.super || byOf(x) !== o.by), o];
  toast(`Superload on offer: ${contractText(o)}`, 'good');
}

// break down a moving truck, train or boat right where it is: the one being followed, or any
export function devBreakdown() {
  const now = gameNow(), can = (v) => v.trip && !v.broken && v.trip.rescue == null && rescueNeeds(v);
  const v = game.vehicles.find((x) => x.id === ui.track && can(x)) ?? game.vehicles.find(can);
  if (!v) { toast('Nothing on the move that can break down. Send a truck, train or boat somewhere.', 'bad'); return; }
  v.trip.breakAt = { at: Math.min(0.98, tripProgress(v.trip, now) + 0.001), need: rescueNeeds(v) };
}
// a celebrity waiting at the selected town
export function devCeleb() {
  const j = isOpen(game.selected) && makeCeleb(game.selected);
  if (!j) { toast('No celebrity can go anywhere from here', 'bad'); return; }
  game.jobs[game.selected].push(j);
  toast(`${j.celeb} is waiting at ${cityById[game.selected].name}`, 'good');
}

// every megaproject under way gets all it needs and is built
export function devFinishProjects() {
  const now = gameNow();
  let n = 0;
  for (const p of PROJECTS) {
    const s = game.projects[p.id];
    if (!s || s.built) continue;
    s.got = { ...p.needs };
    s.supers = p.supers?.length ?? 0;
    for (const t in game.jobs) game.jobs[t] = game.jobs[t].filter((j) => j.project !== p.id);
    for (const v of game.vehicles) v.cargo = v.cargo.filter((j) => j.project !== p.id);
    if (p.launch) s.launchAt = now + 5000;
    n++;
  }
  finishProjects();
  if (!n) toast('No megaprojects under way. Start one from a town page or the Upgrades tab.', 'bad');
}

// a spell of weather over the selected town, or a fresh car on the used lot
export function devWeather(kind) {
  if (!makeWeather(gameNow(), kind, game.selected)) toast('No weather can go there', 'bad');
}
export function devUsedLot() {
  game.usedLot = makeUsed(gameNow());
  if (!game.usedLot) toast('Nothing on the used lot: there are no models a level or two ahead that can be based in an open town', 'bad');
}

export function devFillJobs() {
  if (!isOpen(game.selected) || cityById[game.selected].anchor) { toast('Pick an unlocked town first', 'bad'); return; }
  for (let i = 0; i < 6; i++) addJob(game.selected);
}

export function devUnlockAll() {
  for (const c of CITIES) if (!isOpen(c.id)) { game.unlocked[c.id] = true; for (let i = 0; i < 4; i++) addJob(c.id); }
  reachCache.clear();
  toast('Every town is unlocked', 'good');
}

// ---------- the problems inbox ----------

// things across the company that want a look, rebuilt every couple of seconds (see step): broken
// down vehicles, contracts running out of time, routes losing money, towns full of jobs or with
// jobs nothing you own can carry, worn out vehicles, and ones sitting idle or stopped partway along
// a route. Each has a key, so one dismissed stays hidden until it clears up and comes back.
// sev: 'bad', 'warn' or 'info'. go: where tapping it takes you. act: a one tap fix, if there is one.
export const INBOX = { every: 2000, idle: 60 * 1000, held: 30 * 1000, contractLeft: 0.25, routeLaps: 2 };
export const inbox = $state({ items: [], dismissed: {} });
let scannedAt = 0;

// could anything in the fleet take this job from where it waits to where it's headed?
function shippable(j, at, fleet) {
  if (j.escort) return true; // superloads come with their own carriers and escorts
  const A = cityById[at], B = cityById[j.to];
  return fleet.some((v) => {
    const s = spec(v);
    if (!capacity(v)[j.type] || (j.celeb && !s.celebrity) || s.superload) return false;
    if (!canBase(v.kind, v.model, A) || !canBase(v.kind, v.model, B)) return false;
    if (v.kind === 'truck' && !s.amphibious) return !!roadPath(at, j.to);
    if (v.kind === 'train') return !!railPath(at, j.to, !!s.maglev);
    return true;
  });
}

function scanProblems(now) {
  const out = [], add = (p) => out.push(p);
  const name = (id) => cityById[id].name;
  for (const v of game.vehicles) {
    if (v.broken) add({ key: `broken:${v.id}`, sev: 'bad', icon: 'alert', title: `${v.name} broke down`, text: v.broken.fixAt ? 'The roadside service is on its way' : 'Send help or call the roadside service', go: { tab: 'fleet', vehicle: v.id } });
  }
  for (const inc of game.rescues ?? []) {
    const k = RESCUE.kinds[inc.kind], st = rescueStatus(inc);
    add({ key: `rescue:${inc.id}`, sev: 'bad', icon: 'alert', title: `${k.name} at ${name(inc.city)}`, text: `${st.missing.length ? `Needs ${rolesText(st.missing)}` : 'Help is on the way'}, ${fmtTime((inc.until - now) / 1000)} left. Pays $${fmt(k.pay)}`, go: { tab: 'city', city: inc.city }, ...(st.missing.length && { act: { label: 'Send help', kind: 'rescue', id: inc.id } }) });
  }
  for (const c of game.contracts.active) {
    if (c.until == null || !c.time || c.done >= c.n) continue;
    const left = c.until - now;
    if (left > 0 && left < c.time * INBOX.contractLeft) add({ key: `contract:${c.id}`, sev: 'bad', icon: 'contracts', title: 'Contract running out of time', text: `${c.done} of ${contractText(c)}, ${fmtTime(left / 1000)} left`, go: { tab: 'contracts' } });
  }
  for (const r of game.routes) {
    const rep = routeReport(r, now);
    if (rep && rep.laps >= INBOX.routeLaps && rep.profit < 0 && routeVehicles(r).length) add({ key: `route:${r.id}`, sev: 'bad', icon: 'routes', title: `${r.name} is losing money`, text: `−$${fmt(Math.round(-rep.profit))} a lap over ${rep.laps} laps`, go: { tab: 'routes', route: r.id } });
  }
  const fleet = game.vehicles, full = [];
  for (const c of CITIES) {
    if (!isOpen(c.id) || c.anchor) continue;
    const list = game.jobs[c.id] ?? [];
    if (ownJobs(c.id) >= jobCap(c.id)) full.push(c);
    const stuck = {};
    for (const j of list) if (!shippable(j, c.id, fleet)) stuck[j.type] = (stuck[j.type] ?? 0) + 1;
    const types = Object.keys(stuck);
    if (types.length) {
      const n = types.reduce((s, t) => s + stuck[t], 0);
      add({ key: `stuck:${c.id}:${types.sort().join(',')}`, sev: 'warn', icon: types[0], title: `${n} job${n > 1 ? 's' : ''} at ${c.name} nothing can carry`, text: `${types.map((t) => `${stuck[t]} ${TYPE_LABEL[t].toLowerCase()}`).join(', ')}. Buy a vehicle that can, or let them go`, go: { tab: 'city', city: c.id } });
    }
  }
  // full towns turn up no new jobs. Lots of them at once make one item, going to the one with the most waiting
  const waiting = (c) => game.jobs[c.id].length;
  if (full.length >= 3) {
    full.sort((a, b) => waiting(b) - waiting(a));
    add({ key: `full:${full.map((c) => c.id).sort().join(',')}`, sev: 'warn', icon: 'town', title: `${full.length} towns are full of jobs`, text: `${full.slice(0, 3).map((c) => c.name).join(', ')}${full.length > 3 ? ` and ${full.length - 3} more` : ''}. No new jobs turn up there until some are picked up`, go: { tab: 'city', city: full[0].id } });
  } else for (const c of full) add({ key: `full:${c.id}`, sev: 'warn', icon: 'town', title: `${c.name} is full of jobs`, text: `${waiting(c)} waiting. No new ones turn up until some are picked up`, go: { tab: 'city', city: c.id } });
  for (const v of game.vehicles) {
    if (v.broken || escortKind(v) || wear(v) < WEAR.max || v.serviceDue || v.loop?.service) continue;
    add({ key: `worn:${v.id}`, sev: 'warn', icon: 'wrench', title: `${v.name} is worn out`, text: `Burning ${Math.round(WEAR.max * 100)}% more fuel and breaking down more`, go: { tab: 'fleet', vehicle: v.id }, ...(canSendService(v) && { act: { label: v.city ? 'Service' : 'Service later', kind: 'service', id: v.id } }) });
  }
  for (const v of game.vehicles) {
    if (!v.held || !v.city || v.idleAt == null || now - v.idleAt < INBOX.held) continue;
    add({ key: `held:${v.id}`, sev: 'info', icon: 'pause', title: `${v.name} is waiting at ${name(v.city)}`, text: `Stopped on its route. Next ${name(v.held.stops[0])}`, go: { tab: 'city', city: v.city, load: v.id }, act: { label: 'Continue', kind: 'continue', id: v.id } });
  }
  // one stopped on a route has its own problem above
  const idle = game.vehicles.filter((v) => isIdle(v) && !v.held && v.idleAt != null && now - v.idleAt >= INBOX.idle);
  if (idle.length >= 3) add({ key: `idle:${idle.map((v) => v.id).sort().join(',')}`, sev: 'info', icon: 'clock', title: `${idle.length} vehicles sitting idle`, text: idle.slice(0, 3).map((v) => v.name).join(', ') + (idle.length > 3 ? ` and ${idle.length - 3} more` : ''), go: { tab: 'fleet', status: 'idle' }, act: { label: 'Send all', kind: 'sendAll' } });
  else for (const v of idle) add({ key: `idle:${v.id}`, sev: 'info', icon: 'clock', title: `${v.name} is idle`, text: `Parked at ${name(v.city)} for ${fmtTime((now - v.idleAt) / 1000)}`, go: { tab: 'fleet', vehicle: v.id }, act: { label: 'Quick send', kind: 'send', id: v.id } });
  // a dismissed problem comes back once it's cleared up and turned up again
  const keys = new Set(out.map((p) => p.key));
  for (const k in inbox.dismissed) if (!keys.has(k)) delete inbox.dismissed[k];
  inbox.items = out;
}

// how long each vehicle has been sitting parked with nothing to do (or stopped on a route), and
// every so often, what's in the inbox
function tickInbox(now) {
  for (const v of game.vehicles) {
    if (isIdle(v)) v.idleAt ??= now;
    else if (v.idleAt != null) delete v.idleAt;
  }
  if (now - scannedAt < INBOX.every && now >= scannedAt) return;
  scannedAt = now;
  scanProblems(now);
}

export const openProblems = () => inbox.items.filter((p) => !inbox.dismissed[p.key]);
export function dismissProblem(p) { inbox.dismissed[p.key] = true; }

// tapping a problem: over to the vehicle, town, route or tab it's about
export function goToProblem(p) {
  const g = p.go;
  if (g.city) {
    selectCity(g.city, true);
    if (g.load) openLoad(game.vehicles.find((v) => v.id === g.load));
  }
  if (g.vehicle != null) ui.focusVehicle = g.vehicle;
  if (g.route != null) ui.routeEdit = g.route;
  if (g.status) { ui.focusVehicle = null; ui.fleetFind = ''; ui.fleetKind = null; ui.fleetStatus = g.status; }
  ui.tab = g.tab;
  ui.sheetOpen = true;
}

// its one tap fix; the list catches up on the next scan, or straight away here
export function fixProblem(p) {
  const v = p.act.id != null ? game.vehicles.find((x) => x.id === p.act.id) : null;
  if (p.act.kind === 'sendAll') quickSendAll();
  else if (p.act.kind === 'rescue') { const inc = game.rescues.find((r) => r.id === p.act.id); if (inc) sendRescue(inc); }
  else if (!v) return;
  else if (p.act.kind === 'send') { if (!quickSend(v)) toast(`Nothing at ${cityById[v.city].name} that ${v.name} can take`); }
  else if (p.act.kind === 'continue') continueRoute(v);
  else if (p.act.kind === 'service') sendToService(v);
  scanProblems(gameNow());
}
