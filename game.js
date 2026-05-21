/* Mafia game — 11 players, roles, night/day, voting, Among Us–style music */

const ROLES = {
  MAFIA: "mafia",
  ANGEL: "angel",
  DETECTIVE: "detective",
  VILLAGER: "villager",
};

const NAME_POOL = [
  "Rose", "Annabel", "Jules", "Clara", "Theo", "Mabel", "Felix", "Ivy",
  "Hazel", "Owen", "Stella", "Silas", "Wren", "Margot", "Cora", "Tessa",
  "Miles", "Ada", "Jonah", "Poppy", "Ezra", "Fern", "Gideon", "Lottie",
  "Nell", "Simon", "Beatrice", "Hugh", "Delia", "Rufus",
];

const ROLE_META = {
  [ROLES.MAFIA]: {
    title: "Mafia",
    desc: "You kill with your partner at night. Blend in by day, spin stories in the square, and vote to eliminate villagers. Win when mafia equal or outnumber the town.",
    cardClass: "mafia",
  },
  [ROLES.ANGEL]: {
    title: "Angel",
    desc: "Each night you may save one player from the mafia's strike. You cannot save yourself. Help the town survive until the mafia are voted out.",
    cardClass: "angel",
  },
  [ROLES.DETECTIVE]: {
    title: "Detective",
    desc: "Each night, investigate one living player. You learn if they are mafia or not. Use that knowledge wisely when the town votes.",
    cardClass: "detective",
  },
  [ROLES.VILLAGER]: {
    title: "Villager",
    desc: "You have no night power. Listen to the morning story, discuss, and vote to banish suspects. Eliminate all mafia to win.",
    cardClass: "villager",
  },
};

let state = null;
let nightPayload = {};
let selectedTarget = null;
let music = null;
let discussState = { rumorShown: false, rumorText: null };
let chatTimer = null;
const CHAT_PHASES = ["day", "discuss", "vote"];
const MAFIA_CHAT_PHASES = ["night", "day", "discuss", "vote"];

/* ——— Among Us–style music (Web Audio, no external files) ——— */

class AmongUsMusic {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.loopTimer = null;
    this.playing = false;
    this.volume = 0.4;
    this.muted = true;
  }

  init() {
    if (this.ctx) return;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    this.master.connect(this.ctx.destination);
  }

  resume() {
    this.init();
    if (this.ctx.state === "suspended") this.ctx.resume();
  }

  setVolume(v) {
    this.volume = v;
    if (this.master && !this.muted) this.master.gain.value = v;
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : this.volume;
  }

  playNote(freq, start, dur, type = "square", vol = 0.08) {
    const t = this.ctx.currentTime + start;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  playPattern() {
    if (!this.ctx || this.muted) return;
    const bpm = 118;
    const beat = 60 / bpm;
    const melody = [
      [392, 0], [392, 0.5], [523.25, 1], [392, 1.5], [440, 2],
      [392, 2.5], [349.23, 3], [392, 3.5], [523.25, 4], [392, 4.5],
      [440, 5], [349.23, 5.5], [392, 6],
    ];
    melody.forEach(([f, off]) => this.playNote(f, off * beat, beat * 0.45, "square", 0.06));
    this.playNote(98, 0, beat * 8, "sine", 0.04);
    this.playNote(196, 0, beat * 8, "triangle", 0.02);
  }

  startLoop() {
    this.stopLoop();
    if (this.muted) return;
    const bpm = 118;
    const barLen = (60 / bpm) * 8 * 1000;
    const tick = () => {
      if (!this.playing || this.muted) return;
      this.playPattern();
      this.loopTimer = setTimeout(tick, barLen);
    };
    this.playing = true;
    tick();
  }

  stopLoop() {
    this.playing = false;
    if (this.loopTimer) clearTimeout(this.loopTimer);
    this.loopTimer = null;
  }

  toggle(on) {
    this.resume();
    if (on) {
      this.setMuted(false);
      this.startLoop();
    } else {
      this.setMuted(true);
      this.stopLoop();
    }
  }
}

/* ——— Game state ——— */

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pickBotNames(count, excludeName) {
  const pool = NAME_POOL.filter(
    (n) => n.toLowerCase() !== (excludeName || "").toLowerCase()
  );
  return shuffle(pool).slice(0, count);
}

/* ——— Character backstories (hints & chat reference these) ——— */

const BACKSTORY_ARCHETYPES = [
  {
    job: "runs the corner bakery on Mill Street",
    past: "fled the capital after a business partnership collapsed in scandal",
    hangout: "the bakery ovens",
    alibi: "swears they lock up at nine and sleep like a stone",
    quirk: "always has flour on their cuffs",
    rumorSeed: "the yeast smell hides something sharper at night",
  },
  {
    job: "is the town's only doctor",
    past: "trained abroad and arrived with more luggage than explanations",
    hangout: "the clinic on Orchard Lane",
    alibi: "claims every night is spent sterilizing instruments until dawn",
    quirk: "keeps a black bag no one is allowed to open",
    rumorSeed: "patients whisper about midnight visits to the cemetery",
  },
  {
    job: "teaches at the little schoolhouse",
    past: "once wrote a book the church called indecent",
    hangout: "the school bell tower",
    alibi: "insists they grade papers by candlelight and never leave",
    quirk: "corrects everyone's grammar when nervous",
    rumorSeed: "students say they hear pacing above the classroom after dark",
  },
  {
    job: "works the night shift at the tavern",
    past: "won the building in a card game nobody talks about",
    hangout: "the Rusty Lantern tavern cellar",
    alibi: "says the taps keep them busy until the sun comes up",
    quirk: "knows every secret but sells none cheaply",
    rumorSeed: "regulars swear they saw shadows moving in the locked cellar",
  },
  {
    job: "tends the mayor's gardens",
    past: "grew up on a farm that burned down under mysterious circumstances",
    hangout: "the greenhouse behind the manor",
    alibi: "claims they water orchids and sleep among the roses",
    quirk: "carries shears everywhere, even to funerals",
    rumorSeed: "the compost heap steamed the morning after the murder",
  },
  {
    job: "repairs clocks and watches",
    past: "inherited the shop from an uncle who vanished on a train",
    hangout: "the ticking workshop on High Street",
    alibi: "says they hear every hour strike and never step outside",
    quirk: "taps surfaces like they're listening for time",
    rumorSeed: "one stopped clock restarted at the exact moment of the scream",
  },
  {
    job: "writes for the weekly gazette",
    past: "was fired from a city paper for printing the wrong truth",
    hangout: "the print room behind the square",
    alibi: "claims they chase stories until the ink dries at midnight",
    quirk: "always has pencil lead on their fingers",
    rumorSeed: "a half-burned draft accused someone by name — then disappeared",
  },
  {
    job: "sells flowers from a cart",
    past: "came to town with a widow's savings and no family",
    hangout: "the market square stall",
    alibi: "swears they wilt bouquets and go straight home to their cat",
    quirk: "gives lilies only at funerals, never weddings",
    rumorSeed: "petals were found trampled near the crime scene",
  },
  {
    job: "is the blacksmith's apprentice",
    past: "ran away from a port city and won't say why",
    hangout: "the forge at the edge of town",
    alibi: "says the hammering deafens them and they collapse at curfew",
    quirk: "burns on their arms never quite heal",
    rumorSeed: "someone heard metal striking when the town was silent",
  },
  {
    job: "keeps bees and sells honey",
    past: "lived alone in the hills until the bees drove them down",
    hangout: "the hives past the old mill",
    alibi: "claims bees sting anyone who disturbs them after dusk",
    quirk: "smells sweet but their smile never reaches their eyes",
    rumorSeed: "bees swarmed toward the victim's window that night",
  },
  {
    job: "paints portraits for wealthy visitors",
    past: "left Paris—or so they say—with only a beret and debts",
    hangout: "the attic studio above the chemist",
    alibi: "insists they mix pigments until they cannot see straight",
    quirk: "sketches guests without looking at the paper",
    rumorSeed: "a canvas was covered before anyone could see who it depicted",
  },
  {
    job: "ferries goods across the river",
    past: "survived a shipwreck that took their entire crew",
    hangout: "the creaking dock at sundown",
    alibi: "says fog keeps them mooring boats, not murdering neighbors",
    quirk: "whistles the same tune before bad weather",
    rumorSeed: "wet footprints led from the water to the victim's door",
  },
  {
    job: "runs the boarding house",
    past: "buried two husbands and inherited more keys than smiles",
    hangout: "the front parlor with the lace curtains",
    alibi: "claims she counts linens until the hall clock chimes three",
    quirk: "knows which floorboard squeaks in every room",
    rumorSeed: "a guest registry page was torn out for last night",
  },
  {
    job: "is the undertaker's quiet assistant",
    past: "appeared after the last plague with perfect manners and no history",
    hangout: "the chapel preparation room",
    alibi: "swears they only handle the dead, never make them",
    quirk: "hums hymns off-key when anxious",
    rumorSeed: "a coffin nail was found bent near the alley",
  },
  {
    job: "trains hunting dogs for gentry",
    past: "was a soldier who won't speak about the war",
    hangout: "the kennels west of the church",
    alibi: "says the hounds howl and keep them running until morning",
    quirk: "always knows which way the wind blew last night",
    rumorSeed: "dogs refused to enter one particular yard",
  },
  {
    job: "sells spices and strange teas",
    past: "traveled from the east with recipes and rumors",
    hangout: "the cramped apothecary shop",
    alibi: "claims they brew sleep tea for the whole town by nine",
    quirk: "eyes every customer like they're measuring a dose",
    rumorSeed: "an empty vial labeled only with a skull was found in the gutter",
  },
  {
    job: "is the church organist",
    past: "was engaged to someone who died on the eve of the wedding",
    hangout: "the organ loft",
    alibi: "insists they practice fugues until their fingers bleed",
    quirk: "flinches when anyone claps",
    rumorSeed: "one note held too long the night of the killing",
  },
  {
    job: "breeds prize chickens for the fair",
    past: "lost a fortune betting on races in another county",
    hangout: "the coop behind their cottage",
    alibi: "says roosters wake them and that's the only alarm they need",
    quirk: "talks to birds like they're jurors",
    rumorSeed: "feathers not from any local breed were found on the path",
  },
  {
    job: "works as the mayor's clerk",
    past: "failed the bar exam twice and never left town out of spite",
    hangout: "the records office",
    alibi: "claims filing taxes for ghosts keeps them honest and busy",
    quirk: "remembers every birth date but forgets faces",
    rumorSeed: "a ledger entry was altered in fresh ink",
  },
  {
    job: "mends fishing nets for the dockmen",
    past: "was rumored to be a smuggler before they went legitimate",
    hangout: "the net shed smelling of tar",
    alibi: "swears they knot rope until their hands cramp and vision blurs",
    quirk: "never takes off a silver ring on their left thumb",
    rumorSeed: "tar stains matched a path only dock workers use",
  },
];

function assignAllBackstories(players) {
  const archetypes = shuffle([...BACKSTORY_ARCHETYPES]);
  players.forEach((p, i) => {
    const archetype = archetypes[i];
    p.backstory = {
      ...archetype,
      bio: `${p.name} ${archetype.job}. ${archetype.past.charAt(0).toUpperCase() + archetype.past.slice(1)}. Around town they're known for ${archetype.quirk}.`,
    };
  });
}

function backstoryHintFor(subject, truthful) {
  const b = subject.backstory;
  if (!b) return null;

  if (truthful) {
    const templates = [
      `You know <strong>${subject.name}</strong> — ${b.job}. They ${b.alibi} Yet someone saw fresh movement near <em>${b.hangout}</em> after midnight, and ${b.rumorSeed}.`,
      `Remember ${subject.name}'s story: ${b.past}. A witness links them to <em>${b.hangout}</em> the night it happened, not tucked in bed like they claim.`,
      `<strong>${subject.name}</strong> ${b.job}. ${b.quirk}. Last night a neighbor swears ${b.rumorSeed} — hard to square with an innocent conscience.`,
      `Clue tied to backstory: <strong>${subject.name}</strong> always says they ${b.alibi} But mud from <em>${b.hangout}</em> was tracked to the square.`,
    ];
    return randomChoice(templates);
  }

  const templates = [
    `<strong>${subject.name}</strong> ${b.job} — an easy target. Folks gossip that ${b.rumorSeed}, but three alibis place them at the tavern. Frame job?`,
    `Suspicion falls on ${subject.name} because ${b.past} — unfair, maybe. They ${b.alibi} Someone wants you to blame the outsider.`,
    `Rumor weaponizes ${subject.name}'s past: "${b.rumorSeed}." Sounds damning… until you learn the mill wheel was broken all night.`,
    `They point at <strong>${subject.name}</strong> (${b.quirk}). Classic scapegoat. ${b.hangout} was locked — the smith swears it.`,
  ];
  return randomChoice(templates);
}

function crossBackstoryHint(subject, other) {
  const s = subject.backstory;
  const o = other.backstory;
  if (!s || !o) return null;
  const templates = [
    `A scrap of paper mentions <em>${o.hangout}</em>. <strong>${subject.name}</strong> (${s.job}) was seen arguing there yesterday — they still ${s.alibi}`,
    `<strong>${other.name}</strong> and <strong>${subject.name}</strong> share a history: ${other.name} ${o.past}, while ${subject.name} ${s.rumorSeed}. Coincidence?`,
    `Someone heard <strong>${subject.name}</strong> near ${other.name}'s workplace (<em>${o.hangout}</em>). ${subject.name} insists they ${s.alibi}`,
  ];
  return randomChoice(templates);
}

function getMafiaPartner(player) {
  if (!player || player.role !== ROLES.MAFIA) return null;
  return state.players.find(
    (p) => p.id !== player.id && p.role === ROLES.MAFIA
  );
}

function createGame(humanName) {
  const trimmed = humanName.trim() || "You";
  const names = pickBotNames(10, trimmed);
  const players = [
    { id: 0, name: trimmed, isHuman: true, alive: true, role: null },
    ...names.map((name, i) => ({
      id: i + 1,
      name,
      isHuman: false,
      alive: true,
      role: null,
    })),
  ];

  const roles = [
    ROLES.MAFIA, ROLES.MAFIA,
    ROLES.ANGEL,
    ROLES.DETECTIVE,
    ...Array(7).fill(ROLES.VILLAGER),
  ];
  const shuffled = shuffle(roles);
  players.forEach((p, i) => {
    p.role = shuffled[i];
  });
  assignAllBackstories(players);

  return {
    players,
    day: 1,
    phase: "role",
    human: players[0],
    lastNight: null,
    detectiveLast: null,
    gameOver: false,
    winner: null,
    mafiaChatInitialized: false,
  };
}

function alivePlayers() {
  return state.players.filter((p) => p.alive);
}

function humanPlayer() {
  return state.players.find((p) => p.isHuman);
}

function mafiaPlayers() {
  return state.players.filter((p) => p.alive && p.role === ROLES.MAFIA);
}

function countByRole(role) {
  return alivePlayers().filter((p) => p.role === role).length;
}

function checkWin() {
  const alive = alivePlayers();
  const mafia = alive.filter((p) => p.role === ROLES.MAFIA).length;
  const town = alive.length - mafia;
  if (mafia === 0) return "town";
  if (mafia >= town) return "mafia";
  return null;
}

function randomChoice(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function aliveExcept(ids) {
  const set = new Set(Array.isArray(ids) ? ids : [ids]);
  return alivePlayers().filter((p) => !set.has(p.id));
}

/* ——— AI night logic ——— */

function aiMafiaKill() {
  const mafia = mafiaPlayers();
  const targets = aliveExcept(mafia.map((m) => m.id));
  if (!targets.length) return null;
  const nonMafia = targets.filter((t) => t.role !== ROLES.MAFIA);
  const pool = nonMafia.length ? nonMafia : targets;
  return randomChoice(pool);
}

function aiAngelSave(killTarget) {
  const angel = state.players.find((p) => p.alive && p.role === ROLES.ANGEL);
  if (!angel || angel.isHuman) return null;
  if (Math.random() < 0.55 && killTarget) return killTarget;
  return Math.random() < 0.25 ? randomChoice(alivePlayers()) : null;
}

function aiDetectiveInvestigate() {
  const det = state.players.find((p) => p.alive && p.role === ROLES.DETECTIVE && !p.isHuman);
  if (!det) return null;
  const targets = aliveExcept(det.id);
  return randomChoice(targets);
}

function aiVotes() {
  const votes = {};
  const alive = alivePlayers();
  const mafia = mafiaPlayers();
  const mafiaIds = new Set(mafia.map((m) => m.id));

  alive.forEach((voter) => {
    if (voter.isHuman) return;
    let pool = alive.filter((p) => p.id !== voter.id);
    if (voter.role === ROLES.MAFIA) {
      pool = pool.filter((p) => !mafiaIds.has(p.id));
      if (!pool.length) pool = alive.filter((p) => p.id !== voter.id);
    } else {
      const susMafia = pool.filter((p) => mafiaIds.has(p.id));
      if (susMafia.length && Math.random() < 0.15) pool = susMafia;
    }
    const pick = randomChoice(pool);
    if (pick) votes[voter.id] = pick.id;
  });
  return votes;
}

/* ——— Story generation ——— */

function playerById(id) {
  return state.players.find((p) => p.id === id);
}

function pickWitness(night) {
  if (night.saveTarget != null) {
    const s = playerById(night.saveTarget);
    if (s && s.alive) return s.name;
  }
  const pool = alivePlayers().filter((p) => p.id !== night.killTarget);
  return pool.length ? randomChoice(pool).name : null;
}

function generateDeathStory(victimName, witnessName) {
  const wild = [
    `<em>${victimName}</em> was found upside-down in the town fountain, clutching a rubber duck and a note that only said "quack justice."`,
    `The bell tower rang at 3 AM. When they opened the door, <em>${victimName}</em> was somehow wedged between the bells, still wearing one slipper and a crown made of pretzels.`,
    `<em>${victimName}</em> had agreed to pet-sit the mayor's emotionally unstable parrot. By sunrise the cage was empty and <em>${victimName}</em> was discovered in the chandelier, feathers in their hair, whispering stock prices.`,
    `Someone left a trail of glitter from the bakery to the docks. At the end: <em>${victimName}</em>, frozen mid-macarena, a fish cracker lodged in their pocket watch.`,
    `<em>${victimName}</em> tried to prove the abandoned mill wasn't haunted. The mill disagreed violently. They were found inside a spinning grain sack like a tragic burrito.`,
    `A karaoke night went wrong. Very wrong. <em>${victimName}</em> was still holding the mic, but the song had become silence and the floor was covered in suspiciously festive confetti.`,
    `<em>${victimName}</em> swore the garden gnomes were harmless. At dawn every gnome was facing the same direction — toward <em>${victimName}</em>, who was buried to the eyebrows in mulch with a single daisy on their chest.`,
    `The library's "quiet zone" finally lived up to its name. <em>${victimName}</em> was discovered between two encyclopedias titled <strong>Regret</strong> and <strong>Oops</strong>, ink on their fingers, a bookmark reading "not finished."`,
    `<em>${victimName}</em> challenged the blacksmith to arm-wrestle for free nails. Witnesses say the anvil won. They were found hugging a horseshoe like it was a teddy bear.`,
    `A hot-air balloon landed in the square — empty. Hours later, <em>${victimName}</em> fell out of a cloud (according to one child) and landed in a pie contest tent, crowned "Most Surprising Entry."`,
    `<em>${victimName}</em> insisted on testing homemade rocket boots behind the tavern. The boots worked. The landing did not. They left a crater shaped suspiciously like a guilty conscience.`,
    `The town clock stopped at midnight. So did <em>${victimName}</em>, discovered in the clockmaker's shop, covered in caramel and gear oil, holding a sign: "I can fix it."`,
  ];
  let html = `<p>${randomChoice(wild)}</p>`;
  if (witnessName) {
    const survival = [
      `<p><em>${witnessName}</em> was right there when it happened — same room, same nightmare, same impossible odds — and somehow walked away without a scratch. The town keeps asking why <em>${witnessName}</em> survived and <em>${victimName}</em> didn't.</p>`,
      `<p>Everyone remembers seeing <em>${witnessName}</em> with <em>${victimName}</em> earlier that evening. When the chaos ended, only <em>${witnessName}</em> stumbled out, pale but breathing, refusing to explain what they saw.</p>`,
      `<p><em>${witnessName}</em> claims they "just stepped out for air" seconds before the worst of it. Convenient. They were covered in the same strange glitter found on <em>${victimName}</em> — but very much alive.</p>`,
    ];
    html += randomChoice(survival);
  }
  return html;
}

function generateNearDeathStory(targetName, witnessName) {
  const wild = [
    `<em>${targetName}</em> was ambushed in the old bathhouse by a figure in a trench coat and dramatic fog. They survived — barely — because the coat got caught in a towel rack and the killer fled cursing.`,
    `A piano fell through the ceiling. Not metaphorically. <em>${targetName}</em> rolled sideways at the last second; the piano now belongs to the town museum of "almosts."`,
    `<em>${targetName}</em> woke to someone humming a lullaby made of threats. They played dead behind the couch until dawn. The couch is now a local celebrity.`,
    `Someone tried to poison <em>${targetName}</em>'s midnight tea. They switched cups with a garden gnome. The gnome did not survive. <em>${targetName}</em> did, shaking and furious.`,
    `<em>${targetName}</em> was chased across rooftops by a shadow that laughed like a broken accordion. They leapt onto a laundry line, surfed three rooftops, and lived to tell the tale with ripped pants and zero dignity.`,
    `The mafia left a playing card on <em>${targetName}</em>'s pillow. They slept in the barn instead. At 2 AM the pillow exploded into confetti in the empty bedroom — <em>${targetName}</em> watched from the hay, wide-eyed.`,
  ];
  let html = `<p>${randomChoice(wild)}</p>`;
  if (witnessName && witnessName !== targetName) {
    html += `<p><em>${witnessName}</em> was with <em>${targetName}</em> when the attack went down — same alley, same terror — and both somehow made it out. The town is convinced someone was watching over them.</p>`;
  }
  return html;
}

function generateMorningStory(night) {
  const day = state.day;
  const lines = [];
  lines.push(`<p>Dawn breaks on day ${day}. The square fills with gasps, theories, and at least one person selling conspiracy muffins.</p>`);

  const victim = night.killTarget != null ? playerById(night.killTarget) : null;
  const witnessName = pickWitness(night);

  if (night.died != null && victim) {
    lines.push(generateDeathStory(victim.name, witnessName));
  } else if (night.killTarget != null && victim) {
    const savedName = victim.name;
    lines.push(generateNearDeathStory(savedName, witnessName));
    lines.push(`<p>No funeral today — but nobody sleeps easy tonight.</p>`);
  } else {
    const quiet = [
      `<p>The night was obnoxiously peaceful. Too peaceful. Even the dogs refused to bark, like they knew something we didn't.</p>`,
      `<p>Either the mafia overslept, or someone powerful scared them off. The town pretends to be relieved while checking locks twice.</p>`,
    ];
    lines.push(`<p>${randomChoice(quiet)}</p>`);
  }

  const alive = alivePlayers();
  if (alive.length <= 5) {
    lines.push(`<p>Only <strong>${alive.length}</strong> remain. Every word in the square feels like a trap.</p>`);
  }

  return lines.join("");
}

/* ——— Town chat & rumors ——— */

const CHAT_OPENERS = [
  (n, ctx) => `I still cannot believe what happened to ${ctx}.`,
  (n) => `If the killer is in this chat, I swear I'll scream.`,
  (n) => `We need to talk before we vote.`,
  (n, ctx) => `Did anyone see ${ctx} yesterday?`,
  (n) => `I didn't sleep. Not one minute.`,
  (n, other) => `${other}, you were quiet last night. Care to explain?`,
  (n) => `My nerves are shredded. Who do we trust?`,
];

const CHAT_REPLIES = [
  (n, who) => `${who}, that's a bold accusation with zero receipts.`,
  (n, who) => `Hearing you, ${who}. My gut disagrees but my gut is a liar.`,
  (n) => `Can we not mob someone because we're scared?`,
  (n, who) => `Interesting, ${who}. I'm side-eyeing everyone equally.`,
  (n) => `I'm writing every name down in my little notebook. No reason.`,
  (n, who) => `${who} — if you're innocent, act like it. If you're not… well.`,
];

const CHAT_BANTER = [
  (n, other) => `${other}, stop staring at me like that.`,
  (n) => `The muffins at the square taste like fear today.`,
  (n, other) => `I was with ${other} earlier. Make of that what you will.`,
  (n) => `Someone's lying. I can smell it. Or maybe that's the mill.`,
];

function backstoryChatLine(speaker, target) {
  const t = target.backstory;
  if (!t) return null;
  const lines = [
    `${target.name}, you ${t.alibi} — so what's the story with ${t.hangout} last night?`,
    `I read about ${target.name}: ${t.past}. Starting to wonder.`,
    `${target.name} ${t.job}. ${t.quirk}. Not accusing… yet.`,
    `If ${t.rumorSeed}, someone should say it out loud instead of whispering.`,
    `${target.name}, innocent or not, people talk about ${t.hangout} whenever something goes wrong.`,
  ];
  return randomChoice(lines);
}

function generateSubtleHint() {
  const truthful = Math.random() < 0.45;
  const alive = alivePlayers();
  const mafiaAlive = alive.filter((p) => p.role === ROLES.MAFIA);
  const innocents = alive.filter((p) => p.role !== ROLES.MAFIA);

  let subject;
  if (truthful && mafiaAlive.length) {
    subject = randomChoice(mafiaAlive);
  } else {
    subject = randomChoice(innocents.length ? innocents : alive);
  }

  const useCross = Math.random() < 0.35 && alive.length > 2;
  let text;
  if (useCross) {
    const other = randomChoice(alive.filter((p) => p.id !== subject.id));
    text = crossBackstoryHint(subject, other);
  }
  if (!text) text = backstoryHintFor(subject, truthful);
  if (!text) {
    text = truthful
      ? `Someone links <strong>${subject.name}</strong> to the night of the crime — details match what townsfolk already whisper.`
      : `Gossip tries to pin it on <strong>${subject.name}</strong>, but their backstory makes a convenient shield.`;
  }

  return {
    text: `<span class="hint-tied">${text}</span>`,
    truthful,
    subjectName: subject.name,
    tiedToBackstory: true,
  };
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function postTownChat({ speaker, text, isHuman = false, system = false }) {
  const feed = document.getElementById("chat-feed");
  if (!feed) return;
  const div = document.createElement("div");
  div.className = "chat-msg" + (system ? " system" : isHuman ? " you" : " bot");
  if (system) {
    div.textContent = text;
  } else {
    div.innerHTML = `<span class="speaker">${escapeHtml(speaker)}</span>${escapeHtml(text)}`;
  }
  feed.appendChild(div);
  feed.scrollTop = feed.scrollHeight;
}

function renderChatOnline() {
  const el = document.getElementById("chat-online");
  if (!el || !state) return;
  el.innerHTML = "";
  alivePlayers().forEach((p) => {
    const span = document.createElement("span");
    span.className = "online-name" + (p.isHuman ? " you" : "");
    span.textContent = p.name + (p.isHuman ? " (you)" : "");
    el.appendChild(span);
  });
}

function updateChatVisibility() {
  updateSidePanels();
}

function isMafiaChatActive() {
  const human = humanPlayer();
  return (
    state &&
    human?.role === ROLES.MAFIA &&
    human.alive &&
    MAFIA_CHAT_PHASES.includes(state.phase)
  );
}

function updateSidePanels() {
  const column = document.getElementById("chat-column");
  const townPanel = document.getElementById("town-chat-panel");
  const mafiaPanel = document.getElementById("mafia-chat-panel");
  const layout = document.getElementById("game-layout");
  const townActive = state && CHAT_PHASES.includes(state.phase);
  const mafiaActive = isMafiaChatActive();

  if (townPanel) townPanel.classList.toggle("hidden", !townActive);
  if (mafiaPanel) mafiaPanel.classList.toggle("hidden", !mafiaActive);
  if (column) column.classList.toggle("hidden", !townActive && !mafiaActive);
  if (layout) {
    layout.classList.toggle("with-chat", townActive || mafiaActive);
    layout.classList.toggle("with-mafia-chat", mafiaActive);
  }
  if (mafiaActive) {
    renderMafiaChatHeader();
    setMafiaChatInputEnabled();
    initMafiaChatIfNeeded();
  }
}

/* ——— Mafia private chat ——— */

function postMafiaChat({ speaker, text, isYou = false, isPartner = false, system = false }) {
  const feed = document.getElementById("mafia-chat-feed");
  if (!feed) return;
  const div = document.createElement("div");
  div.className =
    "chat-msg" +
    (system ? " system" : isYou ? " mafia-you" : isPartner ? " mafia-partner" : " mafia-partner");
  if (system) {
    div.textContent = text;
  } else {
    div.innerHTML = `<span class="speaker">${escapeHtml(speaker)}</span>${escapeHtml(text)}`;
  }
  feed.appendChild(div);
  feed.scrollTop = feed.scrollHeight;
}

function renderMafiaChatHeader() {
  const label = document.getElementById("mafia-partner-label");
  if (!label) return;
  const human = humanPlayer();
  const partner = getMafiaPartner(human);
  if (!partner) {
    label.textContent = "Partner: none";
    return;
  }
  label.textContent = partner.alive
    ? `Your partner: ${partner.name}`
    : `Your partner: ${partner.name} (fallen)`;
}

function setMafiaChatInputEnabled() {
  const form = document.getElementById("form-mafia-chat");
  const input = document.getElementById("mafia-chat-input");
  const active = isMafiaChatActive();
  const partner = getMafiaPartner(humanPlayer());
  const canSend = active && partner?.alive;
  if (form) form.classList.toggle("hidden", !canSend);
  if (input) {
    input.disabled = !canSend;
    input.placeholder = canSend
      ? `Message ${partner.name}…`
      : partner
        ? `${partner.name} is gone — channel closed`
        : "No partner";
  }
}

function initMafiaChatIfNeeded() {
  if (!state || state.mafiaChatInitialized) return;
  const human = humanPlayer();
  if (human.role !== ROLES.MAFIA) return;
  const partner = getMafiaPartner(human);
  state.mafiaChatInitialized = true;

  postMafiaChat({
    speaker: "System",
    text: "Encrypted channel open. The town cannot see this chat.",
    system: true,
  });
  if (partner) {
    postMafiaChat({
      speaker: partner.name,
      text: `I'm ${partner.name} — your mafia partner. Only we can read this. Coordinate kills at night and lies by day.`,
      isPartner: true,
    });
  }
}

function partnerMafiaReply(humanText) {
  const human = humanPlayer();
  const partner = getMafiaPartner(human);
  if (!partner?.alive) return;

  const msg = humanText.toLowerCase();
  const mafiaIds = mafiaPlayers().map((m) => m.id);
  const targets = aliveExcept(mafiaIds);
  let text;

  if (state.phase === "night") {
    if (targets.length && (msg.includes("kill") || msg.includes("target") || msg.includes("who"))) {
      const pick = randomChoice(targets);
      text = `I back hitting ${pick.name}. ${pick.backstory?.alibi || "Weak story."} — your call, ${human.name}.`;
    } else if (msg.includes("agree") || msg.includes("yes") || msg.includes("ok")) {
      text = `Good. Pick the target below and confirm — I'll stay quiet in town chat.`;
    } else {
      const pick = targets.length ? randomChoice(targets) : null;
      text = pick
        ? `Tonight I'm eyeing ${pick.name}. Tell me if you want someone else.`
        : `No good targets left. We're in trouble.`;
    }
  } else {
    const frame = targets.length ? randomChoice(targets) : null;
    const replies = [
      `Copy, ${human.name}. In the town chat I'll act shocked — sell it hard.`,
      `Agreed. Don't defend me openly; we stay strangers in public.`,
      `Smart. I'll push doubt on whoever the town already side-eyes.`,
      frame
        ? `Let's steer the vote toward ${frame.name}. I'll bring up their backstory in public chat.`
        : `Keep cool in the square. One slip and we're done.`,
    ];
    if (msg.includes("vote") && frame) {
      text = `Vote phase — pile on ${frame.name}. I'll say I saw them near the scene.`;
    } else if (msg.includes("suspect") || msg.includes("blame")) {
      text = frame
        ? `Yes, blame ${frame.name}. Their alibi is "${frame.backstory?.alibi || "shaky"}".`
        : randomChoice(replies);
    } else {
      text = randomChoice(replies);
    }
  }

  postMafiaChat({ speaker: partner.name, text, isPartner: true });
}

function onMafiaSpeak(text) {
  const human = humanPlayer();
  if (!text.trim() || human.role !== ROLES.MAFIA || !human.alive) return;
  const partner = getMafiaPartner(human);
  if (!partner?.alive) return;

  postMafiaChat({ speaker: human.name + " (you)", text: text.trim(), isYou: true });
  setTimeout(() => partnerMafiaReply(text.trim()), 500 + Math.random() * 800);
}

function clearMafiaChat() {
  const feed = document.getElementById("mafia-chat-feed");
  if (feed) feed.innerHTML = "";
  if (state) state.mafiaChatInitialized = false;
}

function openMafiaChatForPhase() {
  if (!isMafiaChatActive()) return;
  const partner = getMafiaPartner(humanPlayer());
  if (state.phase === "night" && partner?.alive && state.lastMafiaNightPing !== state.day) {
    state.lastMafiaNightPing = state.day;
    setTimeout(() => {
      postMafiaChat({
        speaker: partner.name,
        text: `Night ${state.day} — who are we taking out? Message me, then choose your target.`,
        isPartner: true,
      });
    }, 900);
  }
}

function setChatInputEnabled() {
  const human = humanPlayer();
  const form = document.getElementById("form-chat");
  const input = document.getElementById("chat-input");
  const canChat = human && human.alive && state && CHAT_PHASES.includes(state.phase);
  if (form) form.classList.toggle("hidden", !canChat);
  if (input) {
    input.disabled = !canChat;
    input.placeholder = canChat ? "Message the town…" : "You cannot speak (eliminated)";
  }
}

function stopBotChatter() {
  if (chatTimer) clearInterval(chatTimer);
  chatTimer = null;
}

function nightContextName() {
  if (state.lastNight?.died != null) return playerById(state.lastNight.died)?.name;
  if (state.lastNight?.killTarget != null) return playerById(state.lastNight.killTarget)?.name;
  return "last night";
}

function randomAliveSpeaker(excludeId) {
  const pool = alivePlayers().filter((p) => p.id !== excludeId);
  return pool.length ? randomChoice(pool) : null;
}

function allBotsSpeak(count) {
  const bots = shuffle(alivePlayers().filter((p) => !p.isHuman));
  const ctx = nightContextName();
  const take = Math.min(count, bots.length);
  bots.slice(0, take).forEach((bot, i) => {
    setTimeout(() => {
      const other = randomAliveSpeaker(bot.id);
      let text;
      if (other && Math.random() < 0.55) {
        text = backstoryChatLine(bot, other);
      }
      if (!text) {
        const fn = randomChoice(CHAT_OPENERS);
        text = other ? fn(bot.name, other.name) : fn(bot.name, ctx);
      }
      postTownChat({ speaker: bot.name, text });
    }, i * 550 + Math.random() * 400);
  });
}

function botsReplyTo(speakerName, count = 3) {
  const cleanName = speakerName.replace(" (you)", "");
  const speaker = state.players.find((p) => p.name === cleanName);
  const others = shuffle(
    alivePlayers().filter((p) => p.name !== cleanName)
  ).slice(0, count);
  others.forEach((bot, i) => {
    setTimeout(() => {
      let text;
      if (speaker && Math.random() < 0.5) {
        text = backstoryChatLine(bot, speaker);
      }
      if (!text) {
        const fn = randomChoice(CHAT_REPLIES);
        text = fn(bot.name, cleanName);
      }
      postTownChat({ speaker: bot.name, text });
    }, 400 + i * 650);
  });
}

function stirConversation() {
  allBotsSpeak(alivePlayers().length - 1);
  setTimeout(() => maybeDropPreVoteRumor(), 2000);
}

function maybeDropPreVoteRumor() {
  if (discussState.rumorShown) return;
  const rumor = generateSubtleHint();
  discussState.rumorShown = true;
  discussState.rumorText = rumor;
  const box = document.getElementById("rumor-hint");
  if (box) {
    box.innerHTML = `<strong>Whisper before the vote</strong>${rumor.text}<span class="muted" style="display:block;margin-top:0.5rem;font-size:0.8rem;">Tied to someone's backstory — may be true or a trap. Check the roster.</span>`;
    box.classList.remove("hidden");
  }
  postTownChat({
    speaker: "Whisper",
    text: rumor.text.replace(/<[^>]+>/g, ""),
    system: true,
  });
}

function startBotChatter() {
  stopBotChatter();
  chatTimer = setInterval(() => {
    if (!state || !CHAT_PHASES.includes(state.phase)) return;
    const speaker = randomAliveSpeaker(-1);
    if (!speaker || speaker.isHuman) return;
    const other = randomAliveSpeaker(speaker.id);
    let text = other && Math.random() < 0.4 ? backstoryChatLine(speaker, other) : null;
    if (!text) {
      const fn = randomChoice(CHAT_BANTER);
      text = other ? fn(speaker.name, other.name) : fn(speaker.name);
    }
    postTownChat({ speaker: speaker.name, text });
  }, 7000);
}

function openTownChatForDay() {
  updateChatVisibility();
  renderChatOnline();
  setChatInputEnabled();
  postTownChat({
    speaker: "Town crier",
    text: `— Day ${state.day}: chat is open. Read everyone's backstory above — clues may connect to what you know about them. —`,
    system: true,
  });
  setTimeout(() => allBotsSpeak(4), 400);
  startBotChatter();
}

function onPlayerSpeak(text) {
  const human = humanPlayer();
  if (!text.trim() || !human.alive) return;
  postTownChat({ speaker: human.name + " (you)", text: text.trim(), isHuman: true });
  botsReplyTo(human.name, Math.min(4, alivePlayers().length - 1));
  if (state.phase === "discuss") maybeDropPreVoteRumor();
}

function showRoundEndHint() {
  const hint = generateSubtleHint();
  state.lastRoundHint = hint;
  const box = document.getElementById("round-hint");
  if (box) {
    box.innerHTML = `<strong>End of round — who might be mafia?</strong>${hint.text}<span class="muted">Connect this to the town backstories you read — or it could be bait.</span>`;
    box.classList.remove("hidden");
  }
}

function startDiscussion() {
  state.phase = "discuss";
  discussState = { rumorShown: false, rumorText: null };
  document.getElementById("rumor-hint")?.classList.add("hidden");
  updateChatVisibility();
  renderChatOnline();
  setChatInputEnabled();
  postTownChat({
    speaker: "Town crier",
    text: "Debate in the square! Use the chat — then open the vote when ready.",
    system: true,
  });
  renderTownRoster();
  stirConversation();
  renderPlayerChips("discuss-players");
  showScreen("discuss");
}

function generateVoteStory(eliminated, votes) {
  if (!eliminated) {
    return `<p>The ballots split — no majority. Nobody is banished today. Suspicion only grows.</p>`;
  }
  const p = playerById(eliminated);
  const wasMafia = p.role === ROLES.MAFIA;
  const reveal = wasMafia ? " As they leave, a telltale glint — <strong>mafia</strong>." : " They protest innocence to the end.";
  return `<p>The town points at <strong>${p.name}</strong>. Exiled by vote.${reveal}</p>`;
}

/* ——— DOM ——— */

const screens = {
  welcome: document.getElementById("screen-welcome"),
  role: document.getElementById("screen-role"),
  night: document.getElementById("screen-night"),
  day: document.getElementById("screen-day"),
  discuss: document.getElementById("screen-discuss"),
  vote: document.getElementById("screen-vote"),
  result: document.getElementById("screen-result"),
  over: document.getElementById("screen-over"),
};

function showScreen(name) {
  Object.values(screens).forEach((el) => el.classList.remove("active"));
  screens[name].classList.add("active");
  updateSidePanels();
  setChatInputEnabled();
  updateFooter();
}

function updateFooter() {
  const alive = alivePlayers().length;
  document.getElementById("alive-count").textContent = `${alive} player${alive === 1 ? "" : "s"}`;
  const hints = {
    role: "Learn your role",
    night: "Night phase",
    day: "Read the story",
    discuss: "Town square debate",
    vote: "Cast your vote",
    result: "Vote tally",
    over: "Game ended",
  };
  document.getElementById("phase-hint").textContent = hints[state?.phase] || "—";
}

function renderPlayerChips(containerId) {
  const el = document.getElementById(containerId);
  el.innerHTML = "";
  state.players.forEach((p) => {
    const chip = document.createElement("span");
    chip.className = "chip" + (p.isHuman ? " you" : "") + (p.alive ? "" : " dead");
    chip.textContent = p.name + (p.isHuman ? " (you)" : "") + (p.alive ? "" : " ✝");
    el.appendChild(chip);
  });
}

function buildPlayerButtons(container, { allowDead = false, onSelect, excludeIds = [] } = {}) {
  container.innerHTML = "";
  const exclude = new Set(excludeIds);
  state.players.forEach((p) => {
    if (!allowDead && !p.alive) return;
    if (exclude.has(p.id)) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "player-btn" + (p.alive ? "" : " dead");
    btn.dataset.id = String(p.id);
    btn.innerHTML = `<span class="name">${p.name}${p.isHuman ? " (you)" : ""}</span><span class="meta">${p.alive ? "Alive" : "Dead"}</span>`;
    if (!p.alive) btn.disabled = true;
    btn.addEventListener("click", () => {
      container.querySelectorAll(".player-btn").forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
      selectedTarget = p.id;
      if (onSelect) onSelect(p.id);
    });
    container.appendChild(btn);
  });
}

/* ——— Screens ——— */

function renderTownRoster() {
  const list = document.getElementById("roster-list");
  if (!list || !state) return;
  list.innerHTML = "";
  state.players.forEach((p) => {
    const item = document.createElement("div");
    item.className = "roster-item" + (p.alive ? "" : " dead");
    const b = p.backstory;
    item.innerHTML = `
      <div class="roster-name${p.isHuman ? " you" : ""}">${escapeHtml(p.name)}${p.isHuman ? " (you)" : ""}${p.alive ? "" : " — deceased"}</div>
      <div>${escapeHtml(b?.bio || "")}</div>
      <div class="muted" style="margin-top:0.35rem;font-size:0.8rem;">Says: "${escapeHtml(b?.alibi || "")}" · Often at: ${escapeHtml(b?.hangout || "")}</div>
    `;
    list.appendChild(item);
  });
}

function showRoleScreen() {
  const human = humanPlayer();
  const meta = ROLE_META[human.role];
  const card = document.getElementById("role-card");
  card.className = "card role-card " + meta.cardClass;
  document.getElementById("role-title").textContent = meta.title;
  document.getElementById("role-desc").textContent = meta.desc;

  const partnerEl = document.getElementById("role-partner");
  if (human.role === ROLES.MAFIA) {
    const partner = getMafiaPartner(human);
    partnerEl.textContent = partner
      ? `Your mafia partner: ${partner.name}. A private mafia chat opens at night — only you two can see it. Coordinate kills and alibis there.`
      : "Your partner is already gone. You're the last mafia standing.";
    partnerEl.classList.remove("hidden");
  } else {
    partnerEl.classList.add("hidden");
  }

  const bsEl = document.getElementById("role-backstory");
  if (human.backstory) {
    const b = human.backstory;
    bsEl.innerHTML = `<strong>Your public backstory</strong>${escapeHtml(b.bio)}<br><span class="muted">You tell the town: "${escapeHtml(b.alibi)}"</span>`;
    bsEl.classList.remove("hidden");
  } else {
    bsEl.classList.add("hidden");
  }

  state.phase = "role";
  showScreen("role");
}

function startNight() {
  stopBotChatter();
  document.getElementById("chat-feed").innerHTML = "";
  document.getElementById("round-hint")?.classList.add("hidden");
  state.phase = "night";
  updateSidePanels();
  openMafiaChatForPhase();
  nightPayload = {
    killTarget: null,
    saveTarget: null,
    investigateTarget: null,
    humanKill: null,
    humanSave: null,
    humanInvestigate: null,
  };
  selectedTarget = null;
  document.getElementById("night-num").textContent = state.day;
  showScreen("night");
  renderPlayerChips("night-players");
  runNightPhase();
}

function runNightPhase() {
  const human = humanPlayer();
  if (!human.alive) {
    resolveNight();
    return;
  }

  const actions = document.getElementById("night-actions");
  const confirm = document.getElementById("btn-night-confirm");
  const skip = document.getElementById("btn-night-skip");
  const wait = document.getElementById("night-wait");
  const heading = document.getElementById("night-heading");
  const instruction = document.getElementById("night-instruction");

  actions.classList.add("hidden");
  confirm.classList.add("hidden");
  skip.classList.add("hidden");
  wait.classList.add("hidden");
  selectedTarget = null;

  if (human.role === ROLES.MAFIA) {
    const partner = getMafiaPartner(human);
    heading.textContent = "Mafia meeting";
    instruction.textContent = partner
      ? `Your partner is ${partner.name}. Agree on a target — choose someone to eliminate tonight.`
      : "Choose someone to eliminate tonight.";
    actions.classList.remove("hidden");
    confirm.classList.remove("hidden");
    confirm.disabled = true;
    const mafiaIds = mafiaPlayers().map((m) => m.id);
    buildPlayerButtons(actions, {
      excludeIds: mafiaIds,
      onSelect: () => {
        confirm.disabled = false;
      },
    });
    confirm.onclick = () => {
      nightPayload.humanKill = selectedTarget;
      const target = playerById(selectedTarget);
      const partner = getMafiaPartner(human);
      if (partner?.alive && target) {
        postMafiaChat({
          speaker: partner.name,
          text: `${target.name} it is. I'll play horrified at breakfast — go confirm below.`,
          isPartner: true,
        });
      }
      afterHumanNightAction();
    };
    return;
  }

  if (human.role === ROLES.ANGEL) {
    heading.textContent = "Angel's vigil";
    instruction.textContent = "Optionally save one player from the mafia's strike tonight.";
    actions.classList.remove("hidden");
    confirm.classList.remove("hidden");
    skip.classList.remove("hidden");
    confirm.disabled = true;
    buildPlayerButtons(actions, {
      onSelect: () => {
        confirm.disabled = false;
      },
    });
    confirm.onclick = () => {
      nightPayload.humanSave = selectedTarget;
      afterHumanNightAction();
    };
    skip.onclick = () => {
      nightPayload.humanSave = null;
      afterHumanNightAction();
    };
    return;
  }

  if (human.role === ROLES.DETECTIVE) {
    heading.textContent = "Detective's investigation";
    instruction.textContent = "Inspect one living player. You will learn if they are mafia.";
    actions.classList.remove("hidden");
    confirm.classList.remove("hidden");
    confirm.disabled = true;
    buildPlayerButtons(actions, {
      excludeIds: [human.id],
      onSelect: () => {
        confirm.disabled = false;
      },
    });
    confirm.onclick = () => {
      nightPayload.humanInvestigate = selectedTarget;
      afterHumanNightAction();
    };
    return;
  }

  heading.textContent = "You sleep";
  instruction.textContent = "As a villager, you rest while others act in the dark…";
  wait.classList.remove("hidden");
  setTimeout(afterHumanNightAction, 1200);
}

function afterHumanNightAction() {
  document.getElementById("night-wait").classList.remove("hidden");
  document.getElementById("night-actions").classList.add("hidden");
  document.getElementById("btn-night-confirm").classList.add("hidden");
  document.getElementById("btn-night-skip").classList.add("hidden");
  setTimeout(resolveNight, 600);
}

function resolveNight() {
  const human = humanPlayer();
  let killTarget = null;

  if (human.alive && human.role === ROLES.MAFIA && nightPayload.humanKill != null) {
    killTarget = nightPayload.humanKill;
  } else {
    const victim = aiMafiaKill();
    killTarget = victim ? victim.id : null;
  }

  let saveTarget = null;
  const angelAlive = state.players.some((p) => p.alive && p.role === ROLES.ANGEL);
  if (angelAlive) {
    if (human.alive && human.role === ROLES.ANGEL) {
      saveTarget = nightPayload.humanSave;
    } else {
      const aiSave = aiAngelSave(killTarget);
      saveTarget = aiSave ? aiSave.id : null;
    }
  }

  let investigateTarget = null;
  let investigateResult = null;
  const det = state.players.find((p) => p.alive && p.role === ROLES.DETECTIVE);
  if (det) {
    if (det.isHuman && nightPayload.humanInvestigate != null) {
      investigateTarget = nightPayload.humanInvestigate;
    } else if (!det.isHuman) {
      const inv = aiDetectiveInvestigate();
      investigateTarget = inv ? inv.id : null;
    }
    if (investigateTarget != null) {
      const target = playerById(investigateTarget);
      investigateResult = target.role === ROLES.MAFIA ? "mafia" : "not mafia";
      if (det.isHuman) state.detectiveLast = { name: target.name, result: investigateResult };
    }
  }

  let died = null;
  if (killTarget != null && saveTarget !== killTarget) {
    const p = playerById(killTarget);
    if (p && p.alive) {
      p.alive = false;
      died = killTarget;
    }
  }

  state.lastNight = { killTarget, saveTarget, died, investigateTarget, investigateResult };
  showDayScreen();
}

function showDayScreen() {
  state.phase = "day";
  document.getElementById("day-num").textContent = state.day;
  const storyEl = document.getElementById("story-text");
  storyEl.className = "story wild";
  storyEl.innerHTML = generateMorningStory(state.lastNight);

  const hint = document.getElementById("detective-hint");
  if (state.detectiveLast && humanPlayer().role === ROLES.DETECTIVE) {
    const { name, result } = state.detectiveLast;
    hint.textContent = `Last night's investigation: ${name} is ${result === "mafia" ? "MAFIA" : "not mafia"}.`;
    hint.classList.remove("hidden");
  } else {
    hint.classList.add("hidden");
  }

  const win = checkWin();
  if (win) {
    endGame(win);
    return;
  }

  renderTownRoster();
  openTownChatForDay();
  showScreen("day");
}

function startVote() {
  state.phase = "vote";
  updateChatVisibility();
  renderChatOnline();
  setChatInputEnabled();
  postTownChat({
    speaker: "Town crier",
    text: "Voting is open — keep talking in chat, then cast your ballot below.",
    system: true,
  });

  const human = humanPlayer();
  if (!human.alive) {
    selectedTarget = null;
    resolveVote();
    return;
  }
  selectedTarget = null;
  const grid = document.getElementById("vote-actions");
  const confirm = document.getElementById("btn-vote-confirm");
  confirm.disabled = true;
  buildPlayerButtons(grid, {
    onSelect: () => {
      confirm.disabled = false;
    },
  });
  renderPlayerChips("vote-players");
  showScreen("vote");
}

function resolveVote() {
  const human = humanPlayer();
  const votes = aiVotes();
  if (human.alive) votes[human.id] = selectedTarget;

  const tally = {};
  Object.values(votes).forEach((id) => {
    tally[id] = (tally[id] || 0) + 1;
  });

  let max = 0;
  let leaders = [];
  Object.entries(tally).forEach(([id, count]) => {
    const n = Number(id);
    if (count > max) {
      max = count;
      leaders = [n];
    } else if (count === max) leaders.push(n);
  });

  let eliminated = null;
  if (leaders.length === 1 && max > 0) {
    eliminated = leaders[0];
    const p = playerById(eliminated);
    if (p) p.alive = false;
  }

  stopBotChatter();
  state.phase = "result";
  document.getElementById("round-hint")?.classList.add("hidden");
  document.getElementById("result-title").textContent = eliminated
    ? `${playerById(eliminated).name} is banished`
    : "No banishment";

  document.getElementById("result-text").innerHTML = generateVoteStory(eliminated, votes);

  const breakdown = document.getElementById("vote-breakdown");
  breakdown.innerHTML = "<strong>Votes</strong>";
  Object.entries(tally)
    .sort((a, b) => b[1] - a[1])
    .forEach(([id, count]) => {
      const row = document.createElement("div");
      row.className = "vote-row";
      row.innerHTML = `<span>${playerById(Number(id)).name}</span><span>${count}</span>`;
      breakdown.appendChild(row);
    });

  const win = checkWin();
  if (win) {
    document.getElementById("btn-next-night").textContent = "See final results";
    document.getElementById("btn-next-night").onclick = () => endGame(win);
  } else {
    document.getElementById("btn-next-night").textContent = "Next night";
    document.getElementById("btn-next-night").onclick = () => {
      state.day += 1;
      startNight();
    };
  }

  showRoundEndHint();
  showScreen("result");
}

function endGame(winner) {
  stopBotChatter();
  state.gameOver = true;
  state.winner = winner;
  state.phase = "over";
  const human = humanPlayer();
  const humanWon =
    (winner === "town" && human.role !== ROLES.MAFIA) ||
    (winner === "mafia" && human.role === ROLES.MAFIA);

  const card = document.querySelector(".gameover-card");
  card.classList.toggle("win", humanWon);
  card.classList.toggle("lose", !humanWon);

  document.getElementById("over-title").textContent = humanWon ? "Victory" : "Defeat";
  document.getElementById("over-text").innerHTML =
    winner === "town"
      ? "<p>The mafia are gone. The town survives — for now.</p>"
      : "<p>The mafia rule the night. The town falls silent.</p>";

  const list = document.getElementById("final-roles");
  list.innerHTML = "";
  state.players.forEach((p) => {
    const item = document.createElement("div");
    item.className = "final-role-item";
    item.innerHTML = `<div>${p.name}${p.isHuman ? " (you)" : ""}</div><div class="role">${p.role}</div><div class="muted" style="font-size:0.75rem;margin-top:0.25rem;">${escapeHtml(p.backstory?.bio || "")}</div>`;
    list.appendChild(item);
  });

  showScreen("over");
}

/* ——— Audio UI ——— */

function setupAudio() {
  music = new AmongUsMusic();
  const btnMusic = document.getElementById("btn-music");
  const btnSilence = document.getElementById("btn-silence");
  const volume = document.getElementById("volume");

  btnSilence.classList.add("active");
  btnMusic.classList.remove("active");

  btnMusic.addEventListener("click", () => {
    music.resume();
    music.toggle(true);
    btnMusic.classList.add("active");
    btnSilence.classList.remove("active");
    btnMusic.setAttribute("aria-pressed", "true");
    btnSilence.setAttribute("aria-pressed", "false");
  });

  btnSilence.addEventListener("click", () => {
    music.toggle(false);
    btnSilence.classList.add("active");
    btnMusic.classList.remove("active");
    btnSilence.setAttribute("aria-pressed", "true");
    btnMusic.setAttribute("aria-pressed", "false");
  });

  volume.addEventListener("input", (e) => {
    music.setVolume(Number(e.target.value) / 100);
  });
}

/* ——— Init ——— */

document.getElementById("form-start").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = document.getElementById("player-name").value;
  state = createGame(name);
  showRoleScreen();
});

document.getElementById("btn-continue-night").addEventListener("click", startNight);
document.getElementById("btn-to-discuss").addEventListener("click", startDiscussion);
document.getElementById("btn-more-chatter").addEventListener("click", stirConversation);
document.getElementById("form-chat").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = document.getElementById("chat-input");
  if (!state || !CHAT_PHASES.includes(state.phase)) return;
  const human = humanPlayer();
  if (!human?.alive) return;
  onPlayerSpeak(input.value);
  input.value = "";
});

document.getElementById("form-mafia-chat").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = document.getElementById("mafia-chat-input");
  if (!isMafiaChatActive()) return;
  onMafiaSpeak(input.value);
  input.value = "";
});
document.getElementById("btn-to-vote").addEventListener("click", startVote);
document.getElementById("btn-vote-confirm").addEventListener("click", resolveVote);
document.getElementById("btn-play-again").addEventListener("click", () => {
  stopBotChatter();
  state = null;
  document.getElementById("player-name").value = "";
  document.getElementById("chat-feed").innerHTML = "";
  document.getElementById("form-chat").classList.remove("hidden");
  document.getElementById("chat-input").disabled = false;
  clearMafiaChat();
  document.getElementById("chat-column")?.classList.add("hidden");
  document.getElementById("town-chat-panel")?.classList.add("hidden");
  document.getElementById("mafia-chat-panel")?.classList.add("hidden");
  document.getElementById("game-layout")?.classList.remove("with-chat", "with-mafia-chat");
  document.getElementById("round-hint")?.classList.add("hidden");
  document.getElementById("btn-next-night").textContent = "Next night";
  document.getElementById("btn-next-night").onclick = () => {
    state.day += 1;
    startNight();
  };
  showScreen("welcome");
});

setupAudio();
showScreen("welcome");
