// The game (loaded by boot.ts once the player is let in): stream the S2 cells around the camera and fly over them.
//
// URL: /?[graph=1][&radius=<m>][&planes=0][&time=<ISO>][&timescale=<n>][&sun=fixed]#lat,lon,alt,yaw,pitch
//   hash: the camera (without it, a default view of Denver); graph=1: the road
//   graph overlay (toggle with G); radius: fixed load radius instead of the
//   horizon; planes=0: no live air traffic; time, timescale: the game's clock
//   (default the real clock ×60 since 1970: an hour a minute, the same for everyone; a promo's at its time, real speed);
//   collapse=grid&since=<90m|6h|2d|3w>: that long after the grid went down (collapse.ts), or &in=<…>: it goes down
//   that far ahead (90m: a minute and a half of play); sun=fixed:
//   the old fixed sun; promo=<scene>: a sign-in background's staged shot (promo.ts);
//   showroom[=<paint>|paints]: every car body in a row ahead of the camera, or in all its paints (showroom.ts); pick=1: the place picker
//   (place-picker.ts), forgetting the remembered place; fightback=1: every driver whose car they take is armed and
//   stands their ground; armed=1: on foot, a loaded 9mm pistol and 300blk folder (and two spare magazines each) from the start; cash=<n>: $n on Vonmo;
//   job=cash|boost|piece: someone near hails them with that job at once (on foot); job=heist: a heist from the start (its
//   meet the nearest place, its target a bank near); job=pickup: a pickup from the start (at an airfield or port near); job=unload: at a port.
//   The URL describes the whole view.
//
// Three tiers of ground from the Rust generator (/ground/<token>/…): far tiles
// (S2 level 7, ~70 km: terrain, land cover, lakes) out to the horizon (up to
// MAX_RADIUS), coarse tiles (level 10, ~9 km: streets, water, airports, coarse
// terrain) out to COARSE_DISTANCE, with their buildings as massing (blocks and
// towers), and fine cells (level 13, ~1.1 km: everything)
// within FINE_DISTANCE of the camera, with their roads, buildings, points of
// interest and terrain from the same generator (/ground/<token>/<table>.arrow;
// a cell missing any, 404, is bare ground). Only what's in view loads: far tiles first, then coarse tiles, then
// fine cells, each nearest first. Each tier covers the coarser ground under it
// (stencil),
// and hide the massing in them (each massing shape knows its fine cell), so a
// coarse tile shows wherever its fine cells haven't loaded.
//
// Frames are rendered only while something changes: a held key or mouse
// movement starts the loop, and it stops (and writes the pose to the URL) once
// input goes idle. A cell arriving renders one frame.
//
// window.viewer exposes status and a pixel probe so headless tests can check
// what was drawn without decoding screenshots.

import {
  AIRCRAFT_KINDS, AIRCRAFT_PALETTE, aircraftMeshes, TAIL_COLORS, personMesh, pistolMesh, placeVagrants, playerMesh, rifleCarryMesh, rifleMesh, slingMesh, vagrantMesh, womanMesh, buildingMesh, DOOR, furnish, interiorMesh, layoutFor, POI_CATEGORIES, PROPS, PROPS_PALETTE, propMeshes, shopUnits, type Doors,
  type Furniture, type Layout, type Staff, type Units, businessSigns, wallGrid, type WallGrid, cellLevel, cellOutline, ecefToGeodetic, ecefToLocal, localToEcef, surface, surfaceHeight, surfaceTriangle, type Surface, enuUnprojection, geodeticToEcef, streetSigns, streetLamps, withHome, type Prop, LAMP_HEIGHT, CAR_PAINTS, pickupModel, doorLights, buildingGlows, GLOW_STRIDE, priorityBuildings, ROAD_CLASSES, builtArea, buildingBeacons, massingBeacons, CELL_LEVEL, placeVehicles, VEHICLE_MODELS, CAR_PALETTE, CAR_PALETTE_SIZE, carFineMeshes, carMeshes, bodyOf, CELL_TABLES, cellFromArrow, cellFrame, cellFromLatLon, cellsWithin, cellToken, flatTerrain,
  frameToFrame, groundFromArrow, growTrees, treeStand, horizonDistance, landCoverFromArrow, moonAt, sunAt, brightStars, siderealAngle, roadLineMesh, terrainHeightAt,
  ACTIONS, CAR_MODEL_COUNT, enuFrame, LIGHTS, officerMesh, SCATTER, scatterPart, type Buildings, type CellGround, type Pois, type CellFiles, type CellId, type RoadGraph, type CellTerrain, type Frame as CellFrame, type StreetSigns, type Vec3,
  GATEWAY, gatewayAround, gatewaysFromArrow, type Gateways, CARGO_PALETTE, cargoMeshes, CONTAINER, CRATE, CRATE_MODEL,
} from "@game/world";
import { cratePose, doorway, yardContainers, type Yard } from "./yard.ts";
import { forward, fromYawPitch, MIN_ALTITUDE, NEAR, up, viewProjection, yawPitch } from "./camera.ts";
import { Drive } from "./drive.ts";
import type { LoadedWorld } from "./local-world.ts";
import { ENTER, OnFoot } from "./on-foot.ts";
import { FIRE, Pursuit, SIGHT } from "./pursuit.ts";
import { ALERT, HEARTS, Phone } from "./phone.ts";
import { placeBubbles, prepare, say, seedOf, think, type Anchor, type Voice } from "./speech.ts";
import { hear, warm } from "./voice.ts";
import { engineSounds } from "./engines.ts";
import { Menu } from "./menu.ts";
import { DevPanel } from "./dev.ts";
import { GUN_KINDS, nearestPlace, placeAround, searchBusinesses } from "./business-search.ts";
import { Shop } from "./shop.ts";
import { alongLine, findRoute, routeLine, turns, type Route } from "./route.ts";
import { AirTraffic, emptyAircraftInstances, emptyContrails } from "./air-traffic.ts";
import { createContrailLayer } from "./contrail-layer.ts";
import { lightAt, MOON_DEG, MOON_DISC, type Light } from "./light.ts";
import { createShadows } from "./shadow.ts";
import { createSunLayer, type Body } from "./sun-layer.ts";
import { createStarsLayer } from "./stars-layer.ts";
import { createNods } from "./nods.ts";
import { createLamplight, LIGHT, SKY_FADE } from "./lamplight.ts";
import { parkNear, pickHome } from "./home.ts";
import { tankOf } from "./fuel.ts";
import { EXIT_REACH, fill, GALLON, HIGHWAY_REACH, pumps } from "./fuel-stop.ts";
import { emptyPantry, GROCERIES, GROCERY_KINDS, NUTRIENTS, nudge, shares, shelves, stock, storeOpen, type Grocery, type Pantry } from "./grocery.ts";
import { indoors } from "./indoors.ts";
import { AT, CAMPING_PACK, ENVELOPE, IN_SAFE, inArms, leftInHouse, stageSupplies, SUPPLIES, WATERBOB, type Supplies } from "./supplies.ts";
import { beamOf, click, createFlashlight, drain, HL_X, type Flashlight } from "./flashlight.ts";
import { collapseFrom, dayOf, gridOn, OUTAGE_ALERT } from "./collapse.ts";
import { createBeaconsLayer } from "./beacons-layer.ts";
import { createSkyLayer } from "./sky-layer.ts";
import { NO_CLOUDS, Weather } from "./weather.ts";
import { createCarModels, createCarRenderer, type CarInstances, type CarRenderer } from "./car-layer.ts";
import {
  BODY, buy, calling, canDeliver, COOL, createInventory, CRIMES, createWanted, drop, give, GUN_GOODS, HEIST, heistCut, heistJob, heistTake,
  BODY_SPECS, carry, has, heldGun, ITEMS, KIT, type KitKind, longGun, lootCar, meetLine, nextBig, offerJob, OWNER, owned, payout, PICKUP_TRUCK, pickupJob, report, unloadJob, Rng, stepWanted, suppressed,
  drawStation, RADIO_OFF,
  type Crime, type Good, type Have, type Job, type JobKind,
} from "@game/sim";
import { glassBreak, gunshot, listen, sirens, thwack } from "./audio.ts";
import { Radio } from "./radio.ts";
import { createPartsRenderer, emptyParts, PART_COUNT, partMids } from "./parts-layer.ts";
import { createEffectsLayer, Effects } from "./effects-layer.ts";
import { Instruments, type HandData, type Waypoint } from "./instruments.ts";
import { PeopleView } from "./people-view.ts";
import { VagrantView, type RoamCell } from "./vagrant-view.ts";
import { createPersonRenderer, lookFor, peoplePalette, PERSON_STRIDE, PLAYER_LOOK, POSE, type PersonInstances } from "./person-layer.ts";
import { Promo, SCENES } from "./promo.ts";
import { Showroom } from "./showroom.ts";
import { createFlatLayer, type FlatLayer, type FlatMesh } from "./flat-layer.ts";
import { formatGlobeHash, localCamera, parseGlobeHash, stepGlobe, viewFrame, type GlobeCamera } from "./globe-camera.ts";
import { attachInput, isIdle } from "./input.ts";
import { forgetPlace, lastPlace, pickPlace, rememberPlace } from "./place-picker.ts";
import { attachPlaceSearch } from "./place-search.ts";
import { businessSignBoxes, carriedSignBoxes, carriedSignPoints, createSignLayer, droppedSignBoxes, streetSignBoxes, swingCarried, type SignLayer, type TextBox } from "./sign-layer.ts";
import { createSolidLayer, type SolidLayer } from "./solid-layer.ts";
import { createTreeLayer, LEAF_DISTANCE, type TreeLayer } from "./tree-layer.ts";
import { frustumPlanes, sphereVisible } from "./frustum.ts";
import { CellStreamer } from "./streaming.ts";
import { CAR_HALF, emptyInstances, NEAR_STRIDE, TrafficView, type TrafficCell } from "./traffic-view.ts";
import { createPaint } from "./paint.ts";
import {
  BUILDING_COLORS_RGB, BUILDING_WINDOWS, GROUND, PAINTS, CLASS_COLORS_RGB, fogRange, INTERIOR_COLORS, MASSING, SUN, UNIT_COLOR,
  terrainStyle,
} from "./style.ts";

export interface ViewerStatus {
  state: "loading" | "ready" | "error";
  error?: string;
  cells: { ready: number; loading: number; queued: number; failed: number; missing: number; coarse: number; drawn: number };
  radius: number;
  nodes: number;
  edges: number;
  surfaceTriangles: number;
  buildings: number;
  buildingTriangles: number;
  carModels: number;      // vehicle models loaded (0 until they are)
  cars: number;           // cars in the simulation
  carTriangles: number;   // drawn last frame
  /** Triangles drawn last frame, by what: ground (every tier), fine cells' buildings, coarse massing, cars. */
  drawn: { ground: number; buildings: number; trees: number; massing: number; cars: number };
  simTime: number;        // s of traffic simulated
  aircraft: number;       // live aircraft known (drawn wherever they are)
  people: number;         // pedestrians in the simulation
  graphOverlay: boolean;
  paint: boolean;         // the watercolour look (P)
  frames: number;
  /** Render now and read the RGB at a CSS pixel (origin top left). */
  pixel?: (x: number, y: number) => [number, number, number];
}

declare global {
  interface Window { viewer: ViewerStatus }
}

/** Nothing loads beyond this, m: the far tier out to well past the Front Range seen from Denver. */
const MAX_RADIUS = 150_000;
/** The watercolour look is on unless ?paint=0. ?paint=lines, ?paint=pool or ?paint=raw (the frame unpainted, its meadow still on): one part of the watercolour look on its own (paint.ts), to see what draws what. */
const PAINT_SHOW: Record<string, number> = { lines: 1, pool: 2, raw: 3, rays: 4 };
/** The coarse tier's S2 level (as cellgen's COARSE_LEVEL): ground and massing, drawn where fine cells aren't. */
const COARSE_LEVEL = 10;
/** Coarse tiles load within this distance (m) of the camera; the far tier beyond. */
const COARSE_DISTANCE = 25_000;
/** The far tier's S2 level (as cellgen's FAR_LEVEL): terrain, land cover and lakes, drawn where coarse tiles aren't. */
const FAR_LEVEL = 7;
/** How high, m above the ground under the camera, the horizon is worth loading for: Colorado's mountains. */
const MOUNTAINS = 3000;
/** Fine cells load within this straight-line distance (m) of the camera, so none load from high up. */
const FINE_DISTANCE = 3000;
/** Room for the terrain's relief around a cell's bounding sphere when deciding if it's in view, m. */
const RELIEF = 3000;
/** Cells stay loaded out to this multiple of the load radius, so the edge doesn't thrash. */
const KEEP_FACTOR = 1.3;
/** The load radius moves in steps of this (m), so climbing doesn't recompute the wanted cells every frame. */
const RADIUS_STEP = 500;
const MAX_DT = 0.1;  // s; a stalled tab must not teleport the camera
/** Real seconds in a game hour (San Andreas' pace: a day in 24 minutes). */
const GAME_HOUR_S = 60;
/** The light's lowest height (its direction's up): under the horizon in twilight, it's held here (none direct then). */
const LOW_LIGHT = 0.02;
/** Street lamps' posts are drawn this near (m); past it, their glowing heads alone. */
const POST_DISTANCE = 400;
/** The HUD's chevron over where they're going (a home's door): this high over the ground in front of it (m). */
const WAYPOINT_ABOVE = 2;
/** Within this far of the spot in front of their door (m), on foot, they've found it. */
const AT_DOOR = 2;
/** A rifleman's load: this many magazines, one in the rifle and the rest on his plate carrier (7 × 30 = 210 rounds). */
const RIFLEMAN_MAGS = 7;
/** A weapon light's beam, as a share of the handheld's on high (lamplight.ts BEAMS): a little shorter. */
const WML_BEAM = 0.8;
/** The pack's line lists this many of its things, then how many more. */
const PACK_SHOWN = 6;
/** Hours after day 0 the law still stands (people call 911 on a man with a gun); s between such calls at most. */
const LAW_HOURS = 24, GUN_CALL_EVERY = 30;
/** Hours after the grid goes down that the water tower keeps the pressure up (a placeholder for its own clock). */
const PRESSURE_HOURS = 12;
/**
 * A gas stop: within `near` m of the station, at under `still` km/h, `settle` s, he's at the pumps; past `leave` m,
 * he's left the line; turned away (no money), `retry` s before he's served again; after `flops` dark stations, he's
 * sent to one that's running.
 */
const FUEL_STOP = { near: 40, still: 2, settle: 1, leave: 80, retry: 20, flops: 2 };
/**
 * The prepper's inner monologue: what he thinks as each step of day 0 comes (said aloud, as subtitles in italics): back
 * to his truck; the way home; the tub; the gas; groceries; done with them; no cash at the pump, and the envelope found.
 */
const THOUGHTS = {
  truck: "Power's out. Back to the truck.",
  home: "Home. Fill the tub while there's still water pressure.",
  tub: "Tub first. The water tower won't hold pressure for long.",
  gas: "Tub's filling. Top off the truck while the pumps still run.",
  groceries: "Full tank. Now groceries: rice, beans, things that keep.",
  stocked: "That'll keep us a while.",
  cash: "Cash only. Of course. The envelope's at home.",
  exit: "There. By the exit.",
  betterStore: "Not enough here. Better find a better store.",
  cashBack: "Small bills. Back to the pumps.",
};
/** The prepper's money at the start ($): in his wallet, and his Vonmo balance. */
const PREPPER_MONEY = { cash: 40, vonmo: 2350 };
/**
 * His phone's battery: what it's at when the grid goes down (charged overnight, used all day), and the game hours it
 * lasts from full on standby, used lightly (it drains only with the grid down: before, it's on a charger as needed).
 */
const PHONE_BATTERY = { start: 0.8, hours: 30 };
/** A priority building's glow (on its generator, the grid down), so many times an ordinary building's. */
const PRIORITY_BRIGHT = 4;
/** A turn's arrow on the phone, by its way (route.ts turns). */
const TURN_ARROWS: Record<string, string> = { left: "←", right: "→", "slight left": "↖", "slight right": "↗", "U-turn": "↶" };
/** m past a turn it's behind them (the next one's shown). */
const TURN_PASSED = 5;
/** A generator-lit shop's lights (a gas station's canopy, a store's lot: a street lamp's pool): this far out from its door (m), and this far in. */
const GENERATOR_LIT = { out: 2.5, in: 5 };
/** A street's this near a point (m) to name it as where it is. */
const STREET_NEAR = 120;
/** The prepper's truck: this share of a tank to start. */
const TRUCK_FUEL = 0.5;
/** A supply carried in their arms: its foot this high (m), held in front. */
const CARRIED_UP = 0.6;
/** What each supply's called, picking it up. */
const SUPPLY_NAMES: Partial<Record<Prop, string>> = {
  bucket: "bucket of dry goods", radios: "radios", batteries: "batteries", jug: "water jug", latrine: "latrine kit", jerry: "gas can",
  pack: "camping pack", ecoflow: "EcoFlow", panels: "solar panels", rifleCase: "rifle case (the AR)", carrier: "plate carrier",
  belt: "duty belt",
};
/** Soft armor (NIJ IIIA): the share of handgun hits it stops (those on the torso it covers; head and limbs it doesn't). */
const ARMOR = { stops: 0.7 };
/** Moonlight: as the lit share to this power (a half moon is far dimmer than half a full one); up to full from the
 * horizon to MOON_RISE_DEG up. The moon's disc by day: this opaque. */
const MOON_FALLOFF = 1.5, MOON_RISE_DEG = 8, MOON_DAY_ALPHA = 0.45;
/** A fine cell's massing triangles at which its streets glow fully at night, far off (streetGlow): a downtown's. */
const BUILT_UP = 20_000;
/** A coarse tile's fine cell glows at least this share of the tile's average (streetGlow). */
const TILE_FLOOR = 0.8;
/** A fine cell's skyglow comes from the built ground within this far of it (m): a city's, not its own. */
const SKYGLOW_REACH = 2000;
/** A fine cell's area (m², an S2 level-13 cell's on average), and the share of it built over that makes it a town's. */
const FINE_CELL_AREA = 1.27e6, URBAN = 0.05;
/** The share built over at which a fine cell's roads glow fully, far off; the distances (m) they fade in over (past the
 * near lamps' map: lamplight.ts LAMP_RADIUS). */
const BUILT_SHARE = 0.35, MIDDLE_GLOW: [number, number] = [200, 400], URBAN_GLOW = 0.4;
/** The middle distance's roads glow this much of the far's at the same density (their lamps' pools light them too). */
const MIDDLE_DIM = 0.6;
/** Downtown Denver, ~400 m above the ground (which is ~1,575 m above the ellipsoid there). */
const DEFAULT_CAMERA: GlobeCamera = { lat: 39.7444, lon: -104.9896, h: 1975, rot: fromYawPitch(0, -35 * Math.PI / 180) };
/** Cars and planes drawn this far toward the camera from the ground they're on (m, plus 0.1% of distance). */
const ROAD_BIAS = 0.3;
/** Coarse tiles' massing is drawn only within this distance (m): past it a 15 m building is about a pixel tall. */
const MASSING_DISTANCE = 12_000;
/** The car the player drives (V): a sedan, as the traffic draws one. */
/** The player's car to start with; a carjacked one becomes theirs. */
const PLAYER_MODEL = VEHICLE_MODELS.indexOf("sedan-red");
/** Driving with the mouse: the wheel's full lock is this many px of movement away (1/px), the pedal's full travel this many. */
const MOUSE_WHEEL = 1 / 400, MOUSE_PEDAL = 1 / 300;
/** Cars farther than this (m) from the camera are drawn as simple stand-ins (~20 px long there). */
const CAR_LOD_DISTANCE = 250;
/** m: nearer than this a car is drawn finer (world's carFineMeshes). */
const CAR_FINE_DISTANCE = 30;
/** Engines heard at once (the cars nearest the camera). */
const ENGINES = 6;
/** Cells within this distance (m) get traffic (cars are ~2,100 triangles each); beyond 1.3× it they lose it. */
const CAR_DISTANCE = 1500;
/**
 * Fine cells closer than TREE_DISTANCE (m, to their bounding sphere) have their trees drawn, grass under them; out to
 * FAR_TREE_DISTANCE as far meshes (a few triangles each); farther, canopy.
 */
const TREE_DISTANCE = 1200, FAR_TREE_DISTANCE = 3500;
/** A shop's inside is built once the camera is this close to its door, m. */
const INTERIOR_DISTANCE = 30;
/** A shop's door opens for someone on foot this close to it (m), taking this long (s). */
const DOOR_OPENS = 2.5, DOOR_SECONDS = 0.6;
/**
 * Scaring people: a carjacked driver runs `bolt` s; those within `near` m of a car held up (or `shot` m of a gunshot,
 * `suppressed` m of a suppressed one) run about `seconds` s.
 */
const SCARED = { bolt: 25, near: 25, shot: 40, suppressed: 15, seconds: 12 };
/**
 * An armed driver whose car they took stands their ground: for `seconds` s at first, `hold` s more each moment they
 * see them; their gun out and first shot `first` s on. They shoot as police do under fire (pursuit's FIRE.gunfight:
 * there's no good count of how civilians hit, so the officers' is the stand-in).
 */
const FIGHT = { seconds: 6, hold: 4, first: 1.2 };
/**
 * Running someone over (`on`: off for now, too easy to do by mistake): not under `slowest` m/s; they're thrown at
 * `thrown` times the car's speed, so the blow is ½ · their mass · (thrown · speed)² (most of the car's own energy stays
 * with it, driving on).
 */
const RUN_OVER = { on: false, slowest: 1.5, thrown: 1.2 };
/** A swung sign's blow: ½ m v² of a 10 kg steel sign at 15 m/s (J); how near a person (m) it must come. */
const SIGN_BLOW = { energy: 0.5 * 10 * 15 ** 2, reach: 0.35 };
/** How many dropped signs lie about at most (the oldest goes). */
const MAX_DROPPED = 8;
/** Finding the way again: once they're `off` m from it, at most every `every` ms. */
const REROUTE = { off: 40, every: 2000 };
/** m: how near someone behind a counter they can talk to them (across it). */
const CLERK_REACH = 2.4;
/**
 * The police: how many units the stars call for; s between units joining; m a patrol answers from; s after the stars
 * are gone that they're called off; s in jail a star; m a cell's walls are from its middle.
 */
const UNITS = [0, 1, 2, 3, 4, 6], DISPATCH_EVERY = 3, PATROL_REACH = 1000, CALL_OFF = 8, SENTENCE = 30, CELL = 2;
/** s since they last fired that it's still a gunfight (the police hit less). */
const GUNFIGHT = 5;
/** Run down by a unit, on foot: over `hurts` m/s it costs a heart (at most every `again` s), over `kills` it kills them. */
const RAMMED = { hurts: 3, kills: 8, again: 1 };
/** Dead: s the camera stays over them; the blow that does it if a shot (a 9mm round's, J). */
const DEATH = 5, DEATH_BLOW = 500;
/** s a heart takes to heal, while no one's after them. */
const HEAL = 60;
/** Where the hurt wake up: hospitals' OSM kinds. */
const HOSPITALS = new Set(["hospital", "clinic"]);
/** m: how far a witness sees a crime (a clear line between). */
const SEEN = 40;
/** m from a destination they've arrived. */
const ARRIVED = 25;
/**
 * Jobs (tier 1): someone hails them every `every` s or so (on foot, not wanted), from between `near` and `far` m off,
 * and waits `wait` s for them; talked to (within `reach` m), they name a business `meet` m off to bring it to. A cash
 * job's deal is done `payBack` s after it's handed over.
 */
const JOB = { every: [40, 90], near: 4, far: 25, wait: 40, reach: 1.8, meet: [250, 900], payBack: 20, at: 45, startMeet: 5000 } as const;
/** What the pilot says (walked up to; handing it over), and the teller (held up; handing it over). */
const PILOT = (j: Job) => [`you ${j.who}'s guy? over here`, "here. don't open it, don't lose it"] as const;
const TELLER = ["okay! okay! don't shoot!", "that's all of it, just go!"] as const;
/** What each kind of job asks for, as the phone puts it. */
const JOB_WANTS: Record<JobKind, (j: Job) => string> = {
  cash: (j) => `$${j.ask}`, boost: () => "a stolen car", piece: () => "a pistol", heist: (j) => `$${j.ask.toLocaleString()} (the cut)`,
  pickup: () => "the package", unload: (j) => `${j.ask} crates`,
};
/** The ways-in table's version (cellgen's gateways.rs VERSION). */
const GATEWAYS_VERSION = 1;
/**
 * A pickup: at a way in (GATEWAY kinds: small airfields and seaplane bases, and ports: there an unload) `around` m
 * off, any (none, as far as the last). There a plane is parked (a light one), its pilot `side` m off its right wing, facing it;
 * they call out within `hail` m.
 */
const PICKUP_AT = { around: [3000, 60_000, 250_000], kinds: [GATEWAY.small, GATEWAY.seaplane, GATEWAY.port], side: 7, hail: 40 } as const;
/**
 * An unload: the yard `back` m on from the street nearest the port's point, toward it; crates a vehicle holds (a
 * pickup's bed, a car's trunk); where in a pickup's bed each lies (its frame: across, ahead, up: rows across it, two
 * high).
 */
const UNLOAD_AT = { back: 14, holds: { truck: 6, car: 1 }, bed: { rows: [-1.0, -1.65, -2.3], floor: 0.82 } } as const;
/** The parked plane's model: a light one (aircraftMeshes' order: kinds, then tails). */
const PARKED_PLANE = AIRCRAFT_KINDS.indexOf("light") * TAIL_COLORS;
/**
 * Holding a place up: within `reach` m of it; the kinds held up (banks first: the first kind with one `target` m off);
 * s till the alarm's call gets through; m around that everyone runs.
 */
const HOLDUP = {
  reach: 35, target: [300, 3000], alarm: 8, scare: 40,
  kinds: [new Set(["bank"]), new Set(["jewelry", "pawnbroker", "bureau_de_change", "money_transfer"]), new Set(["convenience", "supermarket"])],
} as const;
/** m: how far a car can be held at gunpoint. */
const GUNPOINT_RANGE = 25;
/** m from their feet to a thing's foot within which they can do something to it (a click). */
const REACH = 1.5;
/** Cells within this distance (m) get people on their sidewalks; beyond 1.3× it they lose them. */
const PEOPLE_DISTANCE = 800;

const params = new URLSearchParams(location.search);
const fixedRadius = params.has("radius") ? Number(params.get("radius")) : undefined;
/** ?promo=<scene>: a staged shot (promo.ts), at its own time and without traffic unless the URL says. */
const promoScene = params.has("promo") ? SCENES[params.get("promo")!] : undefined;
/** ?showroom[=<paint>]: every body in a row before the camera's start (showroom.ts), without traffic unless the URL says. */
const showroomParam = params.get("showroom");
const showCars = params.has("cars") || !(promoScene || showroomParam !== null) ? params.get("cars") !== "0" : false;
/** traffic=0: cars stand where they start (tests that look at exact pixels). */
const moving = showCars && params.get("traffic") !== "0";
const showPlanes = params.get("planes") !== "0";
// The game's clock: an hour of it a real minute (GAME_HOUR_S), from the real clock since 1970 × 60, so it's the same
// for everyone and the same at the same moment; the sun (and night) by it. ?sun=fixed: the old fixed sun (tests);
// ?time=<ISO>: the clock starts there; ?timescale=<n>: it runs n times as fast as real time (or as the real clock ×n
// since 1970, without ?time). A promo stays at its time, at real speed.
const fixedSun = params.get("sun") === "fixed";
const clockStart = params.has("time") ? Date.parse(params.get("time")!) : promoScene ? Date.parse(promoScene.time) : undefined;
const timescale = Number(params.get("timescale") ?? (promoScene ? 1 : 3600 / GAME_HOUR_S)) || 1;
const clockOrigin = performance.now();
const gameTime = () => new Date(clockStart === undefined ? Date.now() * timescale : clockStart + (performance.now() - clockOrigin) * timescale);
/** ?collapse=<scenario>&since=<how long ago>: that long after day 0 (collapse.ts). */
const collapse = collapseFrom(params, gameTime().getTime());
/** Whether its emergency alert has come (or it started too long after for one); when it's off the phone (ms). */
let outageAlerted = false, alertClears = Infinity;
/** ?clouds=<0..1>: the cloud cover, whatever the weather (to look at the clouds). */
const cloudCover = params.has("clouds") ? Number(params.get("clouds")) : undefined;
/** people=0: no pedestrians; with traffic=0, they stand where they start. */
const showPeople = params.get("people") !== "0";
const armed = params.get("armed") === "1";
/** cash=<n>: they start with $n on Vonmo (testing what stores sell). */
const cash = Math.max(0, Math.round(Number(params.get("cash") ?? 0)) || 0);
const jobParam = params.get("job"), JOB_START = (["cash", "boost", "piece", "heist", "pickup", "unload"] as const).find((k) => k === jobParam);
const walking = showPeople && params.get("traffic") !== "0";
const status: ViewerStatus = (window.viewer = {
  state: "loading", cells: { ready: 0, loading: 0, queued: 0, failed: 0, missing: 0, coarse: 0, drawn: 0 }, radius: 0,
  nodes: 0, edges: 0, surfaceTriangles: 0, buildings: 0, buildingTriangles: 0, carModels: 0, cars: 0, carTriangles: 0, drawn: { ground: 0, buildings: 0, trees: 0, massing: 0, cars: 0 }, simTime: 0, aircraft: 0, people: 0,
  graphOverlay: params.get("graph") === "1", paint: params.get("paint") !== "0", frames: 0,
});

/** What can be seen from this height above the ground (mountains included), out to MAX_RADIUS. */
const loadRadius = (h: number) =>
  fixedRadius ?? Math.min(MAX_RADIUS, Math.ceil(horizonDistance(h, MOUNTAINS) / RADIUS_STEP) * RADIUS_STEP);

/**
 * Platform adapter (architecture.md): in the browser, blobs come over HTTP and the HTTP cache. null: no such file.
 * Too many requests (429: every instance of the server busy building) is asked again after a pause, a longer one
 * each time, not failed.
 */
async function getBlob(path: string): Promise<Uint8Array | null> {
  let res = await fetch(path);
  for (let pause = 500; res.status === 429 && pause <= 8000; pause *= 2) {
    await new Promise((r) => setTimeout(r, pause * (0.5 + Math.random())));
    res = await fetch(path);
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
  if (res.headers.get("content-type")?.startsWith("text/html")) return null;  // a dev server's index.html fallback
  return new Uint8Array(await res.arrayBuffer());
}

/** A bounding sphere around (0, 0, centerZ) for positions (x, y, z interleaved) reaching `flat` m sideways, and the heights of `more`. */
function bounds(positions: Float32Array, flat: number, more?: Float32Array): { centerZ: number; radius: number } {
  let z0 = Infinity, z1 = -Infinity;
  for (const ps of [positions, more ?? positions]) {
    for (let i = 2; i < ps.length; i += 3) { z0 = Math.min(z0, ps[i]!); z1 = Math.max(z1, ps[i]!); }
  }
  return { centerZ: (z0 + z1) / 2, radius: Math.hypot(flat, (z1 - z0) / 2) };
}

/**
 * A tile's 64 cells three levels down (a coarse tile's fine cells, a far tile's coarse tiles), by the index its ground
 * and massing ranges know them by: the three levels' Hilbert positions, the bits just below the tile's own.
 */
function children(tile: CellId): CellId[] {
  const lsb = (level: number) => 1n << BigInt(2 * (30 - level));
  const level = cellLevel(tile), prefix = tile ^ lsb(level), shift = BigInt(2 * (30 - (level + 3)) + 1);
  return Array.from({ length: 64 }, (_, i) => prefix | (BigInt(i) << shift) | lsb(level + 3));
}

/**
 * Into `runs`, the (first index, index count) pairs of the ranges (child, first triangle, triangles) whose child
 * `skip` doesn't leave out, neighbors in the index buffer as one run; returns how many.
 */
function runsWithout(ranges: [number, number, number][], skip: (child: number) => boolean, runs: Uint32Array): number {
  let n = 0;
  for (const [child, first, count] of ranges) {
    if (skip(child)) continue;
    if (n > 0 && runs[2 * n - 2]! + runs[2 * n - 1]! === 3 * first) runs[2 * n - 1]! += 3 * count;
    else [runs[2 * n], runs[2 * n + 1], n] = [3 * first, 3 * count, n + 1];
  }
  return n;
}

/** Farthest horizontal distance of interleaved points from the origin. */
function reach(points: ArrayLike<number>, stride: number): number {
  let r2 = 0;
  for (let i = 0; i < points.length; i += stride) r2 = Math.max(r2, points[i]! ** 2 + points[i + 1]! ** 2);
  return Math.sqrt(r2);
}

interface CellGpu {
  frame: CellFrame;
  coarse: boolean;  // a coarse or far tile: ground (and a coarse tile's massing)
  far?: boolean;    // a far tile: drawn where coarse tiles aren't
  massing?: SolidLayer;  // a coarse tile's buildings, merged; a shape hides where its fine cell is loaded
  children?: CellId[];   // a coarse or far tile's 64 cells three levels down, by the index its ranges know them by
  groundRanges?: [child: number, first: number, count: number][];  // a coarse or far tile's ground triangles per child
  massingRanges?: [child: number, first: number, count: number][];  // the massing's triangles per fine cell
  runs?: Uint32Array;    // this frame's ground or massing to draw: (first index, index count) pairs, reused
  missing: boolean;
  radius: number;  // bounding sphere around (0, 0, centerZ) in the frame, m: the ground, roads, building tops
  centerZ: number;
  model: Float32Array;  // this frame's cell → view transform, reused every frame
  terrain: CellTerrain;  // heights, for cars and the camera
  surface?: Surface;     // its drawn ground, for standing on (a fine cell's roads level across, as drawn) and flying over
  ground: SolidLayer;  // every point of the cell one kind of ground, draped on the terrain: from the Rust generator
  lines?: FlatMesh;     // the graph overlay's mesh, uploaded on first use
  traffic?: TrafficCell;  // this cell's roads in the traffic sim
  graph?: FlatLayer;
  buildings?: SolidLayer;
  trees?: TreeLayer;    // a fine cell's trees on its forest (world trees.ts)
  farTrees?: boolean;   // this frame: drawn as their far meshes
  streetSigns?: StreetSigns;  // the street name signs, gone or not
  lamps?: Float32Array;       // its street lamps' heads, x, y, z (world lamps.ts)
  doorLights?: { shops: Float32Array; porches: Float32Array };  // where its shops' windows and porch lights light the ground
  glows?: Float32Array;       // its buildings' lit windows' glow on the ground round them (world buildingGlows)
  priorityGlows?: Float32Array;  // …those that stay lit with the grid down (hospitals, police, fire: priorityBuildings)
  built?: number;             // the ground its buildings cover (m²): its skyglow
  beacons?: Float32Array;     // aviation lights on its tall buildings, x, y, z (world beacons.ts)
  massingBeacons?: { lights: Float32Array; child: Uint8Array };  // a coarse tile's, on its massing, and their fine cells
  shopSigns?: TextBox[];      // the business signs, as boxes (to redraw the signs when one's yanked)
  roads?: RoadGraph;          // a fine cell's roads and building footprints, for the phone's map
  footprints?: Buildings;
  pois?: Pois;                // its businesses, for the menu's search
  signs?: SignLayer;          // drawn: those not gone, and the business signs
  doors?: Doors;        // a fine cell's doors (businesses' and front doors), drawn as props in their doorways
  doorOpen?: Float32Array;  // per door: how far open, 0 (shut) .. 1 (slid aside into the wall)
  homeDoor?: number;        // the prepper's front door (a row of doors), if it's here: it opens
  shopUnits?: Units;        // each door's share of its building, inside
  unitLayouts?: { layout: Layout; kind: string; name: string }[];  // per unit: how it's furnished (by its business's kind), its name
  interiors?: Map<number, Interior>;  // by unit: its shell, furniture and staff, built once the camera comes near its door
  unitOutlines?: FlatMesh;  // the graph overlay's shop units (each door's share of its building), uploaded on first use
  units?: FlatLayer;
  walls?: WallGrid;      // a fine cell's building walls, for the driven car's collisions
  vagrants?: RoamCell;   // a fine cell with places that draw vagrants, in their sim
  counts: { nodes: number; edges: number; surfaceTriangles: number; buildings: number; buildingTriangles: number };
}


async function start(): Promise<void> {
  const canvas = document.querySelector("canvas")!;
  const hud = document.querySelector<HTMLElement>("#hud")!;
  const fpsLabel = document.querySelector<HTMLElement>("#fps")!;
  const instruments = new Instruments(document.querySelector<HTMLCanvasElement>("#instruments")!);
  // The camera's motion, for the instruments: where it was last frame (ECEF), and its smoothed speed and climb.
  let lastEcef: Vec3 | undefined, lastH = 0, groundSpeed = 0, climb = 0;
  const gl = canvas.getContext("webgl2", { antialias: true, stencil: true });
  if (!gl) throw new Error("WebGL2 is not available");

  const traffic = new TrafficView(1);
  const carInstances = emptyInstances();
  const peopleView = new PeopleView(1);
  // A car's owner is drawn from who lives where it starts, as the people on the sidewalks are.
  traffic.mixOf = (slot, edge) => peopleView.mixOf(slot, edge);
  traffic.placeOf = (slot, edge) => peopleView.placeOf(slot, edge);
  const vagrantView = new VagrantView(2);
  const nearCars = new Float64Array(5 * 256);  // the traffic cars near the player's car, for its collisions
  const heard = new Float64Array(NEAR_STRIDE * ENGINES);  // the cars nearest the camera, for their engines
  let heardCount = 0;

  async function loadCell(cell: CellId): Promise<CellGpu> {
    const token = cellToken(cell);
    // The ground comes made from the Rust generator (/ground → `cellgen serve`): every point of the cell one kind,
    // draped on the terrain, as GPU buffers. Nothing here builds ground; a cell without it fails.
    // ground.arrow first, the rest once it's here: a cell not built yet is built (every table) by that one request,
    // and the others then come straight from the bucket instead of each building it again.
    const vertices = getBlob(`/ground/${token}/ground.arrow`);
    const getTable = (name: string) => vertices.then(() => getBlob(`/ground/${token}/${name}.arrow`));
    const ground = Promise.all([vertices, getTable("ground_triangles")])
      .then(([v, t]) => {
        if (!v || !t) throw new Error(`/ground/${token}: no ground`);
        return groundFromArrow(v, t);
      });
    const frame = cellFrame(cell);
    // The ground's open land, per pixel: its style by latitude, and what grows there (WorldCover; none from older builds).
    const cover = getTable("landcover").then((b) => b ? landCoverFromArrow(b) : undefined);
    const natural = { frame, style: terrainStyle(Math.asin(frame.up[2]) * 180 / Math.PI), cover: await cover };
    const zero = { nodes: 0, edges: 0, surfaceTriangles: 0, buildings: 0, buildingTriangles: 0 };
    if (cellLevel(cell) !== CELL_LEVEL) {
      // Coarse tiles have massing; far tiles are ground only.
      const coarseTile = cellLevel(cell) === COARSE_LEVEL;
      const [v, t] = coarseTile
        ? await Promise.all([getTable("buildings"), getTable("buildings_triangles")])
        : [null, null];
      const mesh = await ground, massing = v && t ? groundFromArrow(v, t) : undefined;
      // The ground's reach, up to the tallest roof.
      const sphere = bounds(mesh.positions, reach(mesh.positions, 3), massing?.positions);
      const drawn = surface(mesh.positions, mesh.indices);
      return {
        frame, coarse: true, far: !coarseTile, missing: false, model: new Float32Array(16), terrain: flatTerrain(),
        surface: drawn,
        massingBeacons: massing && massingBeacons(massing),
        ground: createSolidLayer(gl!, coarseTile ? { ...mesh, glow: streetGlow(mesh, massing?.ranges ?? []) } : mesh,
          GROUND, undefined, undefined, natural), ...sphere,
        massing: massing && createSolidLayer(gl!, massing, MASSING),
        groundRanges: mesh.ranges, massingRanges: massing?.ranges,
        runs: new Uint32Array(2 * Math.max(mesh.ranges.length, massing?.ranges.length ?? 0)),
        children: children(cell),
        counts: { ...zero, surfaceTriangles: mesh.indices.length / 3, buildingTriangles: massing ? massing.indices.length / 3 : 0 },
      };
    }
    // Every other table from the Rust generator too, a file per table.
    const blobs = await Promise.all(CELL_TABLES.map(getTable));
    const missing = blobs.some((b) => b === null);
    const c = missing ? null : cellFromArrow(Object.fromEntries(CELL_TABLES.map((t, i) => [t, blobs[i]!])) as unknown as CellFiles);
    if (c && c.cell !== cell) throw new Error(`/cells/${token} holds cell ${cellToken(c.cell)}`);
    const terrain = c?.terrain ?? flatTerrain();
    const mesh = await ground;
    // Its roads glow at night past the near lamps (solid-layer's middle distance), as built up as it is.
    const built = c ? builtArea(c.buildings) : 0, share = built / FINE_CELL_AREA;
    // A town's at least URBAN_GLOW (a highway through it); elsewhere half as much as its buildings say.
    const own = MIDDLE_DIM * Math.min(1, Math.sqrt(share / BUILT_SHARE)), glow = share >= URBAN ? Math.max(URBAN_GLOW, own) : own / 2;
    const glows = new Uint8Array(mesh.positions.length / 3).fill(Math.round(255 * glow));
    const layer = createSolidLayer(gl!, { ...mesh, glow: glows, glowFrom: MIDDLE_GLOW, skyFrom: SKY_FADE }, GROUND, undefined, undefined, natural);
    const model = new Float32Array(16);
    // Vertical extent: the ground and building tops.
    let z0 = Infinity, z1 = -Infinity;
    for (let i = 2; i < mesh.positions.length; i += 3) { z0 = Math.min(z0, mesh.positions[i]!); z1 = Math.max(z1, mesh.positions[i]!); }
    const sphere = (flat: number) => ({ centerZ: (z0 + z1) / 2, radius: Math.hypot(flat, (z1 - z0) / 2) });
    const groundReach = reach(mesh.positions, 3);
    const counts = { ...zero, surfaceTriangles: mesh.indices.length / 3 };
    if (!c) return { frame, coarse: false, missing: true, ...sphere(groundReach), model, terrain, ground: layer, counts };
    const lines = roadLineMesh(c.graph);
    // Businesses: shopfronts on their buildings' ground floors, and a sign each; every other building a front door. Sills
    // on the ground: its height in the cell's frame (the frame's plane drops below the Earth's curve away from its origin).
    const toLonLat = enuUnprojection(frame);
    const drawn = surface(mesh.positions, mesh.indices);
    // The drawn ground's height in the cell's frame: the mesh's, else (under a building) the terrain's.
    const groundIn = (x: number, y: number) => {
      const z = surfaceHeight(drawn, x, y);
      if (!Number.isNaN(z)) return z;
      const [lon, lat] = toLonLat(x, y);
      return terrainHeightAt(cell, terrain, lat, lon) - (x * x + y * y) / (2 * 6371000);
    };
    const shops = businessSigns(c.buildings, c.pois, c.graph, groundIn);
    // The lowest and highest drawn ground around each building (at its outer ring's points), for its walls to reach.
    const low = new Float32Array(c.buildings.count).fill(Infinity), high = new Float32Array(c.buildings.count).fill(-Infinity);
    for (let i = 0; i < c.buildings.count; i++) {
      const r = c.buildings.ringStart[i]!;
      for (let q = c.buildings.pointStart[r]!; q < c.buildings.pointStart[r + 1]!; q++) {
        const z = groundIn(c.buildings.points[2 * q]!, c.buildings.points[2 * q + 1]!);
        [low[i], high[i]] = [Math.min(low[i]!, z), Math.max(high[i]!, z)];
      }
    }
    const tris = buildingMesh(c.buildings, shops.shopfront, shops.doors, shops.level, low, high, c.metadata.country as number | null);
    const owns = (x: number, y: number) => {
      const [lon, lat] = enuUnprojection(frame)(x, y);
      return cellFromLatLon(lat, lon, CELL_LEVEL) === cell;
    };
    const signTable = streetSigns(c.graph, owns);
    // Lit where its people are few, too, if the cell's built up (URBAN: a highway through town isn't rural).
    const lamps = streetLamps(c.graph, owns, groundIn, share >= URBAN);
    // Owned objects reach past the cell's edge; roads by up to half their width beyond their centerlines.
    const flat = Math.max(groundReach, reach(c.graph.points, 2) + 20, reach(c.buildings.points, 2));
    for (let i = 0; i < c.buildings.count; i++) z1 = Math.max(z1, c.buildings.base[i]! + c.buildings.height[i]!);
    // Where the cell's cars, people and vagrants start.
    const seed = Number(BigInt.asUintN(32, cell ^ (cell >> 32n)));
    const units = shopUnits(c.buildings, shops.doors, shops.level);
    const walls = wallGrid(c.buildings, shops.doors, units);
    const roam: RoamCell = {
      model, walls, visible: false, placements: placeVagrants(c.pois, c.buildings, seed ^ 0x85ebca6b),
      ground: (x, y) => groundIn(x, y) + (x * x + y * y) / (2 * 6371000),  // above the ellipsoid
    };
    return {
      frame,
      coarse: false,
      missing: false,
      ...sphere(flat),
      model,
      terrain,
      surface: drawn,
      ground: layer,
      lines: { positions: lines.positions, material: lines.pointClass, indices: lines.indices },
      traffic: c.graph.edges.count === 0 ? undefined
        : peopleView.add(traffic.add(c.graph, placeVehicles(c.graph, seed), model), seed ^ 0x9e3779b9),
      buildings: createSolidLayer(gl!, tris, BUILDING_COLORS_RGB, BUILDING_WINDOWS, PAINTS),
      trees: natural.cover && createTreeLayer(gl!, growTrees(
        natural.cover, (x, y) => surfaceHeight(drawn, x, y), treeRoom(mesh, drawn, c.buildings),
        (x, y) => { const [lon, lat] = toLonLat(x, y); return treeStand(lat, lon); },
      )),
      // Street name signs at the intersections this cell owns, and its businesses' signs.
      streetSigns: signTable, lamps, doorLights: doorLights(shops.doors), glows: buildingGlows(c.buildings, low), built,
      priorityGlows: priorityLit(buildingGlows(c.buildings, low, ((p) => (i: number) => p.has(i))(priorityBuildings(c.buildings, c.pois)))), beacons: buildingBeacons(c.buildings, low), shopSigns: businessSignBoxes(shops.signs), roads: c.graph, footprints: c.buildings, pois: c.pois,
      signs: createSignLayer(gl!, [...streetSignBoxes(signTable), ...businessSignBoxes(shops.signs)]),
      doors: shops.doors, doorOpen: new Float32Array(shops.doors.count),
      shopUnits: units, interiors: new Map(),
      unitLayouts: Array.from(units.door, (d) => {
        const poi = shops.doors.poi[d]!, kind = c.pois.kinds[c.pois.kind[poi]!]!;
        return { layout: layoutFor(POI_CATEGORIES[c.pois.category[poi]!]!, kind), kind, name: c.pois.names[c.pois.name[poi]!] ?? "" };
      }),
      unitOutlines: unitOutlines(units),
      walls,
      vagrants: roam.placements.count > 0 ? vagrantView.add(roam) : undefined,
      counts: {
        ...counts, nodes: c.graph.nodes.count, edges: c.graph.edges.count,
        buildings: c.buildings.count, buildingTriangles: tris.indices.length / 3,
      },
    };
  }

  const streamer = new CellStreamer<CellGpu>({
    load: loadCell,
    concurrency: 16,  // the cell server builds on a pool of workers
    dispose: (g) => {
      [g.ground, g.graph, g.units, g.buildings, g.trees, g.massing, g.signs, ...[...(g.interiors?.values() ?? [])].map((i) => i.shell)]
        .forEach((l) => l?.dispose());
      if (g.traffic) {
        peopleView.remove(g.traffic);
        traffic.remove(g.traffic);
      }
      if (g.vagrants) vagrantView.remove(g.vagrants);
    },
    onChange: () => {
      updateStatus();
      if (!running) render();
    },
  });

  const aspect = () => canvas.clientWidth / Math.max(1, canvas.clientHeight);
  const hashCamera = parseGlobeHash(location.hash);
  let camera: GlobeCamera = hashCamera ?? DEFAULT_CAMERA;
  // A promo scene, from its own camera unless the URL has one.
  const promo = promoScene
    && new Promo(promoScene, { groundAt: (lat, lon) => groundAt(lat, lon), walls: (cell) => streamer.get(cell)?.walls });
  const promoCamera = promo && !hashCamera;
  if (promo) document.body.classList.add("promo");  // no instruments, help or status over the shot
  if (promoCamera) camera = promo.cameraAt(camera.h);
  const showroom = showroomParam === null ? undefined
    : new Showroom(camera.lat, camera.lon, { groundAt: (lat, lon) => groundAt(lat, lon), walls: (cell) => streamer.get(cell)?.walls }, showroomParam);
  history.replaceState(null, "", formatGlobeHash(camera));

  /**
   * The ground's height under a point (m above the ellipsoid): its loaded fine cell's drawn ground (roads level
   * across), else that cell's terrain (under a building); without the fine cell, its coarse tile's drawn ground, else
   * its far tile's; the last known height while none has loaded.
   */
  let lastGround = 0;
  const groundAt = (lat: number, lon: number): number => {
    for (const level of [CELL_LEVEL, COARSE_LEVEL, FAR_LEVEL]) {
      const cell = cellFromLatLon(lat, lon, level), g = streamer.get(cell);
      if (!g || g.missing) continue;
      if (g.surface) {
        const [x, y] = ecefToLocal(g.frame, geodeticToEcef({ lat, lon, h: 0 }));
        const z = surfaceHeight(g.surface, x, y);
        if (!Number.isNaN(z)) return lastGround = ecefToGeodetic(localToEcef(g.frame, [x, y, z])).h;
      }
      if (level === CELL_LEVEL) return lastGround = terrainHeightAt(cell, g.terrain, lat, lon);
    }
    return lastGround;
  };
  /** Roughly the ground's height under a point: from its fine cell, else the middle of its coarse tile's heights. */
  const roughGroundAt = (lat: number, lon: number): number => {
    const fine = streamer.get(cellFromLatLon(lat, lon, CELL_LEVEL));
    if (fine) return groundAt(lat, lon);
    return streamer.get(cellFromLatLon(lat, lon, COARSE_LEVEL))?.centerZ ?? lastGround;
  };

  // Live aircraft: drawn on the loaded terrain when taxiing; elsewhere on the ground under the camera.
  const air = new AirTraffic((lat, lon) => {
    const cell = cellFromLatLon(lat, lon, CELL_LEVEL), g = streamer.get(cell);
    return g ? terrainHeightAt(cell, g.terrain, lat, lon) : lastGround;
  });
  const planeInstances = emptyAircraftInstances();
  const planeRenderer = showPlanes
    ? createCarRenderer(gl, createCarModels(gl, aircraftMeshes(), new ImageData(new Uint8ClampedArray(AIRCRAFT_PALETTE), 16, 1)))
    : undefined;
  // Props: doors in their doorways (as the cars are drawn, a model per kind of prop).
  const propRenderer = createCarRenderer(gl, createCarModels(gl, propMeshes(), new ImageData(new Uint8ClampedArray(PROPS_PALETTE), 16, 1)));
  const propInstances: CarInstances = { data: PROPS.map(() => new Float32Array(6 * 256)), count: PROPS.map(() => 0) };
  // Cargo: an unload's yard of containers, its crates (in it, in their arms, in their pickup's bed).
  const cargoRenderer = createCarRenderer(gl, createCarModels(gl, cargoMeshes(), new ImageData(new Uint8ClampedArray(CARGO_PALETTE), 16, 1)));
  const cargoInstances: CarInstances = { data: Array.from({ length: CRATE_MODEL + 1 }, () => new Float32Array(6 * 64)), count: new Array(CRATE_MODEL + 1).fill(0) };
  // On foot: the thing in reach (as of the last frame) and what a click does to it; a yanked sign in their arms, as a
  // mesh in their frame, and that frame → the view's.
  // g: a cell's street sign; else a dropped one (sign); or, `store`: someone behind its counter.
  let within: {
    g?: CellGpu; sign: number; action: string;
    store?: { name: string; goods: Good[]; here?: Good[]; grocer?: boolean; closed?: boolean; osm?: number };
    stranger?: number; pilot?: boolean;
    cargo?: "open" | "crate" | "load"; supply?: number; tub?: boolean; safe?: boolean; gearUp?: boolean; groceries?: boolean;
  } | undefined;
  // Signs they've put down, lying where they fell (the last few): each in its own frame (ENU at their feet then).
  const dropped: { frame: CellFrame; model: Float32Array; heading: number; texts: readonly [string, string]; layer: SignLayer }[] = [];
  /** Puts down the sign they carry, at their feet, lying the way they face. */
  const dropSign = (foot: OnFoot) => {
    const w = foot.walker, texts = foot.carrying;
    if (!texts) return;
    const { lat, lon } = foot.local.geodetic(w.x, w.y), heading = w.heading;  // the local frame is ENU, its anchor near
    const layer = createSignLayer(gl, droppedSignBoxes(texts, heading))!;
    dropped.push({ frame: enuFrame({ lat, lon, h: w.z }), model: new Float32Array(16), heading, texts, layer });
    if (dropped.length > MAX_DROPPED) dropped.shift()!.layer.dispose();
    foot.carrying = undefined;
  };
  // What they carry, in the car and out: empty hands, or (armed=1) a loaded pistol and rifle with two spare magazines'
  // worth each, till they find more.
  const inventory = createInventory();
  // A backpack, as ever, in the world as it is; the prepper's is at home (day 0).
  inventory.pack = !collapse;
  if (armed) {
    inventory.pack = true;
    carry(inventory, "nods");
    for (const k of ["pistol", "rifle"] as const) give(inventory, k, 3 * ITEMS[k].gun!.magazine);
  }
  inventory.money = cash;
  // Jobs: the one offered or taken (where to meet, once they've talked), the last kind done, their rep; a cash job's
  // pay-back on its way (s till it comes). Whether the car they drive is a stolen one.
  const jobRng = new Rng((Math.random() * 2 ** 32) >>> 0);
  // A heist's place to hold up, whether it's done, and s held up so far.
  type Place = { name: string; lat: number; lon: number };
  // A big job's place (to hold up, or a way in to pick up at), whether that's done (held up; the package in hand), and s
  // held up so far.
  // An unload's: its yard (found once its ground's loaded: the job's container's middle, and the water's way), whether
  // its doors are pried open, the crates still in it.
  type YardAt = { lat: number; lon: number; h: number; u: [number, number]; seed: number };
  let errand: {
    job: Job; meet?: Place; said?: string; target?: Place; got: boolean; holding: number; yard?: YardAt; opened?: boolean; inBox?: number;
    voice?: Voice; offer?: { meet: Place; said: string };  // a stranger's: their voice, and where they'll say to bring it
  } | undefined;
  // A stranger's job, before they hail them: its lines being made (in their voice: a woman's or a man's, so they hail
  // someone who is one), and where to bring it (picked now, so its line is made too); hailed once they're made, from
  // between `near` and `far` m off.
  let hailing: { job: Job; voice: Voice; offer: { meet: Place; said: string }; near: number; far: number; ready: boolean } | undefined;
  // A crate in their arms; crates in the vehicle they drive (or left parked).
  let crateInArms = false, cargo = 0;
  let lastJob: JobKind | undefined, rep = 0, hailIn = JOB.every[0], payBack: { in: number; job: Job } | undefined;
  let stolen = false;
  let jobStart = JOB_START, jobStartIn = 0;  // job=: straight into one, once they're on foot (looked for each s)
  // The menu (Esc; M at its search): it finds businesses near them, in the loaded cells; one picked, the phone takes
  // them there.
  // `job`: a job's (kept till the job moves on, rather than done with on arrival).
  let destination: { name: string; lat: number; lon: number; job?: boolean } | undefined;
  /**
   * Day 0's prepper: whether they've been set going, their home (its front door) once found, when to look next (ms),
   * whether the way home's been given (once the power's out), whether they've found their bag in the truck.
   */
  const prepper: {
    started: boolean; home?: { lat: number; lon: number }; door?: Vec3; next: number; routed?: boolean; atDoor?: boolean;
    bag?: boolean; supplies?: Supplies; homeCell?: CellGpu; homeDoor?: { cell: CellId; row: number }; thought: Set<string>;
    truck?: Vec3; truckAt?: { lat: number; lon: number }; driven?: boolean;
  } = { started: false, next: 0, thought: new Set() };
  /**
   * The prepper's first errand, topping off the truck (fuel-stop.ts): whether it's done; the stations tried; the one
   * he's headed for; s stopped at it in the truck; real ms left in its line, once he's in it.
   */
  const fuelStop: {
    done: boolean; tried: Set<number>; target?: { osmId: number; name: string; ecef: Vec3; street?: string }; stopped: number;
    line?: number; next: number; forCash?: boolean; seek?: boolean;
  } = { done: false, tried: new Set(), stopped: 0, next: 0 };
  /** Turned away for want of cash: home for the envelope (the way there), then back to the station. */
  const homeForCash = () => {
    think(THOUGHTS.cash);
    const s = prepper.supplies, cash = SUPPLIES.indexOf("cash");
    if (!s || s.at[cash] !== AT.house) {
      phone.notify("wallet", "no cash, and none at home");
      fuelStop.line = undefined;
      fuelStop.stopped = -FUEL_STOP.retry;
      return;
    }
    fuelStop.forCash = true;
    fuelStop.line = undefined;
    fuelStop.stopped = 0;
    if (prepper.home) destination = { name: "home", ...prepper.home };
    route = undefined;
    phone.notify("flooble maps", "directions home: the cash envelope's in the house");
  };
  /** The envelope picked up, headed for the gas: back to the station. */
  const backForGas = () => {
    if (!fuelStop.forCash || !fuelStop.target) return;
    fuelStop.forCash = false;
    const vf = viewFrame(camera);
    destination = { name: fuelStop.target.name, ...geo(vf, ecefToLocal(vf, fuelStop.target.ecef)) };
    route = undefined;
    phone.notify("flooble maps", `directions back to ${fuelStop.target.name}`);
  };
  /** The nearest gas station (OSM fuel) not tried yet: headed for, the way there on the phone; its name and street. */
  // `running`: only one by a freeway exit (with a generator: what an attendant turning them away would know of).
  const nextStation = (vf: CellFrame, me: ArrayLike<number>, running = false): { name: string; street?: string } | undefined => {
    // (None running in the cells loaded, a few km round him: none; it's not made up.)
    let best: { osmId: number; name: string; at: Vec3 } | undefined, bd = Infinity;
    for (const g of mapCells) {
      const p = g.pois, m = g.model;
      for (let i = 0; p && i < p.count; i++) {
        if (p.kinds[p.kind[i]!] !== "fuel" || fuelStop.tried.has(p.osmId[i]!)) continue;
        const at = toView(m, p.x[i]!, p.y[i]!, 0), d = Math.hypot(at[0] - me[0]!, at[1] - me[1]!);
        if (d < bd && (!running || byExit(mapCells, at))) [best, bd] = [{ osmId: p.osmId[i]!, name: p.names[p.name[i]!] || "a gas station", at }, d];
      }
    }
    if (!best) return;
    const g = geo(vf, best.at), h = groundAt(g.lat, g.lon), street = streetNear(mapCells, best.at);
    fuelStop.target = { osmId: best.osmId, name: best.name, ecef: geodeticToEcef({ ...g, h }), street };
    destination = { name: best.name, ...g };
    route = undefined;
    phone.notify("gas", `${best.name}, ${(bd / 1000).toFixed(1)} km: top off while the pumps still run`);
    return { name: best.name, street };
  };
  /** The station's attendant, out loud (a subtitle and a voice: theirs, by the station). */
  const attendant = (line: string, station = fuelStop.target?.osmId ?? 0) => say("Attendant", line, undefined, { seed: station });
  /**
   * Each frame, once he's home: headed for a station; stopped at it in the truck a moment, its pumps tried (dark or
   * dry: on to the next); in its line, waiting it out (driving off loses his place); then filled up, cash only with the
   * grid down.
   */
  const topOff = (dt: number, vf: CellFrame) => {
    if (fuelStop.done || !collapse) return;
    const me = (drive ?? foot)?.pose(vf).pos;
    if (!me) return;
    if (!fuelStop.target) {
      if (performance.now() >= fuelStop.next) {
        fuelStop.next = performance.now() + 2000;
        // Looking for one with a generator (none was near): one comes into the cells loaded as he drives toward the
        // interstate.
        if (nextStation(vf, me, fuelStop.seek) && fuelStop.seek) {
          fuelStop.seek = false;
          think(THOUGHTS.exit);
        }
      }
      return;
    }
    if (fuelStop.forCash) return;
    const at = ecefToLocal(vf, fuelStop.target.ecef), off = Math.hypot(at[0] - me[0]!, at[1] - me[1]!);
    const atPumps = !!drive && off < FUEL_STOP.near && Math.abs(drive.kmh) < FUEL_STOP.still;
    if (fuelStop.line !== undefined && off > FUEL_STOP.leave) {
      fuelStop.line = undefined;
      phone.notify("gas", "you left the line: back of it, if you come back");
    }
    fuelStop.stopped = atPumps ? fuelStop.stopped + dt : 0;
    if (fuelStop.stopped < FUEL_STOP.settle) return;
    const time = gameTime().getTime(), up = gridOn(collapse, time), hours = (time - collapse.start) / 3_600_000;
    if (fuelStop.line === undefined) {
      const p = pumps(fuelStop.target.osmId, byExit(mapCells, at), up, hours);
      if (!p.works) {
        // Turned away, told where else to try: the next one along at first (driving round, as it goes), then, FLOPS
        // dark ones on, one out by the highway that has a generator: the station they'd really find open, learnt.
        const why = p.why === "dark" ? "pumps are out, no power" : "we're out of gas", here = fuelStop.target.osmId;
        fuelStop.tried.add(here);
        const knows = p.why === "dark" && fuelStop.tried.size >= FUEL_STOP.flops;
        const next = nextStation(vf, me, knows);
        if (next) {
          const where = (next.street ? ` on ${next.street}` : "") + (knows ? ", on the highway. They've got a generator" : "");
          attendant(`Sorry bud, ${why}. Try the ${next.name}${where}.`, here);
        } else {
          // None he knows of running near: out toward the interstate, whose exits' stations get generators first.
          attendant(`Sorry bud, ${why}. Nobody round here's got power. Try out on the highway.`, here);
          phone.notify("gas", "head for a highway: stations on them and by freeway exits get generators first");
          fuelStop.target = undefined;
          fuelStop.seek = knows;
          if (destination && !destination.job) destination = route = undefined;
        }
        return;
      }
      // Cash only, and none on him: home for it, before waiting in line for nothing.
      if (!up && inventory.cash < 1) {
        attendant("Cash only, bud. Card reader's dead.");
        homeForCash();
        return;
      }
      fuelStop.line = (p.wait * 60_000) / timescale;
      attendant(p.wait >= 1 ? `About ${Math.round(p.wait)} minutes.${up ? "" : " Cash only."}` : up ? "Go ahead." : "Cash only. Go ahead.");
      // Found one running, the grid down: the lesson, for a real outage.
      if (!up) phone.notify("gas", `remember ${fuelStop.target.name}${fuelStop.target.street ? ` on ${fuelStop.target.street}` : ""}: stations on highways and by freeway exits get generators first`);
    }
    fuelStop.line -= dt * 1000;
    if (fuelStop.line > 0 || !drive) return;
    // His turn: filled with what the money buys (none on him: back for the cash, to the end of the line).
    const purse = up ? "money" : "cash", want = tankOf(drive.car.spec).tank - drive.fuel, { litres, cost } = fill(want, inventory[purse]);
    if (want >= 1 && litres < 0.1) {
      attendant(up ? "Card's declined, bud." : "Cash only, bud. Card reader's dead.");
      if (!up) homeForCash();
      else {
        fuelStop.line = undefined;
        fuelStop.stopped = -FUEL_STOP.retry;
      }
      return;
    }
    drive.fuel += litres;
    inventory[purse] -= cost;
    if (want >= 1) attendant("There you go.");
    phone.notify("gas", want < 1 ? "the tank's already full" : `+${(litres / GALLON).toFixed(1)} gal, −$${cost.toFixed(2)}${up ? "" : " cash"}`
      + (litres < want - 0.5 ? ": all the money you had" : ""));
    fuelStop.done = true;
    fuelStop.target = undefined;
    if (destination && !destination.job) destination = route = undefined;
  };
  /**
   * His second errand, groceries (grocery.ts): whether it's done (rice or beans bought); the stores tried (closed); the
   * one he's headed for; what he's bought (his pantry: its nutrients, toward six months).
   */
  const groceryRun: {
    done: boolean; tried: Set<number>; target?: { osmId: number; name: string; ecef: Vec3 }; pantry: Pantry; next: number;
    bought?: boolean; carrying?: boolean; bags: number; at?: number; elsewhere?: boolean; better?: boolean;
  } = { done: false, tried: new Set(), pantry: emptyPantry(), next: 0, bags: 0 };
  /** Where H or T sent them (home, the truck), till they're there. */
  let quickNav: { name: "home" | "truck"; ecef: Vec3 } | undefined;
  /** The phone's battery (0..1): full outside a collapse; in one, PHONE_BATTERY's start as the grid goes down, draining since. */
  const phoneBattery = () => !collapse ? 1
    : Math.min(1, Math.max(0, PHONE_BATTERY.start - Math.max(0, gameTime().getTime() - collapse.start) / 3_600_000 / PHONE_BATTERY.hours));
  /** Whether the tub's done with: filling or filled, or past filling (no pressure; no house loaded out). */
  const tubDone = () => !prepper.supplies || prepper.supplies.filling || prepper.supplies.water > 0 || !waterPressure();
  /** A step's thought (THOUGHTS), the first time it comes. */
  const thinkOnce = (step: keyof typeof THOUGHTS) => {
    if (prepper.thought.has(step)) return;
    prepper.thought.add(step);
    think(THOUGHTS[step]);
  };
  /**
   * His front door in cell g (its doors' row): opening onto the house's ground floor, a unit of its own, its walls cut
   * for the doorway; g his house's cell from now. Whether it could.
   */
  const openHome = (g: CellGpu, row: number): boolean => {
    if (!g.shopUnits || !g.footprints || !g.doors || !g.unitLayouts) return false;
    g.shopUnits = withHome(g.shopUnits, g.footprints, g.doors, row);
    g.walls = wallGrid(g.footprints, g.doors, g.shopUnits, row);
    g.unitLayouts.push({ layout: "home", kind: "home", name: "home" });
    g.homeDoor = row;
    prepper.homeCell = g;
    return true;
  };
  /** Paying cash: the grid's down, the card readers dead. */
  const shopCash = () => !!collapse && light.mains === 0;
  /** The nearest grocer (a supermarket, a convenience store) not tried yet: headed for, the way there on the phone. */
  const nextGrocer = (vf: CellFrame, me: ArrayLike<number>) => {
    let best: { osmId: number; name: string; at: Vec3 } | undefined, bd = Infinity;
    for (const g of mapCells) {
      const p = g.pois, m = g.model;
      for (let i = 0; p && i < p.count; i++) {
        const kind = p.kinds[p.kind[i]!]!;
        if (!(kind in GROCERY_KINDS || kind === "fuel") || groceryRun.tried.has(p.osmId[i]!)) continue;
        // After a store too small: a supermarket that's open (with the grid down, one with a generator).
        if (groceryRun.better && (kind !== "supermarket" || !storeOpen(p.osmId[i]!, kind, light.mains > 0))) continue;
        const at = toView(m, p.x[i]!, p.y[i]!, 0), d = Math.hypot(at[0] - me[0]!, at[1] - me[1]!);
        if (d < bd) [best, bd] = [{ osmId: p.osmId[i]!, name: p.names[p.name[i]!] || "the store", at }, d];
      }
    }
    if (!best) return;
    const g = geo(vf, best.at);
    groceryRun.target = { osmId: best.osmId, name: best.name, ecef: geodeticToEcef({ ...g, h: groundAt(g.lat, g.lon) }) };
    destination = { name: best.name, ...g };
    route = undefined;
    phone.notify("groceries", `${best.name}, ${(bd / 1000).toFixed(1)} km: ${groceryRun.better ? "a supermarket, open" : "rice and beans, water if there's any left"}`);
  };
  /** Each frame, once the truck's topped off: headed for a grocer (none found yet: looked for every 2 s). */
  const shop4Groceries = (vf: CellFrame) => {
    if (!collapse || !fuelStop.done || groceryRun.done || groceryRun.target || performance.now() < groceryRun.next) return;
    groceryRun.next = performance.now() + 2000;
    const me = (drive ?? foot)?.pose(vf).pos;
    if (me) nextGrocer(vf, me);
  };
  /** Their flashlight (flashlight.ts): the prepper carries one; L clicks it, on foot. */
  const flashlight = createFlashlight();
  /** The last frame's time (performance.now() ms), for what runs down in real time; the game's clock then (ms). */
  let lastReal: number | undefined, lastGame: number | undefined;
  /** Whether there's water pressure: always with the grid up; down, for as long as the tower holds (PRESSURE_HOURS). */
  const waterPressure = () => !collapse || gameTime().getTime() - collapse.start < PRESSURE_HOURS * 3_600_000;
  /**
   * Whether the law still stands, in a collapse (the prepper's): before day 0, and for LAW_HOURS after (a placeholder
   * for its own clock, by place). Outside a collapse the sandbox's own rules (crime) hold.
   */
  const lawStands = () => !!collapse && gameTime().getTime() - collapse.start < LAW_HOURS * 3_600_000;
  /** When the next "man with a gun" call can come (performance.now() ms). */
  let gunCallNext = 0;
  /** The way there: found when (performance.now() ms), for driving or not; how far off it they were last frame (m). */
  let route: { way?: Route; driving: boolean; at: number; off: number; turns?: ReturnType<typeof turns> } | undefined;
  const dev = new DevPanel(gl);
  const paint = createPaint(gl);
  const menu = new Menu(canvas, {
    search: (q) => {
      const me = (drive ?? foot)?.pose(viewFrame(camera)).pos ?? [0, 0];
      return searchBusinesses(mapCells, [me[0], me[1]], q);
    },
    go: (b) => {
      const [lon, lat] = enuUnprojection(viewFrame(camera))(b.x, b.y);
      destination = { name: b.name, lat, lon };
      route = undefined;
      phone.notify("flooble maps", `directions to ${b.name}`);
    },
    address: () => openAddress(),
    stats: (on) => document.body.classList.toggle("stats", on),
    job: () => errand && `“${errand.job.line}”${errand.said ? ` “${errand.said}”` : ""}`,
    dropJob: () => {
      if (destination?.job) destination = route = undefined;
      errand = undefined;
      peopleView.releaseAll();
      showJob();
    },
    closed: () => wake(),
  });
  // A store's counter: buying, from their Vonmo balance, into their backpack.
  const shop = new Shop({
    money: () => (shopCash() ? inventory.cash : inventory.money),
    owned: (good) => owned(inventory, good),
    buy: (good) => {
      if (!buy(inventory, good, shopCash())) return false;
      // Groceries: into his pantry (its bars, on the counter), and a word on what he picked (that steak won't keep);
      // rice or beans bought and that errand's done. Anything else: on the phone.
      if (good.food) {
        stock(groceryRun.pantry, good as Grocery);
        groceryRun.bought = true;
        think((good as Grocery).says);
      } else phone.notify(shopCash() ? "wallet" : "vonmo", `−$${good.price.toLocaleString()} · ${good.name}`);
      return true;
    },
    cash: () => shopCash(),
    pantry: (here) => {
      const s = shares(groceryRun.pantry), n = nudge(groceryRun.pantry, here as Grocery[]);
      groceryRun.elsewhere = n.elsewhere;
      return { bars: NUTRIENTS.map((k) => ({ name: k.name, share: s[k.key] })), nudge: n.line };
    },
    done: () => {
      wake();
      canvas.requestPointerLock?.()?.catch?.(() => {});
      // Groceries bought: carried out in his arms, a bag to load in the truck.
      // Out of a grocer's, the errand's done: unless what he's short of isn't to be had there (a better store, then:
      // the nearest supermarket that's open, as the dark gas station's lesson).
      if (groceryRun.bought) [groceryRun.bought, groceryRun.carrying] = [false, true];
      if (groceryRun.at !== undefined && collapse && !groceryRun.done) {
        if (groceryRun.elsewhere) {
          think(THOUGHTS.betterStore);
          groceryRun.tried.add(groceryRun.at);
          [groceryRun.target, groceryRun.better] = [undefined, true];
        } else if (groceryRun.carrying) {
          groceryRun.done = true;
          groceryRun.target = undefined;
          if (destination && !destination.job) destination = route = undefined;
        }
      }
      groceryRun.at = undefined;
    },
  });
  // The phone (always), and the cells its map draws from (those ready, each frame).
  const phone = new Phone(document.body);
  // The car radio, on while driving, on the car's station (a carjacked one's: its owner's); R tunes it. The player's
  // own car is on theirs, kept for the session.
  const radio = new Radio((text) => phone.notify("radio", text));
  let playerStation = drawStation(new Rng(Date.now() >>> 0));
  const mapCells: CellGpu[] = [];
  let carriedSign: SignLayer | undefined;
  const carriedModel = new Float32Array(16), carriedTurn = new Float32Array(9), carriedShift = new Float32Array(3);
  // Swinging it: where it can hit (in their frame, and in the view frame), what it hit (traffic's smash, aim), and the
  // view → their frame transform; the car they drive (a model).
  const SIGN_POINTS = carriedSignPoints(), signPoints = new Float32Array(SIGN_POINTS.length), smashed = new Float64Array(10 + OWNER);
  const smashFrame = new Float64Array(16);
  let playerModel = PLAYER_MODEL;
  // How wanted they are; a crime at `at` (view frame) reported by whoever saw it (or heard it, within `heard` m: a
  // gunshot), through 911, if anyone did.
  const wanted = createWanted();
  const crime = (what: Crime, at: Vec3, heard = 0, victim = false) => {
    const local = (drive ?? foot)?.local, vf = viewFrame(camera);
    const toLocal = local && frameToFrame(vf, local.anchorFrame, witnessFrame);
    const blocked = (eye: Vec3, to: Vec3) => {
      if (!local || !toLocal) return false;
      const m = toLocal, p = (v: Vec3, w: number): Vec3 =>
        [0, 1, 2].map((k) => m[k]! * v[0] + m[4 + k]! * v[1] + m[8 + k]! * v[2] + w * m[12 + k]!) as Vec3;
      const [a, b] = [p(eye, 1), p(to, 1)], d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = Math.hypot(...d);
      return local.raycast(a, [d[0] / len, d[1] / len, d[2] / len], len).t < len - 1;
    };
    // The police see it: on the radio at once. Else whoever saw (or heard) it calls it in.
    const delay = pursuit?.sees(vf, at) ? 0 : peopleView.witness(at, SEEN, heard, blocked);
    if (delay < 0) return;
    report(wanted, what, delay, victim);
    if (what === "hitAndRun") hitAndRun = true;
    if (what === "copAttack") copAttacker = true;
  };

  /**
   * Jobs, each frame: someone hailing them with one, now and then (on foot, not wanted, none on); the offer gone once
   * they've walked off; at the meet, with what was asked, it's handed over and they're paid (a cash job, later).
   */
  const jobs = (dt: number, vf: CellFrame, me: readonly number[]) => {
    jobStep(dt, vf, me);
    showJob(vf, me);
  };
  /** m (level) from them to a place, and that as the card says it. */
  const away = (vf: CellFrame, me: readonly number[], p: { lat: number; lon: number }) => {
    const at = ecefToLocal(vf, geodeticToEcef({ lat: p.lat, lon: p.lon, h: 0 })), far = Math.hypot(at[0] - me[0]!, at[1] - me[1]!);
    return { far, km: far < 1000 ? `${Math.round(far / 10) * 10} m` : `${(far / 1000).toFixed(1)} km` };
  };
  const have = (): Have => ({ money: inventory.money, pistol: inventory.items.some((k) => ITEMS[k].gun?.handgun), stolenCar: !!drive && stolen, got: errand?.got, crates: drive ? cargo : 0 });
  // The job card, top middle, while there's a job: what they said, and what's left to do.
  const jobCard = document.querySelector<HTMLElement>("#job")!, jobSaid = jobCard.querySelector<HTMLElement>(".said")!;
  const jobTodo = jobCard.querySelector<HTMLElement>(".todo")!;
  let jobShown = "";
  const showJob = (vf?: CellFrame, me?: readonly number[]) => {
    let said = "", todo = "";
    if (errand) {
      const j = errand.job, m = errand.meet, t = errand.target;
      said = `“${j.line}”${errand.said ? ` “${errand.said}”` : ""}`;
      if (!m) todo = "Walk up to them and click to talk";
      else if (!vf || !me) todo = `${JOB_WANTS[j.kind](j)} to ${m.name}`;
      else if (t && !errand.got && j.kind === "unload") {
        const y = yardOf(vf), { km } = away(vf, me, t), inBed = `${cargo} of ${j.ask} loaded`;
        todo = !y ? `Find container ${j.box} at ${t.name} · ${km}`
          : !errand.opened ? `Pry open container ${j.box}: its doors face the street · ${Math.round(Math.hypot(doorway(y)[0] - me[0]!, doorway(y)[1] - me[1]!))} m`
          : holds() < j.ask ? `${inBed}. Your ride holds only ${holds()}: carjack a pickup and park it by the yard`
          : crateInArms ? `${inBed}. Carry it to your ${holds() === UNLOAD_AT.holds.truck ? "pickup" : "car"} and click to load`
          : `${inBed}. Take a crate from the container (click by it)`;
      } else if (t && !errand.got && j.kind === "pickup") {
        const { far, km } = away(vf, me, t), scene = far < 2000 && pickupScene(vf);
        const pilot = scene && Math.round(Math.hypot(scene.pilot[0] - me[0]!, scene.pilot[1] - me[1]!));
        todo = !scene ? `Meet the pilot at ${t.name} · ${km}`
          : !foot ? `The plane's ${pilot} m off (the pin): go up to the pilot on foot (F)` : `Walk up to the pilot and click to talk · ${pilot} m`;
      } else if (t && !errand.got) {
        // A heist, to do.
        const { far, km } = away(vf, me, t);
        todo = far > HOLDUP.reach ? `Hold up ${t.name} at gunpoint · ${km}`
          : !foot || !heldGun(inventory) ? "Go in on foot, gun in hand"
          : errand.holding > 0 ? `Holding them up… ${Math.ceil(HEIST.seconds - errand.holding)} s` : "Aim your gun to hold them up";
      } else if (t && wanted.stars > 0) {
        todo = `Lose the police (${"★".repeat(wanted.stars)}), then back to ${m.name}`;
      } else {
        const { far, km } = away(vf, me, m);
        todo = far < JOB.at
          ? (canDeliver(j, have()) ? "Handing it over…" : `You're here, but without ${JOB_WANTS[j.kind](j)}${j.kind === "boost" ? " (a carjacked one, and in it)" : ""}`)
          : `Bring ${JOB_WANTS[j.kind](j)} to ${m.name} · ${km}`;
      }
    }
    const shown = `${said}\n${todo}`;
    if (shown === jobShown) return;
    jobShown = shown;
    jobCard.hidden = !errand;
    jobSaid.textContent = said;
    jobTodo.textContent = todo;
  };
  // The world's ways in (airfields, sea ports): fetched once, the first time there's a job on.
  let gateways: Gateways | undefined, gatewaysAsked = false;
  const loadGateways = () => {
    if (gatewaysAsked) return;
    gatewaysAsked = true;
    fetch(`/world/gateways-v${GATEWAYS_VERSION}.arrow`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${r.status}`))))
      .then((b) => (gateways = gatewaysFromArrow(new Uint8Array(b))))
      .catch((e) => {
        console.warn("gateways:", e);
        const line = document.querySelector<HTMLElement>("#error")!;
        [line.textContent, line.hidden] = [`the ways in (airfields, ports) didn't load: ${e}`, false];
      });
  };
  /**
   * The big job after `done` (a heist, or a pickup: BIG's odds), from its contact at `meet`: somewhere to hold up near,
   * or a way in near (an airfield or a port, any of them); none (or the ways in not here yet), a heist, or nothing.
   */
  const bigJob = (vf: CellFrame, me: readonly number[], done: Job, meet: Place, kind: "heist" | "pickup" | "unload" = nextBig(jobRng, done.kind)): boolean => {
    if (kind !== "heist" && gateways) {
      // A way in: at an airfield, a pickup; at a port, an unload (`unload`: a port only).
      const g = gateways, here = geo(vf, me), [lo, hi, farthest] = PICKUP_AT.around, r = jobRng.next();
      const kinds = kind === "unload" ? [GATEWAY.port] : PICKUP_AT.kinds;
      let i = gatewayAround(g, here.lat, here.lon, lo, hi, kinds, r);
      if (i < 0) i = gatewayAround(g, here.lat, here.lon, lo, farthest, kinds, r);  // the back of beyond
      if (i >= 0) {
        const port = g.kind[i] === GATEWAY.port, name = g.name[i]!;
        const next = port ? unloadJob(jobRng, done, name) : pickupJob(jobRng, done, name, false);
        errand = { job: next, meet, target: { name, lat: g.lat[i]!, lon: g.lon[i]! }, said: meetLine(jobRng, next, meet.name), got: false, holding: 0 };
        if (port) [errand.opened, errand.inBox] = [false, next.ask];
        else for (const line of PILOT(next)) void prepare(line, { seed: seedOf(name) });  // the pilot's lines, made ahead
        destination = { ...errand.target!, job: true };
        route = undefined;
        say(next.contact, next.line);
        phone.notify("job", port ? `container ${next.box} at ${name}` : `pick up at ${name}`);
        return true;
      }
    }
    const [lo, hi] = HOLDUP.target, b = placeAround(mapCells, [me[0]!, me[1]!], lo, hi, jobRng.next(), HOLDUP.kinds);
    if (!b) return false;
    const [lon, lat] = enuUnprojection(vf)(b.x, b.y), next = heistJob(jobRng, done, b.name);
    errand = { job: next, meet, target: { name: b.name, lat, lon }, said: meetLine(jobRng, next, meet.name), got: false, holding: 0 };
    for (const line of TELLER) void prepare(line, { seed: seedOf("Teller") });  // made ahead
    destination = { ...errand.target!, job: true };
    route = undefined;
    say(next.contact, next.line);
    phone.notify("job", `hold up ${b.name}`);
    return true;
  };
  /**
   * A pickup's scene, while it's waiting (in the view frame): the plane, parked at the way in's point facing a way of
   * its own (by its name), on the ground once the cell under it is loaded; its pilot off its right wing, facing it.
   */
  const pickupScene = (vf: CellFrame) => {
    const t = errand?.target;
    if (!t || errand?.job.kind !== "pickup" || errand.got || !streamer.get(cellFromLatLon(t.lat, t.lon, CELL_LEVEL))) return undefined;
    const h = groundAt(t.lat, t.lon), plane = ecefToLocal(vf, geodeticToEcef({ lat: t.lat, lon: t.lon, h }));
    let hash = 0;
    for (const ch of t.name) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
    const heading = (hash / 2 ** 32) * 2 * Math.PI, fwd: Vec3 = [Math.cos(heading), Math.sin(heading), 0];
    const [rx, ry] = [fwd[1], -fwd[0]], side = PICKUP_AT.side;
    const pilot: Vec3 = [plane[0] + rx * side, plane[1] + ry * side, plane[2]];
    return { plane: plane as Vec3, fwd, pilot, pilotFwd: [-rx, -ry, 0] as Vec3, seed: hash };
  };
  /**
   * An unload's yard, in the view frame: found once the port's ground is loaded (the street nearest the port's point,
   * then on toward it), and kept.
   */
  const yardOf = (vf: CellFrame): Yard | undefined => {
    const t = errand?.target;
    if (!t || errand?.job.kind !== "unload" || !streamer.get(cellFromLatLon(t.lat, t.lon, CELL_LEVEL))) return undefined;
    if (!errand.yard) {
      const p = ecefToLocal(vf, geodeticToEcef({ lat: t.lat, lon: t.lon, h: groundAt(t.lat, t.lon) })), road = nearestRoad(mapCells, p, 0);
      if (!road) return undefined;
      const [dx, dy] = [p[0] - road[0], p[1] - road[1]], dl = Math.hypot(dx, dy), u: [number, number] = dl > 1 ? [dx / dl, dy / dl] : [1, 0];
      const g = geo(vf, [road[0] + u[0] * (UNLOAD_AT.back + CONTAINER.length / 2), road[1] + u[1] * (UNLOAD_AT.back + CONTAINER.length / 2)]);
      errand.yard = { ...g, h: groundAt(g.lat, g.lon), u, seed: Math.round(t.lat * 1e4) ^ Math.round(t.lon * 1e4) };
    }
    const y = errand.yard;
    return { at: ecefToLocal(vf, geodeticToEcef({ lat: y.lat, lon: y.lon, h: y.h })) as Vec3, u: y.u, seed: y.seed };
  };
  /** How many crates the vehicle they have holds (driving it, or parked by them): a pickup's bed, else a trunk. */
  const holds = () => ((drive?.car.spec ?? foot?.car?.spec) === PICKUP_TRUCK ? UNLOAD_AT.holds.truck : UNLOAD_AT.holds.car);
  /** A click at the yard: the doors pried open (a crime, if seen), a crate taken up, or one loaded into their vehicle. */
  const cargoAction = (what: "open" | "crate" | "load", me: Vec3) => {
    if (!errand) return;
    if (what === "open") {
      errand.opened = true;
      thwack();
      crime("vandalism", me);
    } else if (what === "crate") {
      errand.inBox = (errand.inBox ?? 1) - 1;
      crateInArms = true;
    } else if (cargo < holds()) {
      cargo++;
      crateInArms = false;
    } else {
      phone.notify("job", `it's full: it holds ${holds()}. you need a pickup`);
    }
  };
  /** Talking to the pilot: the package handed over; back to the meet. */
  const takePackage = () => {
    if (!errand?.meet) return;
    const scene = pickupScene(viewFrame(camera));
    errand.got = true;
    say("Pilot", PILOT(errand.job)[1], scene && standing(scene.pilot), { seed: seedOf(errand.target?.name ?? "") });
    phone.notify("job", `the package · back to ${errand.meet.name}`);
    destination = { ...errand.meet, job: true };
    route = undefined;
  };
  /** A pickup's package lost (busted, dead): the job with it. */
  const losePackage = () => {
    crateInArms = false;
    cargo = 0;
    const lost = errand && ((errand.job.kind === "pickup" && errand.got) || (errand.job.kind === "unload" && errand.opened));
    if (!lost) return;
    phone.notify("text", `${errand!.job.contact}: you lost my ${errand!.job.kind === "unload" ? "crates" : "package"}?? we're done`);
    errand = undefined;
    if (destination?.job) destination = route = undefined;
  };
  const jobStep = (dt: number, vf: CellFrame, me: readonly number[]) => {
    if (payBack && (payBack.in -= dt) <= 0) {
      const paid = payout(jobRng, payBack.job);
      if (paid > 0) {
        inventory.money += paid;
        phone.notify("vonmo", `+$${paid.toLocaleString()} · the deal went down`);
      } else {
        phone.notify("text", "deal went bad. your money's gone, sorry");
      }
      payBack = undefined;
    }
    if (!errand && jobStart && foot && (jobStartIn -= dt) <= 0) {
      jobStartIn = 1;
      loadGateways();
      // Straight into a job (job=): hailed with it, or (a big one) given one, its meet the nearest place, once there's
      // somewhere to do it (and, for a pickup, the ways in are here).
      if (jobStart === "heist" || jobStart === "pickup" || jobStart === "unload") {
        // The meet: the nearest named place (none near, right here).
        if (jobStart !== "heist" && !gateways) return;
        const near = nearestPlace(mapCells, [me[0]!, me[1]!], JOB.startMeet), here = geo(vf, me);
        const [lon, lat] = near ? enuUnprojection(vf)(near.x, near.y) : [here.lon, here.lat];
        if (!bigJob(vf, me, offerJob(jobRng), { name: near?.name ?? "where you started", lat, lon }, jobStart)) return;
      } else if (!offer(vf, me, offerJob(jobRng, undefined, jobStart), 0, 60)) {
        return;
      }
      jobStart = undefined;
      return;
    }
    if (!errand && hailing) {
      // Their lines made: someone near hails them (none, the job's gone).
      if (!hailing.ready || !foot) return;
      const h = hailing, i = peopleView.hail([me[0]!, me[1]!, me[2] ?? 0], h.near, h.far, JOB.wait, h.voice.woman);
      hailing = undefined;
      if (i < 0) return;
      errand = { job: h.job, got: false, holding: 0, voice: h.voice, offer: h.offer };
      say("Stranger", h.job.line, person(i), h.voice);
      return;
    }
    if (!errand) {
      if (!foot || jail || wanted.stars > 0 || !showPeople || (hailIn -= dt) > 0) return;
      hailIn = JOB.every[0] + (JOB.every[1] - JOB.every[0]) * jobRng.next();
      offer(vf, me, offerJob(jobRng, lastJob), JOB.near, JOB.far);
      loadGateways();
      return;
    }
    if (!errand.meet) {
      if (!peopleView.anyWaiting) errand = undefined;  // they gave up on them, walked on (or were hurt)
      return;
    }
    const job = errand.job, t = errand.target;
    if (t && !errand.got && job.kind === "unload") {
      // An unload: done at the yard by clicks; once all its crates are in, back to the meet.
      if (cargo < job.ask) return;
      errand.got = true;
      phone.notify("job", `all ${job.ask} crates in · back to ${errand.meet.name}`);
      destination = { ...errand.meet, job: true };
      route = undefined;
      return;
    }
    if (t && !errand.got && job.kind === "pickup") {
      // A pickup: the pilot waits by their plane; on foot, they call out (the package is theirs once they talk).
      const scene = pickupScene(vf);
      if (scene && foot && Math.hypot(scene.pilot[0] - me[0]!, scene.pilot[1] - me[1]!) < PICKUP_AT.hail) say("Pilot", PILOT(job)[0], standing(scene.pilot), { seed: seedOf(t.name) });
      return;
    }
    if (t && !errand.got) {
      // A heist: on foot there, a gun aimed, held a few seconds; the take is theirs, the alarm goes off, everyone runs.
      if (away(vf, me, t).far > HOLDUP.reach || !foot?.aiming || !heldGun(inventory)) {
        errand.holding = 0;
        return;
      }
      errand.holding += dt;
      say("Teller", TELLER[0]);
      if (errand.holding < HEIST.seconds) return;
      const take = heistTake(jobRng, job);
      [errand.got, job.ask] = [true, heistCut(take)];
      inventory.money += take;
      phone.notify("vonmo", `+$${take.toLocaleString()} · the take`);
      say("Teller", TELLER[1]);
      report(wanted, "robbery", HOLDUP.alarm);
      peopleView.scare([me[0]!, me[1]!, me[2] ?? 0], HOLDUP.scare, SCARED.seconds);
      destination = { ...errand.meet, job: true };
      route = undefined;
      return;
    }
    if (away(vf, me, errand.meet).far > JOB.at) return;
    if (t && wanted.stars > 0) {
      say(job.contact, "you brought the cops here? lose them first");
      return;
    }
    if (!canDeliver(job, have())) {
      say(job.contact, job.kind === "boost" ? "where's the car?" : job.kind === "piece" ? "you got the piece?" : `you got the $${job.ask}?`);
      return;
    }
    // Handed over.
    if (job.kind === "cash") {
      inventory.money -= job.ask;
      payBack = { in: JOB.payBack, job };
      phone.notify("vonmo", `−$${job.ask} · for the deal`);
    } else if (job.kind === "heist") {
      inventory.money -= job.ask;
      phone.notify("vonmo", `−$${job.ask.toLocaleString()} · ${job.contact}'s cut`);
    } else if (job.kind === "unload") {
      cargo -= job.ask;
      inventory.money += job.pay;
      phone.notify("vonmo", `+$${job.pay.toLocaleString()} · for ${job.ask} crates`);
    } else {
      if (job.kind === "boost" && drive) {
        // Out of the car, on foot beside it; it's theirs now (gone).
        const car = drive.parked();
        foot = onFoot(new OnFoot(car.lat, car.lon, car.heading, loaded));
        drive = undefined;
        stolen = false;
        cargo = 0;
      } else if (job.kind === "piece") {
        drop(inventory, inventory.items.indexOf("pistol"));
      }
      inventory.money += job.pay;
      phone.notify("vonmo", `+$${job.pay.toLocaleString()} · for ${JOB_WANTS[job.kind](job)}`);
    }
    if (destination?.job) destination = route = undefined;
    lastJob = job.kind;
    rep++;
    // Done well: the next one, bigger, from them; none to be had near, they'll be in touch.
    const meet = errand.meet;
    errand = undefined;
    if (!bigJob(vf, me, job, meet)) say(job.contact, job.kind === "cash" ? "good. you'll get it back when it's done" : "nice. pleasure doing business");
  };
  /**
   * A stranger's job, to be offered (hailing): where they'll say to bring it (a business near; none, no job), their
   * voice, and their lines being made. Whether there's one.
   */
  const offer = (vf: CellFrame, me: readonly number[], job: Job, near: number, far: number): boolean => {
    const [lo, hi] = JOB.meet, b = placeAround(mapCells, [me[0]!, me[1]!], lo, hi, jobRng.next());
    if (!b) return false;
    const [lon, lat] = enuUnprojection(vf)(b.x, b.y), said = meetLine(jobRng, job, b.name);
    const voice: Voice = { seed: (jobRng.next() * 2 ** 32) >>> 0, woman: jobRng.next() < 0.5 };
    const h = { job, voice, offer: { meet: { name: b.name, lat, lon }, said }, near, far, ready: false };
    hailing = h;
    void Promise.all([prepare(job.line, voice), prepare(said, voice)]).then(() => (h.ready = true));
    return true;
  };
  const speakerAt = new Float64Array(3);
  /** Where a speaker is, for their bubble: person i (followed as they walk on), or someone standing still at p (view frame). */
  const person = (i: number): Anchor => () => (peopleView.at(i, speakerAt) ? speakerAt : undefined);
  const standing = (p: Vec3): Anchor => {
    const e = localToEcef(viewFrame(camera), p);
    return () => ecefToLocal(viewFrame(camera), e);
  };
  /** The yard (an unload's), its crates, a crate in their arms, and those in their pickup's bed: drawn. */
  const drawCargo = (f: Parameters<typeof cargoRenderer.draw>[0], vf: CellFrame, sun: Parameters<typeof cargoRenderer.draw>[1]) => {
    cargoInstances.count.fill(0);
    const y = yardOf(vf);
    if (y && errand) {
      yardContainers(y, !!errand.opened, cargoInstances, addCar);
      for (let k = 0; k < (errand.inBox ?? 0); k++) addCar(cargoInstances, CRATE_MODEL, cratePose(y, k));
    }
    // A pose's frame: right (level), ahead, up; a crate held across it, `ahead` on and `up` above its foot.
    const across = (p: { pos: Vec3 | number[]; fwd: Vec3 | number[] }, x: number, ahead: number, up: number) => {
      const fl = Math.hypot(p.fwd[0]!, p.fwd[1]!) || 1, [fx, fy] = [p.fwd[0]! / fl, p.fwd[1]! / fl], [rx, ry] = [fy, -fx];
      return { pos: [p.pos[0]! + rx * x + fx * ahead, p.pos[1]! + ry * x + fy * ahead, p.pos[2]! + up] as Vec3, fwd: [rx, ry, 0] as Vec3 };
    };
    if (crateInArms && foot) addCar(cargoInstances, CRATE_MODEL, across(foot.pose(vf), 0, 0.45, 0.75));
    const car = holds() === UNLOAD_AT.holds.truck ? (drive?.pose(vf) ?? foot?.carPose(vf)) : undefined, B = UNLOAD_AT.bed;
    for (let k = 0; car && k < cargo; k++) {
      addCar(cargoInstances, CRATE_MODEL, across(car, 0, B.rows[k % B.rows.length]!, B.floor + CRATE.height * Math.floor(k / B.rows.length)));
    }
    if (cargoInstances.count.some((n) => n > 0)) cargoRenderer.draw(f, sun, ROAD_BIAS, cargoInstances);
  };

  // The police: units after them while they're wanted (more, the more stars), from the patrols near, else the nearest
  // station; where they were last known (where a report put them, or a unit saw them) is where they make for. Seeing
  // them stops the stars cooling off. Stopped by them, seen, they're busted: to jail at the nearest station, their guns
  // taken, for SENTENCE s a star; then out onto the street outside.
  let pursuit: Pursuit | undefined;
  let lastKnown: { lat: number; lon: number } | undefined;
  let policeSeen = false, nearCount = 0, dispatchIn = 0, calledOff = 0, lastStars = 0;
  let hitAndRun = false;  // a hit-and-run of theirs has been reported (till their stars are gone)
  let copAttacker = false;  // an attack of theirs on an officer has been reported (as long)
  let ramIn = 0;          // s till a unit running them down can hurt them again
  /** The car of the unit nearest them (view frame), for the way a ram threw them. */
  const nearestUnit = (vf: CellFrame, me: Vec3): Vec3 => {
    let best: Vec3 = me, bd = Infinity;
    pursuit?.each(vf, (pos) => {
      const d = Math.hypot(pos[0] - me[0], pos[1] - me[1]);
      if (d < bd) [best, bd] = [pos, d];
    });
    return best;
  };
  let jail: { until: number; lat: number; lon: number } | undefined;
  const taken = new Float64Array(5), policeNear = new Float64Array(5 * 260);
  const geo = (vf: CellFrame, p: readonly number[]) => {
    const [lon, lat] = enuUnprojection(vf)(p[0]!, p[1]!);
    return { lat, lon };
  };
  const police = (dt: number, vf: CellFrame, me: Vec3): boolean => {
    pursuit ??= new Pursuit(loaded);
    if (wanted.stars > lastStars) lastKnown = geo(vf, me);  // a report got through: where they are
    lastStars = wanted.stars;
    if (wanted.stars === 0) {
      hitAndRun = copAttacker = false;
      calledOff += dt;
      if (calledOff > CALL_OFF) pursuit.clear();
      return false;
    }
    calledOff = 0;
    // More units, as many as the stars call for: the nearest patrol first, else from the nearest station.
    dispatchIn -= dt;
    if (pursuit.count < UNITS[wanted.stars]! && dispatchIn <= 0) {
      dispatchIn = DISPATCH_EVERY;
      if (traffic.takePolice(me, PATROL_REACH, taken)) {
        const [x, y, z, fx, fy] = taken, g = geo(vf, [x!, y!]);
        pursuit.add(vf, [x!, y!, z!], fx!, fy!, g.lat, g.lon);
      } else {
        const from = stationRoad(mapCells, me);
        if (from) {
          const g = geo(vf, from), [dx, dy] = [me[0] - from[0], me[1] - from[1]], dl = Math.hypot(dx, dy) || 1;
          pursuit.add(vf, [from[0], from[1], me[2]], dx / dl, dy / dl, g.lat, g.lon);
        }
      }
    }
    // A patrol that sees them joins, though as many are after them as the stars call for: in place of the unit farthest
    // off that doesn't see them.
    const spare = pursuit.count >= UNITS[wanted.stars]! ? pursuit.spare(vf, me) : -1;
    if (spare >= 0 && traffic.takePolice(me, SIGHT, taken, (at) => pursuit!.carSees(vf, at, me))) {
      pursuit.letGo(spare);
      const [x, y, z, fx, fy] = taken, g = geo(vf, [x!, y!]);
      pursuit.add(vf, [x!, y!, z!], fx!, fy!, g.lat, g.lon);
    }
    // Them, and what they bump into: the traffic near, the player's car.
    policeNear.set(nearCars.subarray(0, 5 * nearCount));
    let k = nearCount;
    if (drive) {
      const p = drive.pose(vf), fl = Math.hypot(p.fwd[0], p.fwd[1]) || 1;
      policeNear.set([p.pos[0], p.pos[1], p.pos[2], p.fwd[0] / fl, p.fwd[1] / fl], 5 * k++);
    }
    const goal = lastKnown ? ecefToLocal(vf, geodeticToEcef({ ...lastKnown, h: 0 })) : me;
    const speed = drive ? Math.abs(drive.kmh / 3.6) : 0;
    // A threat to them: a gun aimed at them, armed and on the run (three stars or more), a hit-and-run driver; whoever's
    // attacked one of them, armed (a gun, or a street sign to swing) or driving.
    let aimed = false;
    if (foot?.aiming) {
      const { from, d } = foot.crosshairRay(), m = frameToFrame(foot.local.anchorFrame, vf, smashFrame);
      const at = (p: number[], w: number) => [0, 1, 2].map((k) => m[k]! * p[0]! + m[4 + k]! * p[1]! + m[8 + k]! * p[2]! + w * m[12 + k]!) as Vec3;
      aimed = pursuit.hits(vf, at(from, 1), at(d, 0), SIGHT);
    }
    if (aimed && wanted.stars < CRIMES.menacing && !calling(wanted)) crime("menacing", me);
    const running = !!foot && Math.hypot(foot.walker.vx, foot.walker.vy) > 1;
    const armed = !!foot && (!!heldGun(inventory) || !!foot.carrying);
    const threat = aimed || (wanted.stars >= 3 && !!foot && !!heldGun(inventory) && running) || (!!drive && (hitAndRun || copAttacker))
      || (copAttacker && armed);
    const { seen, busted, rammed } = pursuit.step(dt, vf, me, [goal[0], goal[1], me[2]], !!drive, speed, threat, mapCells, policeNear, k);
    if (seen) lastKnown = geo(vf, me);
    // Run down by a unit: fast, it kills them (thrown as anyone run over is); slower, a heart (once a ram).
    ramIn -= dt;
    if (rammed > RAMMED.hurts && ramIn <= 0) {
      ramIn = RAMMED.again;
      const near = nearestUnit(vf, me), blow = 0.5 * SCATTER.mass * (RUN_OVER.thrown * rammed) ** 2;
      if (rammed > RAMMED.kills) fall(vf, me, near, blow);
      else hurt(vf, me, near);
      thwack();
      if (dead) return false;
    }
    if (busted) {
      bust(vf, me);
      return false;
    }
    // A threat, the officers out shoot (at them, or their car).
    if (threat) {
      if (seen) say("Police", aimed ? "Drop the weapon!" : drive ? "Stop the car!" : heldGun(inventory) ? "Stop! Drop the gun!" : "Drop it! Drop it now!");
      pursuit.shoot(dt, vf, me, performance.now() - lastShot < GUNFIGHT * 1000, (from, hit) => {
        const miss = () => (Math.random() - 0.5) * 3, to: Vec3 = hit ? [me[0], me[1], me[2] + 1.2] : [me[0] + miss(), me[1] + miss(), me[2] + 2 * Math.random()];
        effects.shot(toEcef(vf, from), toEcef(vf, to), hit, performance.now() / 1000);
        gunshot("pistol");
        if (hit) hurt(vf, me, from, "handgun");
      });
    }
    return seen;
  };
  /**
   * Whoever's standing their ground against them (an armed driver whose car they took, FIGHT): kept at it while they
   * see them (within FIRE.range, nothing but cars between: glass), firing as an officer under fire does.
   */
  const fightBack = (dt: number, vf: CellFrame, me: Vec3) => {
    const local = (drive ?? foot)?.local;
    if (!local || dead) return;
    const m = frameToFrame(vf, local.anchorFrame, fightFrame), c = peopleView.people.c;
    const L = (p: Vec3): Vec3 => [0, 1, 2].map((k) => m[k]! * p[0] + m[4 + k]! * p[1] + m[8 + k]! * p[2] + m[12 + k]!) as Vec3;
    peopleView.fighters((i, at) => {
      const [dx, dy] = [me[0] - at[0], me[1] - at[1]], d = Math.hypot(dx, dy);
      if (d > FIRE.range || dead) return;
      const [a, b] = [L([at[0], at[1], at[2] + 1.6]), L([me[0], me[1], me[2] + 1])];
      const to: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], tl = Math.hypot(...to);
      if (local.raycast(a, [to[0] / tl, to[1] / tl, to[2] / tl], tl, false).t < tl - 1) return;
      peopleView.holdGround(i, FIGHT.hold, FIGHT.first);
      c.fireIn[i]! -= dt;
      if (c.fireIn[i]! > 0) return;
      c.fireIn[i] = FIRE.every * (2 / 3 + (2 / 3) * Math.random());
      const odds = FIRE.gunfight * (d < FIRE.close ? FIRE.near : d > FIRE.distant ? FIRE.far : 1), hit = Math.random() < odds;
      // From the muzzle: arm's length toward them, off the right shoulder.
      const [fx, fy] = [dx / (d || 1), dy / (d || 1)], from: Vec3 = [at[0] + fy * 0.24 + fx * 0.6, at[1] - fx * 0.24 + fy * 0.6, at[2] + 1.38];
      const miss = () => (Math.random() - 0.5) * 3, aim: Vec3 = hit ? [me[0], me[1], me[2] + 1.2] : [me[0] + miss(), me[1] + miss(), me[2] + 2 * Math.random()];
      effects.shot(toEcef(vf, from), toEcef(vf, aim), hit, performance.now() / 1000);
      gunshot("pistol");
      peopleView.scare(at, SCARED.shot, SCARED.seconds);
      if (hit) hurt(vf, me, from, "handgun");
    });
  };
  const fightFrame = new Float64Array(16);
  /** A point in the view frame, in ECEF. */
  const toEcef = (vf: CellFrame, p: Vec3): Vec3 =>
    [0, 1, 2].map((k) => vf.origin[k]! + vf.east[k]! * p[0] + vf.north[k]! * p[1] + vf.up[k]! * p[2]) as Vec3;
  /** Their guns, ammo and suppressors taken (busted, or dead). */
  const disarm = () => Object.assign(inventory, {
    items: ["hands"], rounds: [0], selected: 0, reloading: 0, ammo: { "9mm": 0, "300blk": 0, "556": 0 }, suppressors: { "9mm": false, "300blk": false, "556": false },
  });
  // Their health, in hearts (the Flipbit's), healing a heart every HEAL s while no one's after them.
  let hearts = HEARTS, healIn = HEAL, lastShot = -Infinity;  // performance.now() ms of their last shot
  /** Hit by a shot from `from` (view frame): a heart gone (the screen flashes red); none left, they fall. */
  const hurt = (vf: CellFrame, me: Vec3, from: Vec3, round?: "handgun" | "rifle") => {
    // Armor stops a round (not a car) where it covers them (ARMOR: the torso's share of hits); it still hurts. Soft
    // armor (IIIA) a handgun's; plates (Level IV) a rifle's too.
    const covered = !!round && (has(inventory, "plates") || (round === "handgun" && has(inventory, "armor")));
    if (covered && Math.random() < ARMOR.stops) {
      hurtFlash.classList.add("hit");
      requestAnimationFrame(() => requestAnimationFrame(() => hurtFlash.classList.remove("hit")));
      phone.notify("flipbit", has(inventory, "plates") ? "hit in the plate: it held" : "hit in the vest: it held");
      return;
    }
    hearts--;
    healIn = HEAL;
    hurtFlash.classList.add("hit");
    requestAnimationFrame(() => requestAnimationFrame(() => hurtFlash.classList.remove("hit")));
    if (hearts > 0) phone.notify("flipbit", "heart rate spiking: you're hit");
    else fall(vf, me, from);
  };
  // Dead: their parts where they fell, flying as anyone's do (from the shot that did it); the camera rising over them,
  // "busted", for DEATH s; then they wake up at the nearest hospital.
  let dead: { lat: number; lon: number; h: number; heading: number; bx: number; by: number; seed: number; since: number; blow: number } | undefined;
  const busted = document.querySelector<HTMLElement>("#busted")!;
  /** Down, in pieces (by a blow of `blow` J from `from`): their stars, the units and their guns gone. */
  const fall = (vf: CellFrame, me: Vec3, from: Vec3, blow = DEATH_BLOW) => {
    const heading = foot ? yawPitch(camera.rot)[0] + Math.PI / 2 : drive?.car.heading ?? 0;
    // The blow, from the shot's way, in their frame (right, ahead).
    const [dx, dy] = [me[0] - from[0], me[1] - from[1]], dl = Math.hypot(dx, dy) || 1, [fx, fy] = [Math.cos(heading), Math.sin(heading)];
    const [wx, wy] = [dx / dl, dy / dl];
    dead = { ...geo(vf, me), h: me[2], heading, bx: wx * fy - wy * fx, by: wx * fx + wy * fy, seed: (Math.random() * 2 ** 32) >>> 0, since: 0, blow };
    Object.assign(wanted, createWanted());
    pursuit?.clear();
    lastKnown = undefined;
    disarm();
    losePackage();
    drive = foot = undefined;
    busted.hidden = false;
  };
  /** The camera over where they fell, `t` s on: rising and circling, looking down at them. */
  const deathCamera = (d: NonNullable<typeof dead>): GlobeCamera => {
    const t = d.since, yaw = d.heading + 0.35 * t, pitch = -(0.55 + 0.45 * Math.min(1, t / 3)), dist = Math.min(16, 3 + 4 * t);
    const [ex, ey] = [-Math.cos(yaw) * Math.cos(pitch) * dist, -Math.sin(yaw) * Math.cos(pitch) * dist];
    const [lon, lat] = enuUnprojection(enuFrame({ lat: d.lat, lon: d.lon, h: 0 }))(ex, ey);
    return { lat, lon, h: d.h + 0.5 - Math.sin(pitch) * dist, rot: fromYawPitch(yaw - Math.PI / 2, pitch) };
  };
  /** Up again: at the nearest hospital, healed. */
  const wakeUp = () => {
    if (!dead) return;
    const vf = viewFrame(camera), me = ecefToLocal(vf, geodeticToEcef({ lat: dead.lat, lon: dead.lon, h: dead.h }));
    const at = nearestPoi(mapCells, me, HOSPITALS) ?? nearestStation(mapCells, me) ?? me, road = nearestRoad(mapCells, at, 0) ?? at, g = geo(vf, road);
    dead = undefined;
    busted.hidden = true;
    foot = onFoot(new OnFoot(g.lat, g.lon, 0, loaded));
    hearts = HEARTS;
    phone.notify("flipbit", "you woke up at the hospital");
  };
  const hurtFlash = document.querySelector<HTMLElement>("#hurt")!;
  /** Busted: their stars and the units gone, their guns taken; into a cell at the nearest station. */
  const bust = (vf: CellFrame, me: Vec3) => {
    const stars = wanted.stars;
    Object.assign(wanted, createWanted());
    pursuit?.clear();
    lastKnown = undefined;
    disarm();
    losePackage();
    const at = nearestStation(mapCells, me) ?? me, g = geo(vf, at);
    drive = undefined;
    foot = onFoot(new OnFoot(g.lat, g.lon, 0, loaded));
    jail = { until: performance.now() + SENTENCE * stars * 1000, ...g };
    phone.notify("scanner", `busted: ${SENTENCE * stars} s in jail`);
  };
  /** In jail: kept in a cell; their time served, out onto the street outside. */
  const serve = () => {
    if (!jail || !foot) return;
    const w = foot.walker, r = Math.hypot(w.x, w.y);
    if (r > CELL) [w.x, w.y] = [(w.x * CELL) / r, (w.y * CELL) / r];
    if (performance.now() < jail.until) return;
    const vf = viewFrame(camera), here = ecefToLocal(vf, geodeticToEcef({ lat: jail.lat, lon: jail.lon, h: 0 }));
    const out = nearestRoad(mapCells, here, 0), g = out ? geo(vf, out) : jail;
    foot = onFoot(new OnFoot(g.lat, g.lon, 0, loaded));
    jail = undefined;
    phone.notify("scanner", "released");
  };
  const witnessFrame = new Float64Array(16);
  /**
   * A stopped car (as traffic writes it, view frame): its driver bolts onto the sidewalk beside it, running from them
   * (or, armed, stands their ground: FIGHT); everyone near runs too.
   */
  const bail = (foot: OnFoot, vf: CellFrame, car: Float64Array) => {
    const [x, y, z, , , , cell, edge, dir, s] = car, me = foot.pose(vf).pos;
    if (params.has("fightback")) car[10 + 5] = 1;  // every driver armed (ownerOf's armed)
    peopleView.bolt(cell!, edge!, dir!, s!, me, SCARED.bolt, car.subarray(10, 10 + OWNER), FIGHT);
    peopleView.scare([x!, y!, z!], SCARED.near, SCARED.seconds);
  };
  // People (P): rows of them walking the sidewalks.
  const personRenderer = createPersonRenderer(gl, personMesh(), peoplePalette());
  const personInstances: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 64), count: 0 };
  const womanRenderer = createPersonRenderer(gl, womanMesh(), peoplePalette());
  // The broken: men's and women's figures part by part, and where each part's middle is as they stand.
  const manPartsRenderer = createPartsRenderer(gl, personMesh(), peoplePalette());
  const womanPartsRenderer = createPartsRenderer(gl, womanMesh(), peoplePalette());
  const manParts = emptyParts(), womanParts = emptyParts(), PART_MIDS = [partMids(personMesh()), partMids(womanMesh())] as const;
  // Their own, and the officers' figures.
  const playerPartsRenderer = createPartsRenderer(gl, playerMesh(), peoplePalette());
  const playerParts = emptyParts(), PLAYER_MIDS = partMids(playerMesh()), deadPart = new Float64Array(12);
  const officerRenderer = createPersonRenderer(gl, officerMesh(), peoplePalette());
  const officersPlain: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 8), count: 0 };
  const officersArmed: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 8), count: 0 };
  // Civilians standing their ground, gun up (their pistols, drawn with them).
  const civilianGuns: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 8), count: 0 };
  const officerPartsRenderer = createPartsRenderer(gl, officerMesh(), peoplePalette());
  const officerParts = emptyParts(), OFFICER_MIDS = partMids(officerMesh());
  const womanInstances: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 64), count: 0 };
  // Vagrants: around the places that draw them, roaming anywhere.
  const vagrantRenderer = createPersonRenderer(gl, vagrantMesh(), peoplePalette());
  const vagrantInstances: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 64), count: 0 };
  // The player on foot.
  const playerRenderer = createPersonRenderer(gl, playerMesh(), peoplePalette());
  /** …without a backpack (they've none: the prepper's, until he finds it in his truck); with a helmet, night vision on. */
  const unpackedRenderer = createPersonRenderer(gl, playerMesh(false), peoplePalette());
  const helmetRenderer = createPersonRenderer(gl, playerMesh(true, true), peoplePalette());
  const playerInstances: PersonInstances = { data: new Float32Array(PERSON_STRIDE), count: 0 };
  // What's in their hand (drawn with them), and what shots leave behind.
  const pistolRenderer = createPersonRenderer(gl, pistolMesh(), peoplePalette());
  // The player's guns, without a suppressor and with one.
  const pistolRenderers = [false, true].map((s) => createPersonRenderer(gl, pistolMesh(s), peoplePalette()));
  const rifleRenderers = [false, true].map((s) => createPersonRenderer(gl, rifleMesh(s), peoplePalette()));
  const rifleCarryRenderers = [false, true].map((s) => createPersonRenderer(gl, rifleCarryMesh(s), peoplePalette()));
  const slingRenderer = createPersonRenderer(gl, slingMesh(), peoplePalette());
  const effects = new Effects(), effectsLayer = createEffectsLayer(gl);
  const contrails = emptyContrails();
  const contrailLayer = showPlanes ? createContrailLayer(gl) : undefined;
  const sunLayer = createSunLayer(gl);
  const starsLayer = createStarsLayer(gl, brightStars());
  const nods = createNods(canvas);
  const lamplight = createLamplight(gl);
  const beacons = createBeaconsLayer(gl);
  const skyLayer = createSkyLayer(gl, [GROUND[3 * 3]!, GROUND[3 * 3 + 1]!, GROUND[3 * 3 + 2]!]);  // grass: KINDS' 4th
  // Fair-weather clouds from the real weather; none with the fixed sun (the tests' still, cloudless world).
  const weather = fixedSun ? undefined : new Weather(cloudCover);
  air.onUpdate = () => wake();

  // --- which cells: every frame, from what's in view ---
  /** A cell's center and how far its corners reach from it, at the ellipsoid: for its bounding sphere. Cached. */
  const outlines = new Map<CellId, { lat: number; lon: number; reach: number }>();
  const outlineOf = (cell: CellId) => {
    let o = outlines.get(cell);
    if (!o) {
      if (outlines.size > 20_000) outlines.clear();
      const { center, corners } = cellOutline(cell);
      const c = geodeticToEcef({ ...center, h: 0 });
      const reach = Math.max(...corners.map((k) => {
        const p = geodeticToEcef({ ...k, h: 0 });
        return Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
      }));
      outlines.set(cell, o = { ...center, reach });
    }
    return o;
  };
  const refreshCells = (planes: Float64Array, vf: CellFrame) => {
    // Before the fine cell under the camera loads, its coarse tile says roughly how high the camera is.
    const ground = roughGroundAt(camera.lat, camera.lon), above = camera.h - ground;
    const radius = loadRadius(above);
    const fine = Math.min(FINE_DISTANCE, radius);
    status.radius = radius;
    // In view: the cell's bounding sphere, at the height of the ground under the camera, with room for relief.
    const inView = (cell: CellId) => {
      const o = outlineOf(cell);
      const [x, y, z] = ecefToLocal(vf, geodeticToEcef({ lat: o.lat, lon: o.lon, h: ground }));
      return sphereVisible(planes, x, y, z, o.reach + RELIEF);
    };
    const coarseRadius = Math.min(radius, COARSE_DISTANCE);
    const far = cellsWithin(camera.lat, camera.lon, radius * KEEP_FACTOR, FAR_LEVEL);
    const coarse = cellsWithin(camera.lat, camera.lon, coarseRadius * KEEP_FACTOR, COARSE_LEVEL);
    // Fine cells by straight-line distance: from high up, none.
    const near = above < fine * KEEP_FACTOR
      ? cellsWithin(camera.lat, camera.lon, Math.sqrt((fine * KEEP_FACTOR) ** 2 - above ** 2), CELL_LEVEL)
          .map((c) => ({ cell: c.cell, distance: Math.hypot(c.distance, above) }))
      : [];
    const wanted = [
      ...far.filter((c) => c.distance <= radius),
      ...coarse.filter((c) => c.distance <= coarseRadius),
      ...near.filter((c) => c.distance <= fine),
    ]
      .map((c) => c.cell)
      .filter(inView);
    streamer.update(wanted, new Set([...far, ...coarse, ...near].map((c) => c.cell)));
    updateStatus();
  };

  const updateStatus = () => {
    const totals = { nodes: 0, edges: 0, surfaceTriangles: 0, buildings: 0, buildingTriangles: 0 };
    let missing = 0, coarse = 0;
    for (const [, g] of streamer.ready()) {
      for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += g.counts[k];
      if (g.missing) missing++;
      if (g.coarse) coarse++;
    }
    const { ready, loading, queued, failed } = streamer.counts();
    Object.assign(status, totals, { cells: { ready, loading, queued, failed, missing, coarse, drawn: status.cells.drawn } });
    if (status.state === "loading" && streamer.settled) status.state = "ready";
  };

  // Vehicle models: generated, every body (sim's BODY_SPECS) in each paint.
  const carRenderer: CarRenderer = createCarRenderer(gl,
    createCarModels(gl, carMeshes(BODY_SPECS), new ImageData(new Uint8ClampedArray(CAR_PALETTE), CAR_PALETTE_SIZE, 1), carFineMeshes(BODY_SPECS)),
    CAR_LOD_DISTANCE, CAR_FINE_DISTANCE);
  status.carModels = CAR_MODEL_COUNT;

  // God rays (paint.ts): the sun's place on the screen, and their colour, strong at golden hour, faint by day, fading
  // as the sun goes off the screen; none with it behind the camera.
  const raysSun: [number, number] = [0, 0], raysColor: [number, number, number] = [0, 0, 0];
  const rays = { sun: raysSun, color: raysColor };
  /** How much of them there are: all with the sun up, none from under the horizon, the moon's coming up with night. */
  let raysFade = 1;
  const godRays = (view: Float32Array, sun: readonly number[], l: Light) => {
    const [x, y, z] = sun as [number, number, number];
    const cx = view[0]! * x + view[4]! * y + view[8]! * z, cy = view[1]! * x + view[5]! * y + view[9]! * z;
    const cw = view[3]! * x + view[7]! * y + view[11]! * z;
    raysColor.fill(0);
    if (!dev.on("god rays") || cw <= 0) return rays;
    const [nx, ny] = [cx / cw, cy / cw];
    const off = Math.max(Math.abs(nx), Math.abs(ny));
    const strength = raysFade * (0.2 + 0.6 * l.golden) * (1 - Math.min(1, Math.max(0, (off - 0.8) / 0.8)));
    [raysSun[0], raysSun[1]] = [0.5 * nx + 0.5, 0.5 * ny + 0.5];
    for (let i = 0; i < 3; i++) raysColor[i] = Math.min(1.2, l.sun[i]!) * strength;
    return rays;
  };
  const visible: CellGpu[] = [];  // reused every frame
  const fine: CellGpu[] = [];     // the fine cells ready, this frame: what may cast the sun's shadows
  const light = lightAt(90);      // the light's colours, refreshed every frame
  const shadows = createShadows(gl);
  /** Renders a frame; dt (s) advances the traffic. */
  const render = (dt = 0) => {
    const t0 = performance.now();
    dev.mark("player");
    // Real hours since the last frame (they play in real time): what the flashlight's batteries run down by (flat: out,
    // and the phone says).
    const realNow = performance.now(), realHours = Math.max(0, realNow - (lastReal ?? realNow)) / 3_600_000;
    lastReal = realNow;
    if (drain(flashlight, realHours)) phone.notify("flashlight", "batteries dead");
    if (nods.drain(realHours)) phone.notify("night vision", "its AA is dead");
    // The WaterBOB filling, in game time (a tap's gallons a minute), while the pressure holds.
    const gameNow = gameTime().getTime(), gameMinutes = Math.max(0, gameNow - (lastGame ?? gameNow)) / 60_000;
    lastGame = gameNow;
    const bob = prepper.supplies;
    if (bob?.filling) {
      if (!waterPressure()) {
        bob.filling = false;
        phone.notify("water", `the pressure's gone: ${Math.floor(bob.water)} gal in the tub`);
      } else if ((bob.water = Math.min(WATERBOB.gallons, bob.water + WATERBOB.perMinute * gameMinutes)) >= WATERBOB.gallons) {
        bob.filling = false;
        phone.notify("water", `WaterBOB full: ${WATERBOB.gallons} gal`);
      }
    }
    // Toward the light (shaders take n · sun) and its colours by the sun's height (light.ts): the sun by day, as long as
    // its direct light is strong, golden low down; through twilight still the sun's way, just under the horizon (no direct
    // light then: the sky glows where it went); at night the moon's, as strong as its phase, none with it down. The
    // moon's disc wherever it's up, faint by day.
    let sun: [number, number, number] = SUN, disc = sun;
    let moonDisc: Body | undefined, moonDir: [number, number, number] = [0, 0, 0], moonlight = 0, sidereal = 0;
    raysFade = 1;
    if (!fixedSun) {
      const time = gameTime(), { direction, strength, elevation } = sunAt(time, camera.lat, camera.lon);
      const m = moonAt(time, camera.lat, camera.lon), night = elevation <= MOON_DEG;
      moonlight = m.lit ** MOON_FALLOFF * Math.min(1, Math.max(0, m.elevation / MOON_RISE_DEG));
      sidereal = siderealAngle(time, camera.lon);
      const k = elevation > 0 ? strength : 1;
      const [e, n, u] = night ? m.direction : direction;
      sun = [e * k, n * k, Math.max(u, LOW_LIGHT) * k];
      disc = elevation > 0 ? sun : [0, 0, 0];
      lightAt(elevation, light, moonlight);
      raysFade = elevation > 0 ? 1 : light.night * moonlight;
      moonDir = m.direction;
      moonDisc = { color: MOON_DISC, alpha: MOON_DAY_ALPHA + (1 - MOON_DAY_ALPHA) * light.dusk, lit: m.lit, sun: direction };
    }
    // The grid (collapse.ts): down, what runs on the mains is dark.
    light.mains = gridOn(collapse, gameTime().getTime()) ? 1 : 0;
    // As it goes down (or soon after: they've just arrived), the phone's emergency alert, once.
    if (collapse && light.mains === 0 && !outageAlerted) {
      outageAlerted = true;
      alertClears = performance.now();
      if (gameTime().getTime() - collapse.start < OUTAGE_ALERT.within) {
        window.setTimeout(() => phone.alert(OUTAGE_ALERT.title, OUTAGE_ALERT.text), OUTAGE_ALERT.delay);
        alertClears += OUTAGE_ALERT.delay + ALERT * 1000;
      }
    }
    nods.update(light.night);
    // Terrain may have arrived under the camera since it last moved.
    const ground = groundAt(camera.lat, camera.lon);
    if (promoCamera) camera = promo.cameraAt(ground);
    else if (!promo) rememberPlace(() => formatGlobeHash(camera));
    if (camera.h < ground + MIN_ALTITUDE) camera = { ...camera, h: ground + MIN_ALTITUDE };
    const dpr = devicePixelRatio;
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const painted = status.paint && dev.on("paint");
    if (painted) paint.begin(w, h);
    gl.viewport(0, 0, w, h);
    gl.clearColor(light.sky[0]!, light.sky[1]!, light.sky[2]!, 1);
    gl.enable(gl.DEPTH_TEST);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    const local = localCamera(camera);
    const clouds = weather?.update(camera.lat, camera.lon, ground, viewFrame(camera), sun) ?? NO_CLOUDS;
    // The near plane moves out with height above the ground (0.5 m on the street, 15 m from 1.5 km up), so the depth
    // buffer still separates ridges 100 km away.
    const near = Math.max(NEAR, Math.min(50, (camera.h - roughGroundAt(camera.lat, camera.lon)) / 100));
    const f = {
      view: viewProjection(local, aspect(), near),
      eye: local.pos,
      sky: light.sky,
      light,
      fog: fogRange(status.radius),
      clouds,
      paint: painted,
      shadows,
      lamps: lamplight,
    };
    // Each cell's frame → the view frame, computed in f64, then cast (decision 20).
    // Frustum culling: a cell's frame origin lands at the model matrix's translation.
    const vf = viewFrame(camera);
    if (dev.on("sky")) skyLayer.drawSky(f, vf, sun, clouds, ground);
    dev.mark("sky");
    const planes = frustumPlanes(f.view);
    refreshCells(planes, vf);
    visible.length = 0;
    fine.length = 0;
    mapCells.length = 0;
    streamer.forEachReady((g) => {
      frameToFrame(g.frame, vf, g.model);
      if (!g.coarse) fine.push(g);
      // Near enough, a fine cell's trees stand on its forest (and its ground there is grass); farther, canopy.
      if (g.trees) {
        const d = Math.hypot(g.model[12]!, g.model[13]!, g.model[14]!) - g.radius;
        g.ground.trees = d < FAR_TREE_DISTANCE;
        g.farTrees = d >= TREE_DISTANCE;
      }
      if (g.roads) mapCells.push(g);
      const m = g.model, cz = g.centerZ;
      const seen = sphereVisible(planes, m[12]! + m[8]! * cz, m[13]! + m[9]! * cz, m[14]! + m[10]! * cz, g.radius);
      if (seen) visible.push(g);
      if (g.traffic) g.traffic.visible = seen;
      if (g.vagrants) g.vagrants.visible = seen;
    });
    status.cells.drawn = visible.length;
    dev.mark("streaming");
    // The street lamps' light near the camera (lamplight.ts), from the fine cells' lamps; on with dusk.
    lamplight.begin(local.pos[0], local.pos[1]);
    if (light.dusk > 0 && dev.on("lamps")) {
      for (const g of light.mains > 0 ? fine : []) {
        if (g.lamps) lamplight.add(g.lamps, g.model, LIGHT.street);
        if (g.doorLights) {
          lamplight.add(g.doorLights.shops, g.model, LIGHT.shop);
          lamplight.add(g.doorLights.porches, g.model, LIGHT.porch);
        }
        if (g.glows) lamplight.addGlows(g.glows, g.model);
        // Skyglow: the average built ground of the fine cells around it (its own too), a city's.
        let sum = 0, n = 0;
        for (const o of fine) {
          if (o.built === undefined || Math.hypot(o.model[12]! - g.model[12]!, o.model[13]! - g.model[13]!) > SKYGLOW_REACH) continue;
          [sum, n] = [sum + o.built, n + 1];
        }
        if (n > 0 && sum > 0) lamplight.addSky(g.model, sum / n);
      }
      // The grid down: lit only where a generator runs (an open grocer's, a gas station's; hospitals, police and fire
      // stations, whose diesel comes first).
      if (light.mains === 0 && collapse) {
        for (const g of fine) {
          const lit = generatorLights(g, mapCells);
          lamplight.add(lit.out, g.model, LIGHT.street);
          lamplight.add(lit.in, g.model, LIGHT.shop);
          if (g.priorityGlows) lamplight.addGlows(g.priorityGlows, g.model);
        }
      }
      // Headlights: the traffic's, the police's, theirs.
      const beam = ({ pos, fwd }: { pos: ArrayLike<number>; fwd: ArrayLike<number> }, kind?: "flashlight") => {
        const l = Math.hypot(fwd[0]!, fwd[1]!) || 1;
        lamplight.addBeam(pos[0]!, pos[1]!, pos[2]!, fwd[0]! / l, fwd[1]! / l, kind);
      };
      if (showCars) traffic.headlights((x, y, z, fx, fy) => lamplight.addBeam(x, y, z, fx, fy));
      pursuit?.instances(vf, LIGHTS.red, (_, pose) => beam(pose));
      if (drive) beam(drive.pose(vf));
      // Their flashlight, on (L), where they look; a weapon light while they aim a gun with one (its switch held).
      const wml = !!foot?.aiming && !!heldGun(inventory)?.light;
      if (foot && (beamOf(flashlight) > 0 || wml)) {
        const { pos, fwd } = foot.lookPose(vf), l = Math.hypot(fwd[0], fwd[1]) || 1;
        lamplight.addBeam(pos[0], pos[1], pos[2], fwd[0] / l, fwd[1] / l, "flashlight", Math.max(beamOf(flashlight), wml ? WML_BEAM : 0));
      }
    }
    lamplight.end(dev.on("lamps") ? light.dusk : 0, ground);
    dev.mark("lamps");
    // Day 0 (a collapse: the prepper, memory day0-prepper-slice): on foot where they are, their concealed pistol on
    // them; then, once the cells near have loaded, their home near (home.ts), the pickup out front, the way there on
    // the phone.
    if (collapse && !dead && !jail) {
      if (!prepper.started) {
        prepper.started = true;
        // Pockets only (his backpack's at home): keys, wallet, phone, light, knife, a tourniquet and hemostatic gauze,
        // lock picks; the P365 XL carried concealed, 12 + 1, and a spare magazine.
        for (const k of ["keys", "wallet", "phone", "flashlight", "knife", "tourniquet", "gauze", "lockpicks"] as const) carry(inventory, k);
        give(inventory, "p365xl", 2 * ITEMS.p365xl.gun!.magazine + 1);
        // A little cash in his wallet, most of what he has in Vonmo (no good once the card readers die).
        [inventory.cash, inventory.money] = [PREPPER_MONEY.cash, PREPPER_MONEY.vonmo];
        // His thoughts made ahead (the voice takes a second or two a line on the CPU): said the moment they come.
        for (const line of Object.values(THOUGHTS)) void prepare(line, { seed: seedOf("You") }).catch(() => {});
        flashlight.has = true;
        if (!foot && !drive) foot = onFoot(new OnFoot(camera.lat, camera.lon, yawPitch(camera.rot)[0] + Math.PI / 2, loaded));
      }
      const now = performance.now();
      if (foot && !prepper.home && now >= prepper.next) {
        prepper.next = now + 1000;
        const home = pickHome(mapCells, foot.pose(vf).pos, Math.random);
        if (home) {
          const park = geo(vf, home.park), door = geo(vf, home.door);
          prepper.home = door;
          prepper.door = toEcef(vf, home.front);
          // ?start=home (testing): straight to his front door, facing it.
          if (params.get("start") === "home") {
            const front = geo(vf, home.front);
            foot = onFoot(new OnFoot(front.lat, front.lon, Math.atan2(home.door[1] - home.front[1], home.door[0] - home.front[0]), loaded));
          }
          // His truck at half a tank (topping up's on his list): parked a walk from him, as he's out (?start=home: at
          // home, and he's driven it there).
          const near = params.get("start") === "home" ? undefined : parkNear(mapCells, foot.pose(vf).pos, Math.random);
          const [at, heading] = near ? [geo(vf, near.park), near.heading] : [park, home.heading];
          foot.park({ ...at, heading, spec: PICKUP_TRUCK, station: playerStation, fuel: TRUCK_FUEL * tankOf(PICKUP_TRUCK).tank });
          [prepper.truck, prepper.truckAt] = [geodeticToEcef({ ...at, h: groundAt(at.lat, at.lon) }), at];
          if (!near) prepper.driven = true;
          playerModel = pickupModel(Math.floor(Math.random() * CAR_PAINTS.length));
          // His front door opens onto the house's ground floor; his supplies for the rally point staged inside it
          // (supplies.ts).
          const g = home.cell;
          // (Its cell's id: the one the streamer holds it under, by the door or next to it.)
          const id = [cellFromLatLon(door.lat, door.lon, CELL_LEVEL), ...cellsWithin(door.lat, door.lon, 1500, CELL_LEVEL).map((c) => c.cell)]
            .find((c) => streamer.get(c) === g);
          if (id !== undefined) prepper.homeDoor = { cell: id, row: home.doorRow };
          if (openHome(g, home.doorRow) && g.doors && g.footprints) prepper.supplies = stageSupplies(g.doors, home.doorRow, g.footprints);
        }
      }
      // His house's cell reloaded (dropped while he was away, a drive off): its door opened again, his things where
      // they were (in its frame).
      const hd = prepper.homeDoor, hg = hd && streamer.get(hd.cell);
      if (hd && hg && hg !== prepper.homeCell && !hg.missing) openHome(hg, hd.row);
      // Once the power's out and its alert's off the phone, the way home (before, he's just where he is).
      if (prepper.home && !prepper.routed && light.mains === 0 && performance.now() >= alertClears) {
        prepper.routed = true;
        if (prepper.driven) {
          destination = { name: "home", ...prepper.home };
          phone.notify("flooble maps", "directions home");
          think(THOUGHTS.home);
        } else {
          destination = { name: "your truck", ...prepper.truckAt! };
          think(THOUGHTS.truck);
        }
      }
    }
    // Inside a building, the camera's at their eyes (on-foot.ts).
    if (foot) {
      const [x, y] = foot.pose(vf).pos;
      foot.indoors = indoors(mapCells, x, y);
    }
    // Out in public with a gun in hand, or the plate carrier or duty belt on, while the law still stands (a collapse's
    // first day): whoever sees it calls 911, a "man with a gun" call (crime: witnessed only), at most every so often.
    if (foot && !foot.indoors && lawStands() && performance.now() >= gunCallNext) {
      const shows = inventory.items[inventory.selected] !== "hands" || has(inventory, "plates") || has(inventory, "dutyBelt");
      if (shows) {
        gunCallNext = performance.now() + GUN_CALL_EVERY * 1000;
        crime("gunCall", foot.pose(vf).pos);
      }
    }
    // The sun's shadows near the camera (shadow.ts): the fine cells' ground, buildings and trees in its map's reach,
    // seen from the sun, in camera view or not (what's behind the camera casts shadows in front of it).
    if (dev.on("shadows") && shadows.begin(sun, ground, local.pos[2], forward(local))) {
      for (const g of fine) {
        const m = g.model, cz = g.centerZ;
        if (!sphereVisible(shadows.planes, m[12]! + m[8]! * cz, m[13]! + m[9]! * cz, m[14]! + m[10]! * cz, g.radius)) continue;
        if (dev.on("ground")) g.ground.drawDepth(shadows.light, m);
        if (dev.on("buildings")) g.buildings?.drawDepth(shadows.light, m);
        if (dev.on("trees")) g.trees?.drawDepth(shadows.light, m);
      }
      shadows.end();
    } else shadows.on = false;
    dev.mark("shadows");
    const groundOn = dev.on("ground");
    // The ground first (airports are part of it), then buildings; everything depth-tested.
    // Finest first. A coarse or far tile leaves out its children that are loaded (its ground there is coarser, and
    // can poke up through theirs where its terrain is higher). Then the stencil, for the seams: fine ground marks it;
    // coarse ground draws only where it isn't marked, and marks too; far ground draws only where neither did.
    gl.enable(gl.STENCIL_TEST);
    gl.stencilFunc(gl.ALWAYS, 1, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    const drawn = status.drawn;
    drawn.ground = drawn.buildings = drawn.trees = drawn.massing = 0;
    for (const g of visible) if (!g.coarse && groundOn) drawn.ground += g.ground.draw(f, g.model, sun);
    const coarser = (g: CellGpu) => {
      const n = runsWithout(g.groundRanges!, (child) => !!streamer.get(g.children![child]!), g.runs!);
      return g.ground.draw(f, g.model, sun, g.runs, n);
    };
    gl.stencilFunc(gl.NOTEQUAL, 1, 0xff);
    for (const g of visible) if (g.coarse && !g.far && groundOn) drawn.ground += coarser(g);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    for (const g of visible) if (g.far && groundOn) drawn.ground += coarser(g);
    gl.disable(gl.STENCIL_TEST);
    dev.mark("ground");
    if (dev.on("buildings")) for (const g of visible) drawn.buildings += g.buildings?.draw(f, g.model, sun) ?? 0;
    dev.mark("buildings");
    if (dev.on("trees")) for (const g of visible) if (g.trees && g.ground.trees) drawn.trees += g.trees.draw(f, g.model, sun, g.farTrees ?? false);
    dev.mark("trees");
    // Autumn leaves falling from the trees near the camera (time kept short: a float's precision).
    if (dev.on("leaves")) {
      const time = (performance.now() / 1000) % 3600;
      for (const g of visible) {
        const m = g.model, cz = g.centerZ;
        const d = Math.hypot(m[12]! + m[8]! * cz, m[13]! + m[9]! * cz, m[14]! + m[10]! * cz - local.pos[2]!) - g.radius;
        if (g.trees && d < LEAF_DISTANCE) g.trees.drawLeaves(f, m, sun, time);
      }
    }
    dev.mark("leaves");
    // Coarse tiles' massing, less the shapes in fine cells that have their own buildings.
    for (const g of dev.on("massing") ? visible : []) {
      const { massing, children, massingRanges, runs } = g;
      if (!massing || !children || !massingRanges || !runs) continue;
      // The tile's nearest point: its frame's origin, in the view frame, less its bounding sphere.
      const m = g.model;
      if (Math.hypot(m[12]! + m[8]! * g.centerZ, m[13]! + m[9]! * g.centerZ, m[14]! + m[10]! * g.centerZ) - g.radius > MASSING_DISTANCE) continue;
      // The fine cells without their own buildings loaded.
      const n = runsWithout(massingRanges, (child) => {
        const fine = streamer.get(children[child]!);
        return !!fine && !fine.missing;
      }, runs);
      drawn.massing += massing.draw(f, g.model, sun, runs, n);
    }
    dev.mark("massing");
    if (dev.on("signs")) for (const g of visible) g.signs?.draw(f, g.model, sun);
    for (const d of dropped) {
      frameToFrame(d.frame, vf, d.model);
      d.layer.draw(f, d.model, sun);
    }
    dev.mark("signs");
    // Shops: their doors (sliding open for someone on foot close by), and the insides of those near the camera.
    propInstances.count.fill(0);
    const walker = foot?.pose(vf).pos;
    // The street sign within their reach (on foot, hands empty), if any: what a click would do to it; or someone behind
    // a counter selling something.
    let reachable = REACH;
    within = undefined;
    if (walker && foot && !foot.aiming) {
      let near = CLERK_REACH;
      for (const g of visible) {
        for (const [unit, inside] of g.interiors ?? []) {
          // Its counter: guns at a gun store; groceries at a grocer (in a collapse, what's not sold out yet, and only
          // if it's open: grocery.ts).
          // (A gas station's shop: a convenience store's shelves, open if its pumps are.)
          const { kind, name } = g.unitLayouts![unit]!, station = kind === "fuel", grocer = station || kind in GROCERY_KINDS;
          const time = gameTime().getTime(), hours = collapse && (time - collapse.start) / 3_600_000;
          const here = grocer ? shelves(station ? "convenience" : kind, hours === undefined || hours < 0 ? undefined : hours) : undefined;
          const goods = grocer ? [...GROCERIES] : goodsFor(kind);
          const poi = g.doors && g.shopUnits && g.pois ? g.doors.poi[g.shopUnits.door[unit]!]! : -1;
          const id = poi >= 0 ? g.pois!.osmId[poi]! : 0, up = light.mains > 0;
          const closed = grocer && !!collapse && poi >= 0
            && !(station ? up || stationPowered(id, toView(g.model, g.pois!.x[poi]!, g.pois!.y[poi]!, 0), mapCells) : storeOpen(id, kind, up));
          for (let k = 0; goods && k < inside.staff.count; k++) {
            const s = inside.staff, at = toView(g.model, s.x[k]!, s.y[k]!, s.z[k]!);
            const d = Math.hypot(at[0] - walker[0], at[1] - walker[1], at[2] - walker[2]);
            const osm = poi >= 0 ? g.pois!.osmId[poi]! : undefined;
            if (d < near) [near, within] = [d, { sign: -1, action: ACTIONS.clerk[0], store: { name: name || "The store", goods, here, grocer, closed, osm } }];
          }
        }
      }
    }
    // At an unload's yard: the container's doors to pry, a crate in it to take up; a crate in their arms, their vehicle
    // to load it into.
    const yard = walker && foot && !foot.aiming && !within ? yardOf(vf) : undefined;
    if (yard && errand && walker) {
      const door = doorway(yard), atDoor = Math.hypot(door[0] - walker[0], door[1] - walker[1]);
      const k = (errand.inBox ?? 0) - 1, crate = k >= 0 ? cratePose(yard, k).pos : undefined;
      if (!errand.opened && atDoor < JOB.reach + 0.8) within = { sign: -1, action: ACTIONS.container[0], cargo: "open" };
      else if (errand.opened && crate && !crateInArms && foot!.holding === "hands" && !foot!.carrying
        && (Math.hypot(crate[0] - walker[0], crate[1] - walker[1]) < JOB.reach || atDoor < JOB.reach + 0.8)) {
        within = { sign: -1, action: ACTIONS.crate[0], cargo: "crate" };
      }
    }
    if (crateInArms && foot?.car && foot.nearCar && !within) within = { sign: -1, action: ACTIONS.load[0], cargo: "load" };
    if (groceryRun.carrying && foot?.car && foot.nearCar && !within) within = { sign: -1, action: "load the groceries in the truck", groceries: true };
    // The prepper's supplies: one staged in the house picked up (empty-handed); the one in their arms loaded, at the truck.
    const sup = prepper.supplies, hc = prepper.homeCell;
    if (sup && hc && walker && foot && !foot.aiming && !within) {
      // Empty-handed, whichever's nearest: a staged supply to pick up, the gun safe to open, the tub to fill (its
      // WaterBOB put in), or how that's coming along.
      const held = inArms(sup);
      let near = Infinity;
      const offer = (at: Vec3, reach: number, w: NonNullable<typeof within>) => {
        const d = Math.hypot(at[0] - walker[0], at[1] - walker[1]);
        if (d < reach && d < near) [near, within] = [d, w];
      };
      if (held < 0 && foot.holding === "hands" && !foot.carrying && !crateInArms && !groceryRun.carrying) {
        for (let i = 0; i < SUPPLIES.length; i++) {
          if (sup.at[i] !== AT.house) continue;
          const kind = SUPPLIES[i]!, action = kind === "cash" ? "take the cash" : `pick up the ${SUPPLY_NAMES[kind]}`;
          offer(toView(hc.model, sup.x[i]!, sup.y[i]!, sup.z[i]!), JOB.reach, { sign: -1, action, supply: i });
        }
      } else if (held >= 0 && foot.car && foot.nearCar) within = { sign: -1, action: "load it in the truck", supply: held };
      if (held < 0 && !groceryRun.carrying) {
        if (!sup.safeOpen) offer(toView(hc.model, ...sup.safe), JOB.reach + 0.5, { sign: -1, action: "open the gun safe", safe: true });
        if (sup.water < WATERBOB.gallons) {
          offer(toView(hc.model, ...sup.tub), JOB.reach + 0.6, sup.filling ? { sign: -1, action: `filling the WaterBOB: ${Math.floor(sup.water)} gal` }
            : { sign: -1, action: "put in the WaterBOB and fill it", tub: true });
        }
      }
      // At the truck, empty-handed, with the safe's gear in its bed: gear up.
      if (!within && held < 0 && foot.car && foot.nearCar && SUPPLIES.some((k, i) => sup.at[i] === AT.truck && IN_SAFE.includes(k))) {
        within = { sign: -1, action: "gear up from the truck", gearUp: true };
      }
    }
    // The pilot, at a pickup.
    const scene = walker && foot && !foot.aiming && !within ? pickupScene(vf) : undefined;
    if (scene && Math.hypot(scene.pilot[0] - walker![0], scene.pilot[1] - walker![1], scene.pilot[2] - walker![2]) < JOB.reach) {
      within = { sign: -1, action: ACTIONS.stranger[0], pilot: true };
    }
    // Someone with a job for them, waiting.
    if (walker && foot && !foot.aiming && !within && errand && !errand.meet) {
      const i = peopleView.waiting(walker, JOB.reach);
      if (i >= 0) within = { sign: -1, action: ACTIONS.stranger[0], stranger: i };
    }
    if (walker && foot?.holding === "hands" && !foot.carrying && !within) {
      for (const g of visible) {
        const s = g.streetSigns;
        for (let k = 0; s && k < s.count; k++) {
          if (s.gone[k]) continue;
          const at = toView(g.model, s.x[k]!, s.y[k]!, s.z[k]!), d = Math.hypot(at[0] - walker[0], at[1] - walker[1], at[2] - walker[2]);
          if (d < reachable) [reachable, within] = [d, { g, sign: k, action: ACTIONS.streetSign[0] }];
        }
      }
      // Dropped signs, from about their middle (they lie from their feet out ahead).
      dropped.forEach((s, k) => {
        const m = s.model, at = toView(m, Math.cos(s.heading), Math.sin(s.heading), 0);
        const d = Math.hypot(at[0] - walker[0], at[1] - walker[1], at[2] - walker[2]);
        if (d < reachable + 0.5) [reachable, within] = [d, { sign: k, action: ACTIONS.droppedSign[0] }];
      });
    }
    for (const g of dev.on("shops") ? visible : []) {
      if (!g.doors || !g.doorOpen || !g.shopUnits || !g.interiors) continue;
      openDoors(g.doors, g.doorOpen, g.model, walker, dt, g.homeDoor);
      addDoors(propInstances, g.doors, g.doorOpen, g.model);
      const u = g.shopUnits;
      for (let k = 0; k < u.count; k++) {
        let inside = g.interiors.get(k);
        if (!inside) {
          const d = u.door[k]!, at = toView(g.model, g.doors.x[d]!, g.doors.y[d]!, g.doors.z[d]!);
          if (Math.hypot(at[0] - f.eye[0], at[1] - f.eye[1], at[2] - f.eye[2]) > INTERIOR_DISTANCE) continue;
          const { layout, kind } = g.unitLayouts![k]!;
          inside = { shell: createSolidLayer(gl, interiorMesh(u, k, g.doors), INTERIOR_COLORS), ...furnish(u, k, g.doors, layout, kind) };
          g.interiors.set(k, inside);
        }
        drawn.buildings += inside.shell.draw(f, g.model, sun);
        addFurniture(propInstances, inside.furniture, g.model);
      }
    }
    // Street lamps' posts, near enough to see.
    for (const g of visible) if (g.lamps) addPosts(propInstances, g.lamps, g.model, f.eye);
    // The prepper's supplies: in the house where they're staged, in his arms, in his truck's bed (in the order loaded).
    if (prepper.supplies && prepper.homeCell) {
      const s = prepper.supplies, m = prepper.homeCell.model, truck = drive?.pose(vf) ?? foot?.carPose(vf);
      const fwd: Vec3 = [m[0]! * s.fx + m[4]! * s.fy, m[1]! * s.fx + m[5]! * s.fy, m[2]! * s.fx + m[6]! * s.fy];
      const pose = (p: { pos: ArrayLike<number>; fwd: ArrayLike<number> }, x: number, ahead: number, up: number) => {
        const fl = Math.hypot(p.fwd[0]!, p.fwd[1]!) || 1, [fx, fy] = [p.fwd[0]! / fl, p.fwd[1]! / fl], [rx, ry] = [fy, -fx];
        return { pos: [p.pos[0]! + rx * x + fx * ahead, p.pos[1]! + ry * x + fy * ahead, p.pos[2]! + up] as Vec3, fwd: [fx, fy, 0] as Vec3 };
      };
      // The tub, and the WaterBOB in it once there's water in it.
      const tub = { pos: toView(m, ...s.tub), fwd };
      addCar(propInstances, PROPS.indexOf("tub"), tub);
      if (s.water > 0) addCar(propInstances, PROPS.indexOf("waterbob"), tub);
      addCar(propInstances, PROPS.indexOf("safe"), { pos: toView(m, ...s.safe), fwd });
      let bed = 0;
      for (let i = 0; i < SUPPLIES.length; i++) {
        const prop = PROPS.indexOf(SUPPLIES[i]!);
        if (s.at[i] === AT.house) addCar(propInstances, prop, { pos: toView(m, s.x[i]!, s.y[i]!, s.z[i]!), fwd });
        else if (s.at[i] === AT.arms && foot) addCar(propInstances, prop, pose(foot.pose(vf), 0, 0.42, CARRIED_UP));
        else if (s.at[i] === AT.truck && truck) {
          const B = UNLOAD_AT.bed, k = bed++;
          addCar(propInstances, prop, pose(truck, (k % 2 ? 1 : -1) * 0.4, B.rows[Math.floor(k / 2) % B.rows.length]!, B.floor));
        }
      }
      // The groceries: in his arms, or bagged in the bed.
      const bag = PROPS.indexOf("groceries");
      if (groceryRun.carrying && foot) addCar(propInstances, bag, pose(foot.pose(vf), 0, 0.42, CARRIED_UP));
      for (let k = 0; truck && k < groceryRun.bags; k++, bed++) {
        const B = UNLOAD_AT.bed;
        addCar(propInstances, bag, pose(truck, (bed % 2 ? 1 : -1) * 0.4, B.rows[Math.floor(bed / 2) % B.rows.length]!, B.floor));
      }
    }
    propRenderer.draw(f, sun, 0, propInstances);
    dev.mark("shops");
    let carTriangles = 0;
    heardCount = 0;
    if (carRenderer && (showCars || drive || foot || promo || showroom)) {
      if (showCars) {
        // Horizontal distance to the cell's anchor (which sits at the ellipsoid, not at the ground or the camera).
        const near = (tc: TrafficCell) => Math.hypot(tc.model[12]!, tc.model[13]!);
        // The traffic notices the player, in their car or on foot: slows behind them, and is solid to them.
        const n = traffic.yieldTo((drive ?? foot)?.pose(vf).pos, nearCars);
        nearCount = n;
        // The police units after them are solid to them too.
        let m = n;
        pursuit?.each(vf, (pos, fwd) => {
          const fl = Math.hypot(fwd[0], fwd[1]) || 1;
          if (5 * m + 5 <= nearCars.length) nearCars.set([pos[0], pos[1], pos[2], fwd[0] / fl, fwd[1] / fl], 5 * m++);
        });
        (drive ?? foot)?.setObstacles(nearCars, m, vf, CAR_HALF);
        if (dev.on("traffic sim")) traffic.update(dt, near, CAR_DISTANCE, 1.3 * CAR_DISTANCE, moving);
        dev.mark("traffic sim");
        if (dev.on("traffic poses")) traffic.instances(carInstances);
        dev.mark("traffic poses");
      } else {
        carInstances.count.fill(0);
      }
      // Engines heard: theirs, the nearest the camera (after the player's own, driving).
      if (drive) {
        const me = drive.pose(vf).pos;
        heard.set([-2, playerModel, Math.abs(drive.kmh / 3.6), me[0], me[1], me[2], Math.hypot(me[0], me[1], me[2] - local.pos[2]!)]);
        heardCount = 1;
      }
      if (showCars) heardCount += traffic.nearest(local.pos, ENGINES - heardCount, heard.subarray(NEAR_STRIDE * heardCount));
      if (drive) {
        const me = drive.pose(vf);
        addCar(carInstances, playerModel, me);
        // Running people over: whoever the car reaches, at more than a crawl, is thrown the way it goes (off for now:
        // RUN_OVER.on; the car goes through them).
        const speed = drive.kmh / 3.6, fl = Math.hypot(me.fwd[0], me.fwd[1]) || 1;
        if (RUN_OVER.on && Math.abs(speed) > RUN_OVER.slowest) {
          const energy = 0.5 * SCATTER.mass * (RUN_OVER.thrown * speed) ** 2;
          const hits = peopleView.runOver(me.pos, me.fwd[0] / fl, me.fwd[1] / fl, CAR_HALF[0], CAR_HALF[1], speed, energy);
          const cops = pursuit?.runOver(vf, me.pos, me.fwd[0] / fl, me.fwd[1] / fl, CAR_HALF[0], CAR_HALF[1], speed, energy) ?? 0;
          if (hits + cops > 0) {
            thwack();
            for (let k = 0; k < hits; k++) crime("hitAndRun", me.pos, 0, true);
            for (let k = 0; k < cops; k++) crime("copAttack", me.pos, 0, true);
            peopleView.scare(me.pos, SCARED.near, SCARED.seconds);
          }
        }
      }
      // The police after them (lights flashing, each side in turn).
      const me = (drive ?? foot)?.pose(vf).pos;
      policeSeen = !!me && police(dt, vf, me);
      if (me) fightBack(dt, vf, me);
      const flash = Math.floor(performance.now() / 250) % 2 ? LIGHTS.blue : LIGHTS.red;
      pursuit?.instances(vf, flash, (model, pose) => addCar(carInstances, model, pose));
      // Their officers out of the cars: walking, or standing with their pistols up.
      if (pursuit) {
        pursuit.officerInstances(vf, officersPlain, officersArmed);
        officerRenderer.draw(f, sun, ROAD_BIAS, officersPlain);
        officerRenderer.draw(f, sun, ROAD_BIAS, officersArmed);
        pistolRenderer.draw(f, sun, ROAD_BIAS, officersArmed);
        pursuit.downedParts(vf, officerParts, OFFICER_MIDS);
        officerPartsRenderer.draw(f, sun, ROAD_BIAS, officerParts);
      }
      const parked = foot?.carPose(vf);
      if (parked) addCar(carInstances, playerModel, parked);
      if (promo) {
        const car = promo.car(vf);
        addCar(carInstances, car.model, car);
      }
      showroom?.each(vf, (model, pose) => addCar(carInstances, model, pose));
      dev.mark("police");
      if (dev.on("cars draw")) carTriangles = carRenderer.draw(f, sun, ROAD_BIAS, carInstances);
      drawCargo(f, vf, sun);
      dev.mark("cars draw");
    }
    if (foot) {
      foot.instance(vf, playerInstances);
      // Their figure, unless the camera's at their eyes (indoors).
      // (Night vision comes out of the backpack: on, they've one.)
      const figure = nods.on && inventory.pack ? helmetRenderer : inventory.pack ? playerRenderer : unpackedRenderer;
      if (!foot.firstPerson) figure.draw(f, sun, ROAD_BIAS, playerInstances);
      if (foot.carrying) {
        // The sign in their arms: its boxes are in their frame (x right, y ahead, z up), so that frame → the view's.
        if (!carriedSign) carriedSign = createSignLayer(gl, carriedSignBoxes(foot.carrying));
        const { pos, fwd } = foot.pose(vf), up = [0, 0, 1];
        const r = [fwd[1] * up[2]! - fwd[2] * up[1]!, fwd[2] * up[0]! - fwd[0] * up[2]!, fwd[0] * up[1]! - fwd[1] * up[0]!];
        const rn = Math.hypot(r[0]!, r[1]!, r[2]!), [rx, ry, rz] = r.map((v) => v / rn) as Vec3;
        const u = [ry * fwd[2] - rz * fwd[1], rz * fwd[0] - rx * fwd[2], rx * fwd[1] - ry * fwd[0]];
        // Swinging, turned about their hands first.
        swingCarried(foot.swing, carriedTurn, carriedShift);
        const onto = (v: ArrayLike<number>, o: number): Vec3 =>
          [0, 1, 2].map((i) => [rx, ry, rz][i]! * v[o]! + fwd[i]! * v[o + 1]! + u[i]! * v[o + 2]!) as Vec3;
        const [c0, c1, c2, t] = [onto(carriedTurn, 0), onto(carriedTurn, 3), onto(carriedTurn, 6), onto(carriedShift, 0)];
        carriedModel.set([...c0, 0, ...c1, 0, ...c2, 0, pos[0] + t[0], pos[1] + t[1], pos[2] + t[2], 1]);
        carriedSign?.draw(f, carriedModel, sun);
        // Swinging: the first one it comes into breaks apart (everyone near runs), or the first traffic car has its
        // window smashed and stops (its driver bolts).
        if (foot.swing > 0.3 && !foot.swingLanded) {
          for (let p = 0; p < SIGN_POINTS.length; p += 3) {
            const [x, y, z] = [SIGN_POINTS[p]!, SIGN_POINTS[p + 1]!, SIGN_POINTS[p + 2]!], m = carriedModel;
            for (let k = 0; k < 3; k++) signPoints[p + k] = m[k]! * x + m[4 + k]! * y + m[8 + k]! * z + m[12 + k]!;
          }
          if (pursuit?.strike(vf, signPoints, SIGN_BLOW.reach, SIGN_BLOW.energy, pos, smashed)) {
            foot.swingLanded = true;
            thwack();
            crime("copAttack", [smashed[0]!, smashed[1]!, smashed[2]!], 0, true);
            peopleView.scare([smashed[0]!, smashed[1]!, smashed[2]!], SCARED.near, SCARED.seconds);
          } else if (peopleView.strike(signPoints, SIGN_BLOW.reach, SIGN_BLOW.energy, pos, smashed)) {
            foot.swingLanded = true;
            thwack();
            crime("assault", [smashed[0]!, smashed[1]!, smashed[2]!], 0, true);
            peopleView.scare([smashed[0]!, smashed[1]!, smashed[2]!], SCARED.near, SCARED.seconds);
          } else if (traffic.smash(signPoints, 0.1, smashed)) {
            foot.swingLanded = true;
            glassBreak();
            crime("carjack", [smashed[0]!, smashed[1]!, smashed[2]!]);
            bail(foot, vf, smashed);
          }
        }
      }
      // Aiming at a car: kept on it a moment, it stops and its driver bails (not in a collapse: the prepper aims for
      // his weapon light, and isn't carjacking anyone).
      if (foot.aiming && !collapse) {
        const { from, d } = foot.crosshairRay(), m = frameToFrame(foot.local.anchorFrame, vf, smashFrame);
        const range = foot.local.raycast(from, d, GUNPOINT_RANGE).t;
        const at = (p: number[], w: number) => [0, 1, 2].map((k) => m[k]! * p[0]! + m[4 + k]! * p[1]! + m[8 + k]! * p[2]! + w * m[12 + k]!);
        if (traffic.aim(at(from, 1), at(d, 0), range, dt, smashed)) {
          crime("armedCarjack", [smashed[0]!, smashed[1]!, smashed[2]!]);
          bail(foot, vf, smashed);
        }
      } else {
        traffic.gunpoint = 0;
      }
      // The gun in hand, its suppressor on if they've one for it (not seen from their eyes: their figure isn't drawn).
      const can = suppressed(inventory) ? 1 : 0;
      if (ITEMS[foot.holding].gun?.handgun && !foot.firstPerson) pistolRenderers[can]!.draw(f, sun, ROAD_BIAS, playerInstances);
      if (longGun(foot.holding) && !foot.firstPerson) {
        // Slung; shouldered aiming, patrol ready otherwise.
        slingRenderer.draw(f, sun, ROAD_BIAS, playerInstances);
        (foot.aiming ? rifleRenderers : rifleCarryRenderers)[can]!.draw(f, sun, ROAD_BIAS, playerInstances);
      }
    }
    if (promo) {
      const { men, pistols, women } = promo.people(vf);
      playerRenderer.draw(f, sun, ROAD_BIAS, men);
      pistolRenderer.draw(f, sun, ROAD_BIAS, pistols);
      womanRenderer.draw(f, sun, ROAD_BIAS, women);
    }
    dev.mark("player draw");
    let personTriangles = 0;
    if (showPeople) {
      // Horizontal distance to the cell's anchor, as for traffic.
      const near = (c: { model: Float32Array }) => Math.hypot(c.model[12]!, c.model[13]!);
      if (dev.on("people sim")) peopleView.update(dt, near, PEOPLE_DISTANCE, 1.3 * PEOPLE_DISTANCE, walking);
      dev.mark("people sim");
    }
    if (showPeople && dev.on("people draw")) {
      peopleView.instances(personInstances, womanInstances, civilianGuns, (drive ?? foot)?.pose(vf).pos);
      // Shops' staff, standing behind their counters.
      for (const g of visible) for (const inside of g.interiors?.values() ?? []) addStaff(personInstances, womanInstances, inside.staff, g.model);
      // A pickup's pilot, by their plane.
      const scene = pickupScene(vf);
      if (scene) addPerson(personInstances, scene.pilot, scene.pilotFwd, scene.seed);
      personTriangles = personRenderer.draw(f, sun, ROAD_BIAS, personInstances);
      // The pistols of whoever's standing their ground.
      pistolRenderer.draw(f, sun, ROAD_BIAS, civilianGuns);
      // The broken, in pieces.
      peopleView.parts(manParts, womanParts, PART_MIDS);
      personTriangles += manPartsRenderer.draw(f, sun, ROAD_BIAS, manParts) + womanPartsRenderer.draw(f, sun, ROAD_BIAS, womanParts);
      // Their own parts, dead.
      if (dead) {
        const at = ecefToLocal(vf, geodeticToEcef({ lat: dead.lat, lon: dead.lon, h: dead.h })), o = deadPart;
        const [fx, fy] = [Math.cos(dead.heading), Math.sin(dead.heading)], [rx, ry] = [fy, -fx];
        playerParts.count.fill(0);
        for (let k = 0; k < PART_COUNT; k++) {
          scatterPart(k, PLAYER_MIDS.subarray(3 * k, 3 * k + 3), dead.seed, dead.blow, dead.bx, dead.by, dead.since, o);
          const d = playerParts.data[k]!;
          d.set([at[0] + rx * o[0]! + fx * o[1]!, at[1] + ry * o[0]! + fy * o[1]!, at[2] + o[2]!]);
          for (let col = 0; col < 3; col++) {
            const [a, b, z] = [o[3 + 3 * col]!, o[4 + 3 * col]!, o[5 + 3 * col]!];
            d.set([rx * a + fx * b, ry * a + fy * b, z], 3 + 3 * col);
          }
          d[12] = PLAYER_LOOK;
          playerParts.count[k] = 1;
        }
        personTriangles += playerPartsRenderer.draw(f, sun, ROAD_BIAS, playerParts);
      }
      personTriangles += womanRenderer.draw(f, sun, ROAD_BIAS, womanInstances);
    }
    dev.mark("people draw");
    if (showPeople && dev.on("vagrants")) {
      const near = (c: { model: Float32Array }) => Math.hypot(c.model[12]!, c.model[13]!);
      vagrantView.update(dt, near, PEOPLE_DISTANCE, 1.3 * PEOPLE_DISTANCE, walking);
      vagrantView.instances(vagrantInstances);
      personTriangles += vagrantRenderer.draw(f, sun, ROAD_BIAS, vagrantInstances);
    }
    dev.mark("vagrants");
    if (planeRenderer && dev.on("aircraft")) {
      const now = performance.now() / 1000;
      air.refresh(camera.lat, camera.lon, now);
      air.instances(vf, now, planeInstances);
      const scene = pickupScene(vf);
      if (scene) addCar(planeInstances, PARKED_PLANE, { pos: scene.plane, fwd: scene.fwd });
      planeRenderer.draw(f, sun, ROAD_BIAS, planeInstances);
    }
    dev.mark("aircraft");
    const cars = traffic.cars.count;
    drawn.cars = carTriangles;
    const people = peopleView.people.count;
    Object.assign(status, { cars, carTriangles, simTime: traffic.simTime, aircraft: air.count, people });
    // The stars, then the sun's disc and the moon's, behind everything drawn (the sun's gone once it's under the horizon).
    if (!fixedSun && dev.on("sky")) starsLayer.draw(f, camera.lat, sidereal, light.night, moonlight, h);
    lamplight.drawHeads(f, h);
    // Aviation lights on the tall buildings: the fine cells', and the coarse tiles' massing's where their own aren't
    // (on the mains).
    beacons.begin();
    if (light.dusk > 0 && light.mains > 0) {
      for (const g of visible) {
        if (g.beacons) beacons.add(g.beacons, g.model);
        const mb = g.massingBeacons, kids = g.children;
        if (mb && kids) beacons.add(mb.lights, g.model, (k) => { const c = streamer.get(kids[mb.child[k]!]!); return !!c && !c.missing; });
      }
    }
    beacons.draw(f, light.dusk, h);
    sunLayer.draw(f, disc, h);
    if (moonDisc) sunLayer.draw(f, moonDir, h, moonDisc);
    // The clouds: in front of the sun, behind (or, from above, over) what's drawn, under contrails.
    if (clouds.cover > 0 && dev.on("clouds")) skyLayer.drawClouds(f, vf, sun, clouds);
    dev.mark("clouds");
    if (contrailLayer && dev.on("contrails")) {
      // Last: blended over everything, without writing depth.
      air.contrails(vf, performance.now() / 1000, contrails);
      contrailLayer.draw(f, contrails, h);
    }
    dev.mark("contrails");
    if (dev.on("effects")) effectsLayer.draw(f, vf, effects, performance.now() / 1000, h);
    dev.mark("effects");
    if (status.graphOverlay && dev.on("graph")) {
      for (const g of visible) {
        if (g.lines && !g.graph) g.graph = createFlatLayer(gl, g.lines, { mode: gl.LINES, colors: CLASS_COLORS_RGB, bias: 1 });
        g.graph?.draw(f, g.model);
        // Shops' units, outlined on their floors, seen through their buildings (no depth test).
        if (g.unitOutlines && !g.units) g.units = createFlatLayer(gl, g.unitOutlines, { mode: gl.LINES, colors: UNIT_COLOR });
        g.units?.draw(f, g.model);
      }
    }
    dev.mark("graph");
    if (painted) paint.end(near, PAINT_SHOW[params.get("paint") ?? ""] ?? 0, godRays(f.view, sun, light));
    dev.mark("paint");
    status.frames++;
    cpuMs = performance.now() - t0;
    const c = status.cells;
    // Before the fine cell under the camera loads (or from high up, where none do), its coarse tile's height.
    const below = roughGroundAt(camera.lat, camera.lon);
    const agl = camera.h - below;
    // Speed over the ground and climb, from how far the camera moved this frame, smoothed over ~0.2 s.
    const ecef = geodeticToEcef(camera);
    if (lastEcef && dt > 0) {
      const k = Math.min(1, dt * 5), [dx, dy, dz] = [ecef[0] - lastEcef[0], ecef[1] - lastEcef[1], ecef[2] - lastEcef[2]];
      const vz = (camera.h - lastH) / dt;
      groundSpeed += (Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - (camera.h - lastH) ** 2)) / dt - groundSpeed) * k;
      climb += (vz - climb) * k;
    }
    [lastEcef, lastH] = [ecef, camera.h];
    const [yaw, pitch] = yawPitch(camera.rot);
    // The errands, each said to himself as it comes: the tub filled, once he's home (while there's pressure); topping off
    // the truck (fuel-stop.ts); then groceries (grocery.ts).
    if (prepper.atDoor && !tubDone() && !prepper.thought.has("tub")) thinkOnce("tub");
    if (prepper.atDoor && tubDone()) {
      if (!fuelStop.done) thinkOnce("gas");
      topOff(dt, vf);
    }
    if (fuelStop.done && !groceryRun.done) thinkOnce("groceries");
    if (groceryRun.done) thinkOnce("stocked");
    shop4Groceries(vf);
    // Their home's front door, once the way there's been given, till they're at it (on foot, AT_DOOR m) or inside: a
    // chevron over it on the HUD (prepper.door: ECEF, just out in front of it), and how far. (The maps' "arrived"
    // comes tens of metres off: not enough to find a door by.)
    // Then the gas station he's headed for, while topping off's his errand.
    let waypoint: Waypoint | undefined;
    const homeing = prepper.door && prepper.routed && prepper.driven && !prepper.atDoor;
    const toTruck = prepper.truck && prepper.routed && !prepper.driven && !drive;
    // Where H or T sent them first, till they're there (home: at the door or in; the truck: by it or in it); then the
    // errand's way again.
    const atHome = () => {
      if (!foot || !quickNav) return false;
      const [x, y] = ecefToLocal(vf, quickNav.ecef), me = foot.pose(vf).pos;
      return foot.indoors || Math.hypot(x - me[0]!, y - me[1]!) < AT_DOOR;
    };
    if (quickNav && (quickNav.name === "truck" ? !!drive || !!foot?.nearCar : atHome())) {
      quickNav = undefined;
      const back = fuelStop.forCash ? undefined : fuelStop.target ?? groceryRun.target;
      destination = back && { name: back.name, ...geo(vf, ecefToLocal(vf, back.ecef)) };
      route = undefined;
    }
    // In the house (its cell's frame → ECEF): the tub, the cash envelope.
    const inHouse = (p: readonly number[]) => localToEcef(prepper.homeCell!.frame, [p[0]!, p[1]!, p[2]!]);
    const house = prepper.homeCell && prepper.supplies, cash = SUPPLIES.indexOf("cash");
    const target = quickNav ? { at: quickNav.ecef, name: quickNav.name }
      : toTruck ? { at: prepper.truck!, name: "truck" }
      : homeing ? { at: prepper.door!, name: "home" }
      : house && prepper.atDoor && !tubDone() ? { at: inHouse(house.tub), name: "tub" }
      : house && fuelStop.forCash && foot?.indoors && house.at[cash] === AT.house
        ? { at: inHouse([house.x[cash]!, house.y[cash]!, house.z[cash]!]), name: "cash" }
      : fuelStop.forCash && prepper.door ? { at: prepper.door, name: "home" }
      : fuelStop.target ? { at: fuelStop.target.ecef, name: "gas" }
      : groceryRun.target && { at: groceryRun.target.ecef, name: "groceries" };
    if (target) {
      const [x, y, z0] = ecefToLocal(vf, target.at), z = z0 + WAYPOINT_ABOVE, v = f.view;
      const cw = v[3]! * x + v[7]! * y + v[11]! * z + v[15]!, aw = Math.abs(cw) || 1e-6;
      const me = (drive ?? foot)?.pose(vf).pos ?? local.pos;
      if (homeing && foot && (Math.hypot(x - me[0]!, y - me[1]!) < AT_DOOR || foot.indoors)) prepper.atDoor = true;
      waypoint = {
        ndc: [(v[0]! * x + v[4]! * y + v[8]! * z + v[12]!) / aw, (v[1]! * x + v[5]! * y + v[9]! * z + v[13]!) / aw],
        behind: cw <= 0, label: `${target.name} · ${Math.round(Math.hypot(x - me[0]!, y - me[1]!))} m`,
      };
    }
    if (dev.on("instruments")) instruments.draw(
      foot ? undefined
        : { bearing: (-yaw * 180) / Math.PI, pitch, speed: groundSpeed, climb, altitude: camera.h, agl, ground: below, lat: camera.lat, lon: camera.lon },
      drive && { kmh: drive.kmh, bearing: 90 - (drive.car.heading * 180) / Math.PI, wheel, pedal, fuel: drive.tankShare },
      foot && (within ? `Click: ${within.action}` : traffic.gunpoint > 0 ? "Holding them…" : foot.nearCar || traffic.held(foot.pose(vf).pos, ENTER) ? "F: get in" : foot.car ? undefined : "V: fly"),
      foot && handData(foot, flashlight),
      waypoint,
    );
    dev.mark("instruments");
    // The phone, always: around them, or (flying) under the camera (the view frame's origin); full health, till there's harm.
    const player = (drive ?? foot)?.pose(vf).pos ?? [0, 0];
    // Where they're going: on the map, the way there along the streets (found again if they stray from it, or swap
    // car and feet), till they're there.
    let dest: { at: [number, number]; name: string; left: number; turn?: string; street?: string } | undefined, line: Float64Array | undefined;
    if (destination) {
      const [x, y] = ecefToLocal(vf, geodeticToEcef({ lat: destination.lat, lon: destination.lon, h: 0 }));
      const now = performance.now(), driving = !!drive;
      if (route?.driving !== driving || (route.off > REROUTE.off && now - route.at > REROUTE.every)) {
        const found = findRoute(mapCells, [player[0], player[1]], [x, y], driving);
        route = { way: found, driving, at: now, off: 0, turns: found && turns(found) };
      }
      line = route.way && routeLine(route.way);
      const along = line && alongLine(line, player[0], player[1]);
      route.off = along?.off ?? 0;
      line = along?.ahead;  // only what's still ahead
      dest = { at: [x, y], name: destination.name, left: along ? along.off + along.left : Math.hypot(x - player[0], y - player[1]) };
      // The street they're on, and the next turn (not a street's going on straight under a new name): which way, onto
      // what.
      const t = route.turns;
      if (t && along) {
        const done = t.starts[t.starts.length - 1]! - along.left, i = t.starts.findIndex((v, k) => k + 1 < t.starts.length && t.starts[k + 1]! > done);
        dest.street = i >= 0 && t.streets[i] ? spoken(t.streets[i]!) : undefined;
        const next = t.turns.find((u) => u.at > done + TURN_PASSED && u.way);
        if (next) dest.turn = `${TURN_ARROWS[next.way]} ${next.way}${next.onto ? ` on ${spoken(next.onto)}` : ""}`;
      }
      if (!destination.job && Math.hypot(x - player[0], y - player[1]) < ARRIVED) {
        phone.notify("flooble maps", `you've arrived at ${destination.name}`);
        destination = dest = line = route = undefined;
      }
    }
    jobs(dt, vf, player);
    // Wanted: reports getting through; the stars cooling off, unless the police see them. The units after them wail,
    // each its own siren.
    stepWanted(wanted, dt, policeSeen);
    if (wanted.stars === 0 && hearts < HEARTS && (healIn -= dt) <= 0) [hearts, healIn] = [hearts + 1, HEAL];
    sirens(pursuit?.distances(vf, [player[0], player[1], 0]) ?? []);
    if (dev.on("phone & route")) phone.draw({
      wanted: {
        stars: wanted.stars, calling: calling(wanted), cool: wanted.stars ? COOL[wanted.stars]! - wanted.cool : 0,
        units: pursuit?.count ?? 0, seen: policeSeen, jail: jail ? Math.max(0, (jail.until - performance.now()) / 1000) : 0,
      },
      at: [player[0], player[1]], heading: yaw + Math.PI / 2, time: localTime(gameTime(), camera.lon), day: collapse && dayOf(collapse, gameTime().getTime()), hearts, money: inventory.money, battery: phoneBattery(), cells: mapCells, dest, route: line,
    });
    placeBubbles(f.view, canvas.clientWidth, canvas.clientHeight);
    dev.mark("phone & route");
    radio.tune(drive && dev.on("sound") ? drive.station : undefined);
    if (dev.on("sound")) {
      listen(local.pos, forward(local), up(local));
      hear();
      engineSounds(dt, heard, heardCount);
    }
    const fpsText = fps > 0 ? `${fps.toFixed(0)} fps` : "– fps";
    if (fpsLabel.textContent !== fpsText) fpsLabel.textContent = fpsText;
    const m = (t: number) => (t / 1e6).toFixed(2);
    hud.textContent = `cells ${c.drawn} drawn / ${c.ready - c.missing - c.coarse} + ${c.coarse} coarse` +
      `${c.loading + c.queued ? ` +${c.loading + c.queued} loading` : ""}${c.failed ? `, ${c.failed} failed` : ""} ` +
      `within ${(status.radius / 1000).toFixed(1)} km · ${cars} cars · ${people} people (${m(personTriangles)} M tris) · ${air.count} aircraft · ${fps > 0 ? fps.toFixed(0) : "–"} fps, ${cpuMs.toFixed(1)} ms CPU · ` +
      `M tris: ground ${m(status.drawn.ground)}, buildings ${m(status.drawn.buildings)}, massing ${m(status.drawn.massing)}, cars ${m(status.drawn.cars)}`;
    dev.mark("sound");
    dev.end();
  };

  // --- frame loop: running while there is input, or while traffic or aircraft move ---
  let running = false;
  let steering = false;  // input this frame
  let last = 0;
  let fps = 0;    // smoothed while running; kept when idle
  let frameTime = 0;  // s, smoothed
  let cpuMs = 0;  // last frame's CPU time: culling, matrices and draw submission (not GPU time)
  // A frame, kept going: an error in one is shown (top left, and in the console) and the next comes anyway, rather than
  // the game freezing (with `running` left on, nothing would wake it).
  const errorLine = document.querySelector<HTMLElement>("#error")!;
  let lastError = "";
  const frame = (now: number) => {
    try {
      step(now);
    } catch (err) {
      const text = err instanceof Error ? `${err.message} · ${err.stack?.split("\n")[1]?.trim() ?? ""}` : String(err);
      if (text !== lastError) {
        console.error("frame:", err);
        errorLine.textContent = lastError = text;
        errorLine.hidden = false;
      }
      nextFrame();
    }
  };
  const step = (now: number) => {
    frameAt = performance.now();
    dev.start();
    const raw = (now - last) / 1000;
    const dt = Math.min(MAX_DT, raw);
    last = now;
    // Smoothed frame time, then its rate (averaging rates reads high when frames are uneven).
    if (raw > 0) frameTime = frameTime === 0 ? raw : 0.9 * frameTime + 0.1 * raw;
    fps = frameTime > 0 ? 1 / frameTime : 0;
    const input = keys.take();
    // The menu (or a counter) up: the game waits (the loop stops; input wakes it once it's gone).
    if (menu.isOpen || shop.isOpen) {
      running = false;
      return;
    }
    if (drive) {
      // Driving: the mouse (captured) is an analog wheel (left–right; it stays where it's left) and pedal (forward:
      // throttle, back: brake, then reverse); W/S and A/D add to them; Space is the handbrake. The camera chases.
      const clamp = (v: number) => Math.max(-1, Math.min(1, v));
      wheel = clamp(wheel + input.look[0] * MOUSE_WHEEL);
      pedal = clamp(pedal - input.look[1] * MOUSE_PEDAL);
      drive.step({ throttle: clamp(pedal + input.move[1]), steer: clamp(wheel + input.move[0]), handbrake: input.move[2] > 0 }, dt);
      camera = drive.camera();
      render(dt);
      nextFrame();
      return;
    }
    if (dead) {
      // Dead: the camera over them, a while; then the hospital.
      dead.since += dt;
      camera = deathCamera(dead);
      if (dead.since > DEATH) wakeUp();
      render(dt);
      nextFrame();
      return;
    }
    if (foot) {
      // On foot: WASD relative to the camera, Shift to run, Space to jump; the mouse turns the camera behind them. A
      // click with empty hands does what's in reach: yanks a street sign out, into their arms.
      if (input.fire && within?.store && !foot.aiming) {
        // Talking to them: their counter. A grocer, with the grid down: closed (no generator), or cash only and what's
        // left on the shelves.
        const st = within.store, down = !!collapse && light.mains === 0;
        if (st.closed) {
          say("Clerk", "Sorry, we're closed. No power.");
          // Headed here for groceries: on to the next.
          if (groceryRun.target && st.osm === groceryRun.target.osmId) {
            groceryRun.tried.add(st.osm);
            groceryRun.target = undefined;
          }
        }
        else if (st.grocer && down && st.here?.length === 0) say("Clerk", "Shelves are bare, sorry.");
        else {
          if (st.grocer && down) say("Clerk", "Cash only. Generator's just for the lights and the register.");
          menu.letGo();
          groceryRun.at = st.grocer ? st.osm : undefined;
          shop.open(st.name, st.goods, st.grocer, st.here);
        }
        input.fire = 0;
      }
      if (input.fire && within?.cargo) {
        cargoAction(within.cargo, foot.pose(viewFrame(camera)).pos as Vec3);
        within = undefined;
        input.fire = 0;
      }
      // The gun safe opened: what's in it out in front of it, to carry to the truck (none of it hides under a shirt).
      if (input.fire && within?.safe && prepper.supplies) {
        const s = prepper.supplies;
        s.safeOpen = true;
        SUPPLIES.forEach((k, i) => { if (s.at[i] === AT.safe) s.at[i] = AT.house; });
        phone.notify("gun safe", "the AR in its case, the plate carrier, the duty belt: they don't hide, so into the truck");
        within = undefined;
        input.fire = 0;
      }
      // Gearing up from the truck: the plate carrier on (six magazines on it: a rifleman's 210 rounds with the one in
      // the AR), the duty belt on (the PDP in its holster, two spares), the AR out of its case.
      if (input.fire && within?.gearUp && prepper.supplies) {
        const s = prepper.supplies, gear: string[] = [];
        SUPPLIES.forEach((k, i) => {
          if (s.at[i] !== AT.truck || !IN_SAFE.includes(k)) return;
          s.at[i] = AT.gone;
          if (k === "rifleCase") give(inventory, "ar15", RIFLEMAN_MAGS * ITEMS.ar15.gun!.magazine + 1);
          if (k === "carrier") carry(inventory, "plates");
          if (k === "belt") {
            give(inventory, "pistol", 3 * ITEMS.pistol.gun!.magazine + 1);
            carry(inventory, "dutyBelt");
          }
          gear.push(SUPPLY_NAMES[k]!);
        });
        phone.notify("geared up", gear.join(" · "));
        within = undefined;
        input.fire = 0;
      }
      // The WaterBOB in the tub, filling, if there's pressure.
      if (input.fire && within?.groceries) {
        [groceryRun.carrying, groceryRun.bags] = [false, groceryRun.bags + 1];
        within = undefined;
        input.fire = 0;
      }
      if (input.fire && within?.tub && prepper.supplies) {
        if (waterPressure()) prepper.supplies.filling = true;
        else phone.notify("water", "no pressure: the tower's drained");
        within = undefined;
        input.fire = 0;
      }
      // A supply picked up, or the one in their arms loaded into the truck (the phone counting what's left).
      if (input.fire && within?.supply !== undefined && prepper.supplies) {
        const s = prepper.supplies, i = within.supply, kind = SUPPLIES[i]!;
        if (s.at[i] === AT.house && kind === "cash") {
          s.at[i] = AT.gone;
          inventory.cash += ENVELOPE;
          phone.notify("wallet", `+$${ENVELOPE.toLocaleString()} cash, small bills`);
          if (fuelStop.forCash) think(THOUGHTS.cashBack);
          backForGas();
        } else if (s.at[i] === AT.house) {
          s.at[i] = AT.arms;
          if (kind === "pack") phone.notify("camping pack", CAMPING_PACK.join(" · "));
        } else {
          s.at[i] = AT.truck;
          phone.notify("supplies", `the ${SUPPLY_NAMES[kind]} in the truck; ${leftInHouse(s)} still at home`);
        }
        within = undefined;
        input.fire = 0;
      }
      if (input.fire && within?.pilot) {
        takePackage();
        within = undefined;
        input.fire = 0;
      }
      if (input.fire && within?.stranger !== undefined && errand) {
        // Talking to them: the job taken, and where to bring it.
        const o = errand.offer;
        if (o) {
          errand.meet = o.meet;
          destination = { ...errand.meet, job: true };
          route = undefined;
          errand.said = o.said;
          say("Stranger", o.said, person(within.stranger), errand.voice);
          phone.notify("job", `${JOB_WANTS[errand.job.kind](errand.job)} to ${o.meet.name}`);
        } else {
          errand = undefined;
        }
        peopleView.release(within.stranger);
        within = undefined;
        input.fire = 0;
      }
      if (input.fire && within && !within.store && within.stranger === undefined && !within.pilot && !within.cargo && foot.holding === "hands" && !foot.carrying) {
        const { g, sign } = within;
        if (g) {
          const s = g.streetSigns!;
          s.gone[sign] = 1;
          g.signs?.dispose();
          g.signs = createSignLayer(gl, [...streetSignBoxes(s), ...(g.shopSigns ?? [])]);
          foot.carrying = [s.texts[s.text[2 * sign]!]!, s.texts[s.text[2 * sign + 1]!]!];
        } else {
          // Picked up again.
          const [d] = dropped.splice(sign, 1);
          d!.layer.dispose();
          foot.carrying = d!.texts;
        }
        carriedSign?.dispose();
        carriedSign = within = undefined;
        input.fire = 0;  // the click that yanked it doesn't swing it too
      }
      foot.step(input, dt);
      serve();
      camera = foot.camera();
      render(dt);
      nextFrame();
      return;
    }
    if (isIdle(input)) {
      // Input just stopped: the pose goes to the URL.
      if (steering) history.replaceState(null, "", formatGlobeHash(camera));
      steering = false;
      if (!(moving && carRenderer) && air.count === 0 && !(walking && peopleView.people.count + vagrantView.vagrants.count > 0)) {
        running = false;
        return;
      }
    } else {
      steering = true;
      camera = stepGlobe(camera, input, dt, groundAt);
    }
    render(dt);
    nextFrame();
  };
  // A watchdog: playing (on foot, driving, dead), no menu or counter up, yet no frame for a second: the loop has stopped
  // somehow; it's started again, and what it found is shown.
  let frameAt = 0, frameId = 0;
  /** The next frame, asked for (one at a time). */
  const nextFrame = () => {
    cancelAnimationFrame(frameId);
    frameId = requestAnimationFrame(frame);
  };
  setInterval(() => {
    const playing = !!(foot || drive || dead), paused = menu.isOpen || shop.isOpen;
    if (!playing || paused || performance.now() - frameAt < 1000 || document.hidden) return;
    errorLine.textContent = `loop restarted (it had stopped: running=${running}, ${((performance.now() - frameAt) / 1000).toFixed(1)} s since a frame)`;
    errorLine.hidden = false;
    running = true;
    last = performance.now();
    nextFrame();
  }, 1000);
  const wake = () => {
    if (running) return;
    running = true;
    last = performance.now();
    nextFrame();
  };
  const keys = attachInput(canvas, wake);
  document.addEventListener("pointerlockchange", () => { if (!menu.isOpen) wake(); });  // back from the menu
  if (moving) wake();  // the traffic drives off from the start
  // The sun moves: an idle view is redrawn every so often (about each quarter degree of sun, at most every 10 s); at
  // night, ten times a second, for the aviation lights' flashing.
  const idleEvery = Math.max(100, Math.min(10_000, 60_000 / timescale));
  let idleDrawn = 0;
  if (!fixedSun) {
    setInterval(() => {
      const now = performance.now();
      if (running || (light.dusk <= 0 && now - idleDrawn < idleEvery)) return;
      idleDrawn = now;
      render();
    }, 100);
  }

  // V: drive a car from the ground under the camera, facing its way; V again (driving or on foot): fly on from the
  // camera. F: out of the car, on foot beside it; back in, near it; flying, on foot on the ground under the camera.
  let drive: Drive | undefined;
  let foot: OnFoot | undefined;
  let wheel = 0, pedal = 0;  // the mouse's steering wheel and pedal, −1..1
  const loaded: LoadedWorld = { groundAt, walls: (cell) => streamer.get(cell)?.walls, units: (cell) => streamer.get(cell)?.shopUnits };
  addEventListener("keydown", (e) => {
    if (e.code !== "KeyV" || e.repeat || e.ctrlKey || e.metaKey || e.altKey || jail) return;
    wheel = pedal = 0;
    if (drive || foot) {
      drive = foot = undefined;
      history.replaceState(null, "", formatGlobeHash(camera));
    } else {
      drive = new Drive(camera.lat, camera.lon, yawPitch(camera.rot)[0] + Math.PI / 2, loaded);
      drive.station = playerStation;
      playerModel = PLAYER_MODEL;
      stolen = false;
      cargo = 0;
      wake();
    }
  });
  addEventListener("keydown", (e) => {
    if (e.code !== "KeyF" || e.repeat || e.ctrlKey || e.metaKey || e.altKey || jail) return;
    if (crateInArms) {
      phone.notify("job", "load the crate first (click by your vehicle)");
      return;
    }
    if ((prepper.supplies && inArms(prepper.supplies) >= 0) || groceryRun.carrying) {
      phone.notify("supplies", "load it first (click by your truck)");
      return;
    }
    wheel = pedal = 0;
    if (drive) {
      const car = drive.parked();
      foot = onFoot(new OnFoot(car.lat, car.lon, car.heading, loaded, car, CAR_HALF));
      drive = undefined;
    } else if (foot?.car && foot.nearCar) {
      dropSign(foot);
      drive = Drive.from(foot.car, loaded);
      foot = undefined;
      // The prepper's own truck, the first time: his get-home bag behind the seat (a backpack, night vision, the 300blk
      // folder and three magazines).
      if (collapse && prepper.home && !stolen && !prepper.bag) {
        prepper.bag = true;
        inventory.pack = true;
        carry(inventory, "nods");
        carry(inventory, "armor");
        give(inventory, "rifle", 3 * ITEMS.rifle.gun!.magazine);
        phone.notify("truck", "your bag: soft armor (on), night vision, the 300blk folder, 3 mags");
      }
      // In his own truck the first time, the grid down: now home.
      if (collapse && prepper.home && !stolen && !prepper.driven && prepper.routed) {
        prepper.driven = true;
        destination = { name: "home", ...prepper.home };
        route = undefined;
        phone.notify("flooble maps", "directions home");
        think(THOUGHTS.home);
      }
    } else if (foot && traffic.take(foot.pose(viewFrame(camera)).pos, ENTER, smashed)) {
      // A carjacked car: out of the traffic, theirs to drive, as it is (its broken window too).
      dropSign(foot);
      const vf = viewFrame(camera), [x, y, , fx, fy, model] = smashed, [lon, lat] = enuUnprojection(vf)(x!, y!);
      drive = new Drive(lat, lon, Math.atan2(fy!, fx!), loaded, BODY_SPECS[bodyOf(model!)]);
      drive.fuel *= 0.1 + 0.85 * Math.random();  // however much its driver had in it
      drive.station = smashed[6 + OWNER - 1]!;  // on the owner's station
      playerModel = model!;
      stolen = true;
      cargo = 0;
      foot = undefined;
      // What the driver left behind.
      const found = lootCar(inventory);
      phone.notify("vonmo", `+$${found.money} found in the car`);
      if (found.pistol) setTimeout(() => phone.notify("found", `a pistol, ${found.pistol} rounds in it`), 4200);
    } else if (!foot) {
      foot = onFoot(new OnFoot(camera.lat, camera.lon, yawPitch(camera.rot)[0] + Math.PI / 2, loaded));
    }
    wake();
  });
  /** On foot: their shots flash, trace and go bang. */
  const onFoot = (o: OnFoot): OnFoot => {
    o.inventory = inventory;
    o.onShot = (muzzle, end, hit, gun) => {
      lastShot = performance.now();
      // The first one standing along its line breaks apart, and the shot stops there.
      const vf = viewFrame(camera), [a, b] = [ecefToLocal(vf, muzzle), ecefToLocal(vf, end)];
      // An officer along the line goes down (and the shot stops there), else the first one standing short of that.
      const energy = ITEMS[gun].gun!.energy, officer = pursuit?.shotAt(vf, a, b, energy) ?? -1;
      const short: Vec3 = officer >= 0 ? [0, 1, 2].map((k) => a[k]! + (b[k]! - a[k]!) * officer) as Vec3 : b;
      const person = peopleView.shoot(a, short, energy), t = person >= 0 ? person * (officer >= 0 ? officer : 1) : officer;
      // Shooting at the police: they see that.
      const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], dl = Math.hypot(dx, dy, dz) || 1;
      if (officer >= 0 && person < 0) crime("copAttack", a, 0, true);
      else if (pursuit?.hits(vf, a, [dx / dl, dy / dl, dz / dl], dl * (t >= 0 ? t : 1))) crime("copAttack", a);
      // How far it's heard: suppressed, less far; a suppressed 300blk (subsonic: a whoosh) not at all, only seen.
      const can = inventory.suppressors[ITEMS[gun].gun!.caliber], whoosh = can && gun === "rifle";
      const heard = whoosh ? 0 : can ? SCARED.suppressed : SCARED.shot;
      if (t >= 0) {
        end = [0, 1, 2].map((k) => muzzle[k]! + (end[k]! - muzzle[k]!) * t) as Vec3;
        hit = true;
        thwack();
        if (person >= 0) crime("shooting", ecefToLocal(vf, end), heard, true);
      } else {
        crime("gunfire", a, heard);
      }
      effects.shot(muzzle, end, hit, performance.now() / 1000);
      peopleView.scare(a, heard, SCARED.seconds);
      if (t >= 0) peopleView.scare(ecefToLocal(vf, end), SCARED.near, SCARED.seconds);
      gunshot(whoosh ? "whoosh" : can ? "suppressed" : longGun(gun) ? "rifle" : "pistol");
    };
    return o;
  };
  // `: the stats line.
  addEventListener("keydown", (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).tagName === "INPUT") return;
    if (e.code === "Backquote") document.body.classList.toggle("stats");
  });
  // On foot: 1–9 take an inventory slot in hand (putting down a sign they carry); R reloads.
  addEventListener("keydown", (e) => {
    if (!foot || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^Digit[1-9]$/.test(e.code)) {
      dropSign(foot);  // their hands full with a sign: down it goes first
      foot.select(Number(e.code.slice(5)) - 1);
    }
    if (e.code === "KeyR") foot.reload();
  });
  // Driving: R tunes the radio to the next station.
  addEventListener("keydown", (e) => {
    if (!drive || e.code !== "KeyR" || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    drive.station = (drive.station + 1) % (RADIO_OFF + 1);
    if (!stolen) playerStation = drive.station;
  });

  addEventListener("keydown", (e) => {
    if (e.code !== "KeyG"|| e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    status.graphOverlay = !status.graphOverlay;
    const url = new URL(location.href);
    if (status.graphOverlay) url.searchParams.set("graph", "1");
    else url.searchParams.delete("graph");
    history.replaceState(null, "", url);
    render();
  });
  // L: their flashlight, if they carry one, on or off.
  addEventListener("keydown", (e) => {
    if (e.code !== "KeyL" || e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).tagName === "INPUT") return;
    if (!flashlight.has) return;
    click(flashlight);
    phone.notify("flashlight", flashlight.mode < 0 ? (flashlight.battery > 0 ? "off" : "batteries dead") : HL_X.modes[flashlight.mode]!.name);
    render();
  });
  // H, T: the way home, or back to the truck (the prepper's): the chevron and directions till they're there.
  addEventListener("keydown", (e) => {
    if ((e.code !== "KeyH" && e.code !== "KeyT") || e.repeat || e.ctrlKey || e.metaKey || e.altKey
      || (e.target as HTMLElement).tagName === "INPUT" || !collapse || !prepper.home) return;
    const home = e.code === "KeyH", truck = foot?.car;
    if (!home && !truck) {
      phone.notify("flooble maps", drive ? "you're in it" : "no truck parked");
      return;
    }
    const at = home ? prepper.home : { lat: truck!.lat, lon: truck!.lon };
    quickNav = { name: home ? "home" : "truck", ecef: home && prepper.door ? prepper.door : geodeticToEcef({ ...at, h: groundAt(at.lat, at.lon) }) };
    destination = { name: quickNav.name, ...at };
    route = undefined;
    phone.notify("flooble maps", `directions to your ${quickNav.name}`);
  });
  // N: night vision (nods.ts).
  addEventListener("keydown", (e) => {
    if (e.code !== "KeyN" || e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).tagName === "INPUT") return;
    // In a collapse, only with the real thing (it's in a backpack); else free, to look at the night with.
    if (collapse && !nods.on && !has(inventory, "nods")) {
      phone.notify("night vision", inventory.pack ? "not in your pack" : "in your bag, in the truck");
      return;
    }
    nods.toggle();
    render();
  });
  // P: the watercolour look (paint.ts), on by default; off kept in the URL (?paint=0).
  addEventListener("keydown", (e) => {
    if (e.code !== "KeyP" || e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).tagName === "INPUT") return;
    status.paint = !status.paint;
    const url = new URL(location.href);
    if (status.paint) url.searchParams.delete("paint");
    else url.searchParams.set("paint", "0");
    history.replaceState(null, "", url);
    render();
  });

  addEventListener("hashchange", () => {
    const c = parseGlobeHash(location.hash);
    if (c) { camera = c; render(); }
  });
  const openAddress = attachPlaceSearch(() => {
    const [, , , yaw, pitch] = formatGlobeHash(camera).slice(1).split(",").map(Number);
    return [yaw!, pitch!];
  }, () => menu.letGo());
  new ResizeObserver(() => render()).observe(canvas);

  render();
  if (gl.getError() !== gl.NO_ERROR) throw new Error("WebGL error during the first frame");
  warm();  // the voices' model, downloading (or from the browser's cache) while the world loads

  status.pixel = (x: number, y: number) => {
    render();  // read before the browser clears the drawing buffer
    const dpr = devicePixelRatio;
    const out = new Uint8Array(4);
    gl.readPixels(Math.floor(x * dpr), canvas.height - 1 - Math.floor(y * dpr), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return [out[0]!, out[1]!, out[2]!];
  };
}

/** Ground kinds trees grow on (the rest: roads, sidewalks, water, runways, rock, snow). */
const TREE_GROUND = new Set(["grass", "lot", "forest"]);
/** How far trees keep from buildings (m, past their outlines), and the grid that finds them (m a square). */
const TREE_CLEARANCE = 3, ROOM_GRID = 4;

/**
 * Whether a tree with a crown of radius r may stand at (x, y) in a cell: grass, lot or forest under its trunk and
 * under its crown's edge all round (off roads, sidewalks and water), and no building's outline within TREE_CLEARANCE m
 * of its crown (by the buildings' boxes, on a grid).
 */
function treeRoom(mesh: CellGround, drawn: Surface, buildings: Buildings): (x: number, y: number, r: number) => boolean {
  const grows = mesh.materials.map((m) => TREE_GROUND.has(m));
  const groundOk = (x: number, y: number) => {
    const t = surfaceTriangle(drawn, x, y);
    return t >= 0 && grows[mesh.material[mesh.indices[3 * t]!]!]!;
  };
  // Grid squares a building's box (grown by the clearance) touches.
  const taken = new Set<number>(), key = (i: number, j: number) => i * 65536 + j;
  for (let b = 0; b < buildings.count; b++) {
    const r = buildings.ringStart[b]!;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let q = buildings.pointStart[r]!; q < buildings.pointStart[r + 1]!; q++) {
      const x = buildings.points[2 * q]!, y = buildings.points[2 * q + 1]!;
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    }
    for (let i = Math.floor((x0 - TREE_CLEARANCE) / ROOM_GRID); i <= Math.floor((x1 + TREE_CLEARANCE) / ROOM_GRID); i++) {
      for (let j = Math.floor((y0 - TREE_CLEARANCE) / ROOM_GRID); j <= Math.floor((y1 + TREE_CLEARANCE) / ROOM_GRID); j++) taken.add(key(i, j));
    }
  }
  const free = (x: number, y: number) => !taken.has(key(Math.floor(x / ROOM_GRID), Math.floor(y / ROOM_GRID)));
  return (x, y, r) => [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].every(([dx, dy]) => groundOk(x + dx!, y + dy!) && free(x + dx!, y + dy!));
}

// Where to start: the URL's camera, else where they last were, else (a signed-in player new to this browser) wherever
// they pick (place-picker.ts). ?pick=1 forgets where they were and asks, camera or not (then leaves the URL, so a
// reload stays put). A promo scene has its own camera. Called by boot.ts once the player is let in.
export async function begin(who: "in" | "open"): Promise<void> {
  if (params.has("pick")) {
    forgetPlace();
    await pickPlace();
    const url = new URL(location.href);
    url.searchParams.delete("pick");
    history.replaceState(null, "", url);
  } else if (!promoScene && !parseGlobeHash(location.hash)) {
    const last = lastPlace();
    if (last && parseGlobeHash(last)) history.replaceState(null, "", last);
    else if (who === "in") await pickPlace();
  }
  await start();
}

/** The game failing to start: says so (window.viewer, for the headless tests). */
export function failed(err: unknown): void {
  status.state = "error";
  status.error = err instanceof Error ? err.message : String(err);
  console.error(err);
}

/** What the instruments show of what's in hand, on foot. */
function handData(foot: OnFoot, light: Flashlight): HandData {
  const inv = foot.inventory, gun = heldGun(inv);
  // Their kit: what they wear, what's in their pockets, and their backpack's, if they've one (the flashlight's mode and
  // charge, the cash in the wallet).
  const name = (k: KitKind) => k === "flashlight"
    ? `${KIT[k].name} (${light.mode < 0 ? "off" : HL_X.modes[light.mode]!.name} · ${Math.round(100 * light.battery)}%)`
    : k === "wallet" ? `${KIT[k].name} ($${inv.cash.toLocaleString()})` : KIT[k].name;
  // (Not the phone: it's on screen.)
  const where = (pack: boolean, worn: boolean) =>
    inv.kit.filter((k) => k !== "phone" && !!KIT[k].pack === pack && !!KIT[k].worn === worn).map(name);
  const [pockets, packed, worn] = [where(false, false), where(true, false), where(false, true)];
  // A full pack's too long to list: its first few, and how many more.
  const pack = packed.length > PACK_SHOWN ? `${packed.slice(0, PACK_SHOWN).join(" · ")} (+${packed.length - PACK_SHOWN})` : packed.join(" · ");
  const kit = inv.kit.length === 0 ? [] : [
    ...(worn.length ? [`wearing: ${worn.join(" · ")}`] : []), `pockets: ${pockets.join(" · ")}`, ...(inv.pack ? [`pack: ${pack || "—"}`] : []),
  ];
  const rounds = gun && (inv.reloading > 0 ? "reloading" : `${inv.rounds[inv.selected]}/${gun.magazine}`);
  const mags = inv.items.flatMap((k, i) => {
    const g = ITEMS[k].gun;
    return g ? [{ rounds: inv.rounds[i]!, magazine: g.magazine, spare: inv.ammo[g.caliber], rifle: longGun(k), inHand: i === inv.selected, reloading: i === inv.selected && inv.reloading > 0 }] : [];
  });
  return { slots: inv.items.map((k) => ITEMS[k].name), selected: inv.selected, rounds, mags, kit, crosshair: !!gun, aiming: foot.aiming, sway: foot.sway };
}

/** Adds one car (position and forward direction, in the view frame) to a model's instances. */
/** Shop units' outlines as lines, a little above their floors. */
function unitOutlines(u: Units): FlatMesh {
  const n = u.points.length / 2, positions = new Float32Array(3 * n), indices = new Uint32Array(2 * n);
  for (let k = 0; k < u.count; k++) {
    const a = u.pointStart[k]!, e = u.pointStart[k + 1]!;
    for (let p = a; p < e; p++) {
      positions.set([u.points[2 * p]!, u.points[2 * p + 1]!, u.z[k]! + 0.1], 3 * p);
      indices.set([p, p + 1 < e ? p + 1 : a], 2 * p);
    }
  }
  return { positions, dims: 3, material: new Uint8Array(n), indices };
}

/** A shop's inside: its shell (floor, walls, ceiling), what's in it, and who works there. */
interface Interior {
  shell: SolidLayer;
  furniture: Furniture;
  staff: Staff;
}

/** A direction in a cell's frame, level, in the view frame. */
function dirToView(m: Float32Array, x: number, y: number): Vec3 {
  return [m[0]! * x + m[4]! * y, m[1]! * x + m[5]! * y, m[2]! * x + m[6]! * y];
}

/** A shop's furniture as props, in the view frame. */
function addFurniture(out: CarInstances, fu: Furniture, model: Float32Array): void {
  for (let k = 0; k < fu.count; k++) {
    addCar(out, fu.prop[k]!, { pos: toView(model, fu.x[k]!, fu.y[k]!, fu.z[k]!), fwd: dirToView(model, fu.fx[k]!, fu.fy[k]!) });
  }
}

/** The police station (OSM amenity=police) in the loaded cells nearest `me` (view frame), if there's one. */
const nearestStation = (cells: readonly CellGpu[], me: readonly number[]) => nearestPoi(cells, me, POLICE);
const POLICE = new Set(["police"]);

/** The point of interest of one of `kinds` in the loaded cells nearest `me` (view frame), if there's one. */
function nearestPoi(cells: readonly CellGpu[], me: readonly number[], kinds: ReadonlySet<string>): [number, number] | undefined {
  let best: [number, number] | undefined, bd = Infinity;
  for (const g of cells) {
    const p = g.pois, m = g.model;
    for (let i = 0; p && i < p.count; i++) {
      if (!kinds.has(p.kinds[p.kind[i]!]!)) continue;
      const [x, y] = [m[0]! * p.x[i]! + m[4]! * p.y[i]! + m[12]!, m[1]! * p.x[i]! + m[5]! * p.y[i]! + m[13]!];
      const d = Math.hypot(x - me[0]!, y - me[1]!);
      if (d < bd) [best, bd] = [[x, y], d];
    }
  }
  return best;
}

/**
 * The named street nearest `at` (view frame) in the loaded cells, as people say it (spoken); undefined if none's near.
 */
function streetNear(cells: readonly CellGpu[], at: readonly number[]): string | undefined {
  let best: string | undefined, bd = STREET_NEAR;
  for (const g of cells) {
    const r = g.roads, m = g.model;
    for (let e = 0; r && e < r.edges.count; e++) {
      const name = r.names[r.edges.name[e]!];
      if (!name) continue;
      for (let q = r.edges.pointStart[e]!; q < r.edges.pointStart[e + 1]!; q++) {
        const [x, y] = toView(m, r.points[2 * q]!, r.points[2 * q + 1]!, 0), d = Math.hypot(x - at[0]!, y - at[1]!);
        if (d < bd) [best, bd] = [name, d];
      }
    }
  }
  return best && spoken(best);
}

/** A street's name as people say it: without its direction or its kind ("East Leetsdale Drive": "Leetsdale"). */
const spoken = (name: string) => name.replace(/^(North|South|East|West|N|S|E|W)\s+/, "")
  .replace(/\s+(Street|Avenue|Drive|Boulevard|Road|Lane|Way|Place|Court|Parkway|Highway|St|Ave|Dr|Blvd|Rd)$/, "");

/**
 * A cell's shops lit by their own generator with the grid down (an open grocer's: grocery.ts; a gas station's:
 * fuel-stop.ts): a light at each one's door, out front (a street lamp's) and in the store (cell frame, as doorLights). Kept by cell.
 */
function generatorLights(g: CellGpu, cells: readonly CellGpu[]): { out: Float32Array; in: Float32Array } {
  const kept = generatorLit.get(g);
  if (kept && kept.cells === cells.length) return kept.lights;
  const d = g.doors, p = g.pois, out: number[] = [], inside: number[] = [];
  for (let i = 0; d && p && i < d.count; i++) {
    const j = d.poi[i]!;
    if (j < 0) continue;
    const kind = p.kinds[p.kind[j]!]!, id = p.osmId[j]!;
    if (!(kind === "fuel" ? byExit(cells, toView(g.model, p.x[j]!, p.y[j]!, 0)) : storeOpen(id, kind, false))) continue;
    out.push(d.x[i]! + d.uy[i]! * GENERATOR_LIT.out, d.y[i]! - d.ux[i]! * GENERATOR_LIT.out, d.z[i]!);
    inside.push(d.x[i]! - d.uy[i]! * GENERATOR_LIT.in, d.y[i]! + d.ux[i]! * GENERATOR_LIT.in, d.z[i]!);
  }
  const lights = { out: new Float32Array(out), in: new Float32Array(inside) };
  generatorLit.set(g, { lights, cells: cells.length });
  return lights;
}
/** Each cell's generator lights, and how many cells were loaded then (more: a freeway exit may have come in). */
const generatorLit = new WeakMap<CellGpu, { lights: { out: Float32Array; in: Float32Array }; cells: number }>();

/** Priority buildings' glows (hospitals, police, fire), PRIORITY_BRIGHT times a building's: every window on, the lot floodlit. */
function priorityLit(glows: Float32Array): Float32Array {
  for (let i = 0; i < glows.length; i += GLOW_STRIDE) glows[i + 6]! *= PRIORITY_BRIGHT;
  return glows;
}

/** Whether a gas station (its OSM id; where, view frame) has a generator, by byExit: kept by station, while the cells loaded stay as many. */
function stationPowered(osmId: number, at: readonly number[], cells: readonly CellGpu[]): boolean {
  const kept = powered.get(osmId);
  if (kept && kept.cells === cells.length) return kept.on;
  const on = byExit(cells, at);
  powered.set(osmId, { on, cells: cells.length });
  return on;
}
const powered = new Map<number, { on: boolean; cells: number }>();

/**
 * Whether a point (view frame) is on an evacuation route, in the loaded cells: by a freeway exit (a motorway_link within
 * EXIT_REACH), or on a US highway (a trunk road within HIGHWAY_REACH: OSM's class for them, there being no route
 * numbers in our roads).
 */
function byExit(cells: readonly CellGpu[], at: readonly number[]): boolean {
  for (const g of cells) {
    const r = g.roads, m = g.model;
    for (let e = 0; r && e < r.edges.count; e++) {
      const c = r.edges.class[e]!, reach = c === MOTORWAY_LINK ? EXIT_REACH : c === TRUNK ? HIGHWAY_REACH : 0;
      if (!reach) continue;
      for (let q = r.edges.pointStart[e]!; q < r.edges.pointStart[e + 1]!; q++) {
        const [x, y] = toView(m, r.points[2 * q]!, r.points[2 * q + 1]!, 0);
        if (Math.hypot(x - at[0]!, y - at[1]!) < reach) return true;
      }
    }
  }
  return false;
}
const MOTORWAY_LINK = ROAD_CLASSES.indexOf("motorway_link"), TRUNK = ROAD_CLASSES.indexOf("trunk");

/** The road node in the loaded cells nearest `at` (view frame), at least `beyond` m from it. */
function nearestRoad(cells: readonly CellGpu[], at: readonly number[], beyond: number): [number, number] | undefined {
  let best: [number, number] | undefined, bd = Infinity;
  for (const g of cells) {
    const r = g.roads, m = g.model;
    for (let n = 0; r && n < r.nodes.count; n++) {
      const [x, y] = [m[0]! * r.nodes.x[n]! + m[4]! * r.nodes.y[n]! + m[12]!, m[1]! * r.nodes.x[n]! + m[5]! * r.nodes.y[n]! + m[13]!];
      const d = Math.hypot(x - at[0]!, y - at[1]!);
      if (d >= beyond && d < bd) [best, bd] = [[x, y], d];
    }
  }
  return best;
}

/** Where a unit sets out from to reach `me`: the street by the nearest station; with none loaded, a street out of sight. */
function stationRoad(cells: readonly CellGpu[], me: readonly number[]): [number, number] | undefined {
  const station = nearestStation(cells, me);
  return station ? nearestRoad(cells, station, 0) : nearestRoad(cells, me, 400);
}

/** What a store of an OSM kind sells across its counter, if anything (the game's: everywhere selling guns sells them). */
const goodsFor = (kind: string): Good[] | undefined => (GUN_KINDS.has(kind) ? GUN_GOODS : undefined);

/** A shop's staff, standing still, as men or women by their body, in the view frame. */
/** Someone standing at `at` facing `fwd` (view frame), looking as `seed` draws them. */
function addPerson(out: PersonInstances, at: Vec3, fwd: Vec3, seed: number): void {
  if (PERSON_STRIDE * (out.count + 1) > out.data.length) {
    const grown = new Float32Array(out.data.length * 2);
    grown.set(out.data);
    out.data = grown;
  }
  out.data.set([...at, ...fwd, 0, 0, POSE.upright, 0, lookFor(seed)], PERSON_STRIDE * out.count++);
}

function addStaff(men: PersonInstances, women: PersonInstances, s: Staff, model: Float32Array): void {
  for (let k = 0; k < s.count; k++) {
    const out = s.body[k] === BODY.woman ? women : men;
    if (PERSON_STRIDE * (out.count + 1) > out.data.length) {
      const grown = new Float32Array(out.data.length * 2);
      grown.set(out.data);
      out.data = grown;
    }
    const at = toView(model, s.x[k]!, s.y[k]!, s.z[k]!), fwd = dirToView(model, s.fx[k]!, s.fy[k]!);
    // Each looks as where they stand draws them (the same each visit).
    out.data.set([...at, ...fwd, 0, 0, POSE.upright, 0, lookFor(Math.round(s.x[k]! * 100) ^ Math.imul(Math.round(s.y[k]! * 100), 7919))], PERSON_STRIDE * out.count++);
  }
}

/** A point in a cell's frame, in the view frame (`m`: the cell's frame → it, column-major). */
function toView(m: Float32Array, x: number, y: number, z: number): Vec3 {
  return [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!];
}

/**
 * Each business's door eases toward open while someone on foot (at `walker`, in the view frame) is within DOOR_OPENS
 * of it, else shut; front doors stay shut.
 */
function openDoors(d: Doors, open: Float32Array, model: Float32Array, walker: Vec3 | undefined, dt: number, home?: number): void {
  for (let k = 0; k < d.count; k++) {
    if (d.poi[k]! < 0 && k !== home) continue;  // front doors shut, but their own
    const at = walker && toView(model, d.x[k]!, d.y[k]!, d.z[k]!);
    const near = at !== undefined && Math.hypot(at[0] - walker![0], at[1] - walker![1], at[2] - walker![2]) < DOOR_OPENS;
    open[k] = Math.min(1, Math.max(0, open[k]! + (near ? 1 : -1) * dt / DOOR_SECONDS));
  }
}

/**
 * A cell's doors as door props, in the view frame (`model`: the cell's frame → it): set into their openings, facing
 * out, each slid along its wall as far as it's open.
 */
function addDoors(out: CarInstances, d: Doors, open: Float32Array, model: Float32Array): void {
  const m = model, door = PROPS.indexOf("door");
  for (let k = 0; k < d.count; k++) {
    const [ux, uy] = [d.ux[k]!, d.uy[k]!], slide = open[k]! * DOOR.width;
    const [x, y, z] = [d.x[k]! - uy * DOOR.inset + ux * slide, d.y[k]! + ux * DOOR.inset + uy * slide, d.z[k]!];
    addCar(out, door, { pos: toView(m, x, y, z), fwd: [m[0]! * uy - m[4]! * ux, m[1]! * uy - m[5]! * ux, m[2]! * uy - m[6]! * ux] });
  }
}

/** A cell's street lamps' posts (its lamps' heads, x, y, z: lamps.ts) within POST_DISTANCE of the eye. */
function addPosts(out: CarInstances, lamps: Float32Array, m: Float32Array, eye: ArrayLike<number>): void {
  const post = PROPS.indexOf("post"), fwd: Vec3 = [m[4]!, m[5]!, m[6]!];
  for (let i = 0; i < lamps.length; i += 3) {
    const at = toView(m, lamps[i]!, lamps[i + 1]!, lamps[i + 2]! - LAMP_HEIGHT);
    if (Math.hypot(at[0] - eye[0]!, at[1] - eye[1]!, at[2] - eye[2]!) < POST_DISTANCE) addCar(out, post, { pos: at, fwd });
  }
}

function addCar(out: CarInstances, model: number, { pos, fwd }: { pos: Vec3; fwd: Vec3 }): void {
  let data = out.data[model]!;
  const o = 6 * out.count[model]!++;
  if (o + 6 > data.length) {
    const grown = new Float32Array(data.length * 2);
    grown.set(data);
    out.data[model] = data = grown;
  }
  data.set([pos[0], pos[1], pos[2], fwd[0], fwd[1], fwd[2]], o);
}

/**
 * A coarse tile's ground's glow at night per vertex (0..255, for its streets: solid-layer's a_glow): by how built up
 * each of its fine cells is, its massing's triangles there against a downtown's (BUILT_UP), eased so suburbs show too.
 */
function streetGlow(mesh: { positions: Float32Array; indices: Uint16Array | Uint32Array; ranges: [number, number, number][] },
  massing: [number, number, number][]): Uint8Array {
  const built = new Map<number, number>();
  for (const [child, , count] of massing) built.set(child, (built.get(child) ?? 0) + count);
  // At least TILE_FLOOR of the tile's average (a city's glow is the city's: an interchange in it isn't dark).
  const children = new Set(mesh.ranges.map(([c]) => c)).size || 1;
  const average = [...built.values()].reduce((a, b) => a + b, 0) / children;
  const glow = new Uint8Array(mesh.positions.length / 3);
  // Ranges count triangles.
  for (const [child, first, count] of mesh.ranges) {
    const own = Math.max(built.get(child) ?? 0, TILE_FLOOR * average);
    const g = Math.round(255 * Math.sqrt(Math.min(1, own / BUILT_UP)));
    for (let i = 3 * first; i < 3 * (first + count); i++) glow[mesh.indices[i]!] = g;
  }
  return glow;
}

/** The time where they are, given as UTC (to read with timeZone "UTC"): the nominal zone of their longitude, an hour
 * per 15° (not the real zones' borders, nor summer time). */
function localTime(time: Date, lon: number): Date {
  return new Date(time.getTime() + Math.round(lon / 15) * 3_600_000);
}
