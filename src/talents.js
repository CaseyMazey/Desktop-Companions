// Talente: jedes Tier hat einen eigenen Charakter und ein hilfreiches Talent (Plan vom 2026-11-19, siehe MIND).
// Reine Logik ohne Electron (getestet): Wann meldet sich welches Talent, was sagt es, wie oft am Tag.
// Leitlinie: hilfreich und niedlich, nichts zum Kuemmern, pro Pet abschaltbar, hoechstens ein paar Mal am Tag.
//
// ctx (vom Hauptprozess): { now: Date, activeMin, away, backFromBreak (Minuten, nur im Takt direkt danach),
//   missed: [Meldungen waehrend du weg warst], done: Anzahl neu erledigter Auftraege, battery: { level, charging },
//   weather: { [ort]: { temp, max, min, rain, code } } }
// Rueckgabe: null oder { text, mood, ms, action } – action z. B. 'sleep', 'cover', 'stretch', { garden: n }

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const { COMPANION, PROFILE, TALENT_HELP } = require('./characters');
const pick = (list, rnd = Math.random) => list[Math.floor(rnd() * list.length)];
const dayOf = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const minOfDay = (d) => d.getHours() * 60 + d.getMinutes();
const minutesOf = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const workday = (d) => d.getDay() !== 0 && d.getDay() !== 6;
const hhmm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
// ISO-Woche (fuer "einmal pro Woche")
const weekOf = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return `${t.getUTCFullYear()}-${Math.ceil(((t - y) / 86400000 + 1) / 7)}`; };

// ---------- Beschreibung fuer die Einstellungen (Titel, Text, Optionen) ----------
const TALENTS = {
  ghost: {
    title: 'Diskret', character: 'schüchtern, sanft, entschuldigt sich ständig',
    desc: 'Wird durchsichtig, wenn die Maus kommt. Im Meeting (Mikrofon oder Kamera an) oder bei Vollbild versteckt Buh alle Pets – und holt sie danach zurück.',
    options: [
      { key: 'hideMeeting', type: 'bool', label: 'Im Meeting alle Pets verstecken (Mikrofon oder Kamera an)', def: true },
      { key: 'hideFullscreen', type: 'bool', label: 'Bei Vollbild alle Pets verstecken (Präsentation, Video, Spiel)', def: true },
    ],
  },
  cat: { title: 'Streck-Pause', character: 'Diva, unbeeindruckt, heimlich fürsorglich', desc: 'Etwa alle 75 Minuten am Stück gibt Mauz dir eine konkrete Streckübung (Nacken, Schultern, Handgelenke, Rücken …), macht sie vor – und besteht darauf, dass du mitmachst.', options: [] },
  blob: { title: 'Trink-Erinnerung', character: 'überschwänglicher Optimist, alles ist toll', desc: 'Etwa alle 75 Minuten (8–21 Uhr) erinnert Blubb dich ans Trinken – jedes Mal begeistert.', options: [] },
  bird: { title: 'Bote', character: 'neugierig, Plaudertasche, kleiner Reporter', desc: 'Sammelt alle Meldungen, während du weg bist, und erzählt dir, was passiert ist, sobald du zurück bist.', options: [] },
  beau: { title: 'Tageszauber', character: 'mystisch, würdevoll, etwas theatralisch, herzlich', desc: 'Einmal am Tag zieht Beau eine Karte aus dem Hut: ein kleiner Zauberspruch für deinen Tag.', options: [] },
  fox: {
    title: 'Feierabend-Fuchs', character: 'schlau, verschmitzt, Planer und Schlitzohr',
    desc: 'Sagt werktags 30 Minuten vor Feierabend, was sich noch lohnt, und wünscht dir dann einen schönen Abend – und rollt sich ein.',
    options: [{ key: 'endTime', type: 'time', label: 'Feierabend um', def: '17:00' }],
  },
  owl: { title: 'Lernbegleiterin', character: 'weise, ruhig, Professorin, etwas altmodisch', desc: 'Schlägt nach etwa 50 Minuten eine Lernpause vor, fragt abends, was du gelernt hast, und bekommt nachts große Augen.', options: [] },
  frog: {
    title: 'Witz des Tages', character: 'energiegeladen, gut gelaunt, laut, liebt Kalauer',
    desc: 'Erzählt dir einmal am Vormittag und einmal am Nachmittag einen Witz oder Kalauer – für gute Laune zwischendurch. Lacht am lautesten über seine eigenen Witze.',
    options: [],
  },
  penguin: { title: 'Atem-Pause', character: 'tiefenentspannt, cool, durch nichts aus der Ruhe zu bringen', desc: 'Rechtsklick → „Atem-Pause“: eine Minute zusammen atmen, Watschel atmet sichtbar mit. Schlägt das ab und zu auch selbst vor.', options: [] },
  bunny: {
    title: 'Zeitwächter', character: 'nervös, immer in Eile, besessen von Pünktlichkeit',
    desc: 'Zählt mit, wie lange der PC gesperrt war oder schlief (z. B. wenn du den Arbeitsplatz verlässt), und sagt es dir beim Entsperren. Rechtsklick → „Erinnere mich in …“: ein schneller Timer. Auf Wunsch sagt Hoppel zur vollen Stunde die Uhrzeit an.',
    options: [{ key: 'hourly', type: 'bool', label: 'Zur vollen Stunde die Uhrzeit ansagen (8–20 Uhr)', def: true }],
  },
  panda: { title: 'Augenpause (20-20-20)', character: 'faul, gemütlich, Genießer', desc: 'Alle 20 Minuten am Bildschirm: 20 Sekunden in die Ferne schauen. Bambus hält sich solange selbst die Augen zu.', options: [] },
  axolotl: {
    title: 'Aufgaben-Fan', character: 'dein größter Fan, unendlich positiv, Cheerleader',
    desc: 'Klick auf Lotti, wenn du eine Aufgabe erledigt hast: Sie zählt mit, sagt jedes Mal etwas Liebes und freut sich immer mehr, je mehr du schaffst. Freut sich auch über fertige Aufträge (3C, Claude) und zählt abends zusammen.',
    options: [{ key: 'summary', type: 'time', label: 'Tagesrückblick um', def: '17:30' }],
  },
  dragon: {
    title: 'Hüter', character: 'stolz, beschützend, dramatisch, innen ganz weich',
    desc: 'Warnt, wenn der Laptop-Akku schwach wird, und erinnert einmal pro Woche an die Datensicherung.',
    options: [
      { key: 'backupDay', type: 'day', label: 'Datensicherung am', def: 5 },
      { key: 'backupTime', type: 'time', label: 'um', def: '15:00' },
    ],
  },
  mushroom: {
    title: 'Wetter-Pilz', character: 'still, geduldig, naturverbunden, philosophisch',
    desc: 'Pilzi zeigt dir das Wetter, indem er sich anzieht: Sonne = Sonnenbrille, Regen = ein Pilzfreund kommt und es tropft, Wind = er macht sich klein, Schnee = weißer Hut, Kälte = Schal. Dafür einen Ort eintragen (geht an open-meteo.com). Nebenbei wächst mit jeder echten Pause etwas neben ihm.',
    options: [{ key: 'place', type: 'text', label: 'Ort fürs Wetter (z. B. Berlin) – leer lassen, wenn du das nicht willst', def: '' }],
  },
  robot: { title: 'Fokus-Timer', character: 'logisch, nimmt alles wörtlich, lernt Gefühle', desc: 'Rechtsklick → „Fokus starten“: 25 Minuten Arbeit, 5 Minuten Pause, der Countdown steht über Bip.', options: [] },
};

// Was das Tier im Begleiter-Modus (ohne App) zusaetzlich macht – steht in den Einstellungen beim Talent
const COMPANION_DESC = {
  ghost: 'Versucht ab und zu, die Pets neben sich zu erschrecken (und entschuldigt sich sofort). Info: wie mutig Buh heute ist – Streicheln macht mutig.',
  cat: 'Mehr Diva-Sprüche, schubst Dinge vom Desktop und hält ab und zu ein Nickerchen. Info: ihre Laune.',
  blob: 'Überschüttet dich mit guter Laune und hüpft vor Freude. Info: Stimmung SUPER.',
  bird: 'Bringt „Eilmeldungen“ über deinen Tag (wie lange du schon dran bist, wie viele Meldungen kamen). Info: Meldungen heute.',
  beau: 'Zaubert öfter, liest den Mond und sieht Pausen in deiner Zukunft. Info: die heutige Mondphase.',
  fox: 'Schmiedet Pläne und gibt schlaue Arbeitstipps. Info: wie lange noch bis Feierabend.',
  owl: 'Erzählt ab und zu interessante Fakten – auch mit anderen Apps, dann seltener. Mit Nook verbunden: fragt sie Karteikarten aus Nook ab und sagt 10 Sekunden später die Antwort. Info: Fakten heute bzw. Anzahl der Karten.',
  frog: 'Schnappt mit der Zunge nach deinem Mauszeiger (zählt die „Fliegen“), noch mehr Kalauer und Hüpfer. Info: Witze und Fliegen heute.',
  penguin: 'Gibt öfter ruhige Sätze zum Durchatmen. Info: Atem-Pausen heute.',
  bunny: 'Sagt nervös die Uhrzeit, sprintet herum und hat Panik vor der vollen Stunde. Info: Uhrzeit und wie lange der PC heute gesperrt war.',
  panda: 'Hält öfter ein Nickerchen und kaut Bambus. Info: Nickerchen heute.',
  axolotl: 'Lobt dich öfter, einfach so, und schwenkt Pompons. Ohne App ist ein Klick auf Lotti „Aufgabe erledigt“. Info: was du heute geschafft hast.',
  dragon: 'Gibt öfter Energie-Tipps (Schlaf, Wasser, Pausen, frische Luft). Info: dein Akkustand.',
  mushroom: 'Sagt öfter stille Naturweisheiten, erzählt morgens, wie er sich ans Wetter angepasst hat, und Pilzfreunde kommen nach langen Pausen. Info: Wetter und Garten.',
  robot: 'Erzählt Technik-Fakten und lernt Gefühle. Info: Fokus-Minuten heute.',
};
for (const [sp, d] of Object.entries(COMPANION_DESC)) if (TALENTS[sp]) TALENTS[sp].companion = d;
// verstaendliche Erklaerung (Was / Wann / Du kannst) und Steckbrief (Mag / Mag nicht) je Tier
for (const sp of Object.keys(TALENTS)) { TALENTS[sp].help = TALENT_HELP[sp]; TALENTS[sp].profile = PROFILE[sp]; }

// ---------- Faehigkeiten (2026-12-01): pro Pet frei kombinierbar ----------
// Jede Faehigkeit gehoert von Haus aus zu einem Tier (owner). Ein Pet startet mit den Faehigkeiten seines Tiers,
// man kann jede aus- und Faehigkeiten anderer Tiere dazuschalten (z. B. Beau mit Blubbs Trink-Erinnerung).
// Der Charakter (Sprueche, Eigenheiten, Info am Namensschild) ist ein eigener Schalter.
const ABILITIES = {
  discreet: { owner: 'ghost', title: 'Diskret', desc: 'Versteckt die Pets im Meeting (Mikrofon/Kamera an) und bei Vollbild – danach kommen sie zurück. Wird durchsichtig, wenn die Maus kommt.', options: TALENTS.ghost.options },
  stretch: { owner: 'cat', title: 'Streck-Pause', desc: 'Etwa alle 75 Minuten am Stück eine konkrete Streckübung (8–22 Uhr).' },
  water: { owner: 'blob', title: 'Trink-Erinnerung', desc: 'Etwa alle 75 Minuten (8–21 Uhr) eine Erinnerung ans Trinken.', click: 'ein getrunkenes Glas Wasser zählen' },
  messenger: { owner: 'bird', title: 'Bote', desc: 'Erzählt nach einer Pause, welche Meldungen in der Zwischenzeit kamen.' },
  card: { owner: 'beau', title: 'Tageskarte', desc: 'Einmal am Tag (ab 9 Uhr) eine Karte mit einem kleinen Spruch für deinen Tag.', click: 'die Tageskarte ziehen' },
  endofday: { owner: 'fox', title: 'Feierabend', desc: 'Werktags 30 Minuten vor Feierabend „Was willst du noch schaffen?“ und pünktlich „Schönen Feierabend!“.', options: TALENTS.fox.options },
  study: { owner: 'owl', title: 'Lernpausen', desc: 'Nach etwa 50 Minuten eine Lernpause, abends „Was hast du gelernt?“. Mit Nook verbunden: Karteikarten-Fragen.' },
  jokes: { owner: 'frog', title: 'Witz des Tages', desc: 'Einmal am Vormittag und einmal am Nachmittag ein Witz.' },
  breath: { owner: 'penguin', title: 'Atem-Pause', desc: 'Rechtsklick → „Atem-Pause“: eine Minute zusammen atmen. Schlägt es höchstens zweimal am Tag selbst vor.' },
  clock: { owner: 'bunny', title: 'Zeitwächter', desc: 'Sagt nach dem Entsperren, wie lange der PC gesperrt war. Rechtsklick → „Erinnere mich in …“ für einen Timer.', options: TALENTS.bunny.options },
  eyes: { owner: 'panda', title: 'Augenpause (20-20-20)', desc: 'Alle 20 Minuten am Bildschirm: 20 Sekunden in die Ferne schauen.' },
  tasks: { owner: 'axolotl', title: 'Aufgaben-Fan', desc: 'Zählt erledigte Aufgaben (Klick oder fertige Aufträge aus 3C/Claude) und gibt abends einen Rückblick.', options: TALENTS.axolotl.options, click: 'eine erledigte Aufgabe zählen' },
  battery: { owner: 'dragon', title: 'Akku-Warnung', desc: 'Meldet sich, wenn der Laptop-Akku bei 20 % und bei 10 % ist.' },
  backup: { owner: 'dragon', title: 'Datensicherung', desc: 'Erinnert einmal pro Woche an die Datensicherung.', options: TALENTS.dragon.options },
  weather: { owner: 'mushroom', title: 'Wetter', desc: 'Sagt morgens, wie das Wetter an deinem Ort wird (Pilzi zieht sich passend an). Geht an open-meteo.com.', options: TALENTS.mushroom.options },
  focus: { owner: 'robot', title: 'Fokus-Timer', desc: 'Rechtsklick → „Fokus starten“: 25 Minuten Arbeit, 5 Minuten Pause.' },
  sysreport: { owner: 'robot', title: 'Systembericht (RAM)', desc: 'Sagt ab und zu an, wie voll Arbeitsspeicher und CPU sind, und warnt, wenn der RAM fast voll ist.', click: 'den Systembericht zeigen' },
};
for (const a of Object.values(ABILITIES)) a.options = a.options || [];
const defaultAbilities = (species) => Object.keys(ABILITIES).filter((id) => ABILITIES[id].owner === species);
const abilitiesOf = (pet) => {
  const t = pet && pet.talent;
  if (t && Array.isArray(t.abilities)) return t.abilities;
  return t && t.enabled === false ? [] : defaultAbilities(pet && pet.species);
};
const hasAbility = (pet, id) => abilitiesOf(pet).includes(id);
const characterOn = (pet) => !!(pet && pet.talent && (typeof pet.talent.character === 'boolean' ? pet.talent.character : pet.talent.enabled !== false));
// Spricht das Pet mit der Stimme des Tiers, dem die Faehigkeit gehoert? (Sonst neutrale Saetze)
const ownVoice = (pet, id) => !!pet && ABILITIES[id] && pet.species === ABILITIES[id].owner;

// Talent-Einstellungen eines Pets pruefen: Charakter an/aus, Faehigkeiten, deren Optionen (unbekannte weg, fehlende mit Standard)
// Alte Daten ohne Faehigkeiten: Talent an = Faehigkeiten des Tiers + Charakter, Talent aus = beides aus
function normalizeTalent(species, t) {
  t = t && typeof t === 'object' ? t : {};
  const old = typeof t.enabled === 'boolean' ? t.enabled : true;
  const character = typeof t.character === 'boolean' ? t.character : old;
  const abilities = Array.isArray(t.abilities)
    ? [...new Set(t.abilities.filter((id) => typeof id === 'string' && ABILITIES[id]))]
    : old ? defaultAbilities(species) : [];
  const out = { enabled: character || abilities.length > 0, character, abilities };
  for (const o of abilities.flatMap((id) => ABILITIES[id].options)) {
    const v = t[o.key];
    if (o.type === 'bool') out[o.key] = typeof v === 'boolean' ? v : o.def;
    else if (o.type === 'time') out[o.key] = TIME.test(v) ? v : o.def;
    else if (o.type === 'day') out[o.key] = Number.isInteger(v) && v >= 0 && v <= 6 ? v : o.def;
    else out[o.key] = typeof v === 'string' ? v.trim().slice(0, 60) : o.def;
  }
  return out;
}

// ---------- Was die Tiere sagen (jedes mit eigener Stimme) ----------
const LINES = {
  // Mauz: regelmaessig eine konkrete Streckuebung – vorgemacht, im Diva-Ton
  cat: [
    'Pff. Streckübung: Arme über den Kopf, Hände verschränken, 10 Sekunden ganz lang machen. Wie ich. 🐱',
    'Nacken: Kopf langsam nach rechts zur Schulter, 10 Sekunden. Dann links. Ich warte. *gähnt*',
    'Schultern bis zu den Ohren hochziehen … halten … fallen lassen. Dreimal. Ich schau zu. 😼',
    'Schultern kreisen: fünfmal nach hinten, fünfmal nach vorn. Elegant, bitte.',
    'Handgelenke! Arm nach vorn, Finger mit der anderen Hand sanft zurückziehen. 10 Sekunden je Seite. Deine Pfoten danken es dir.',
    'Katzenbuckel im Sitzen: Rücken rund machen, Kinn zur Brust … dann aufrichten und Brust raus. Dreimal. Das ist MEINE Übung. 🐱',
    'Aufstehen, auf die Zehenspitzen, ganz lang machen … und runter. Fünfmal. *streckt sich mit*',
    'Oberkörper im Sitzen nach rechts drehen, an der Lehne festhalten, 10 Sekunden. Dann links. Ich hab Zeit. Viel Zeit.',
  ],
  blob: ['JUHU! Wasser! Wasser ist so toll! Trink einen Schluck! 💧', 'Blubb blubb! Zeit für ein Glas Wasser! 🥤', 'Weißt du, was super ist? Wasser! Und du! Trink was! 💚', 'Schluck Wasser = glücklicher Blubb! 💧✨'],
  beau: [
    'Ich ziehe eine Karte aus dem Hut … ✨ „Heute gelingt dir etwas, das du gestern noch schwer fandest.“',
    'Die Sterne haben gesprochen … 🌙 „Eine kleine Pause bringt dir heute eine große Idee.“',
    '✨ Die Karte des Tages: „Du musst nicht alles schaffen. Das Wichtige reicht.“',
    'Mrrp. Mein Hut flüstert … 🎩 „Jemand freut sich heute über dich.“',
    '🔮 „Wer kleine Schritte geht, kommt auch an.“ – so steht es auf der Karte.',
    '✨ Heute im Zauberhut: „Mut. Nicht viel. Gerade genug.“',
    '🌟 „Was du heute anfängst, wird morgen leichter.“ Die Karte lügt nie.',
    'Ich habe in die Kristallkugel geschaut … 🔮 Da war ein Tee. Trink einen.',
  ],
  owlBreak: ['Interessant … du lernst seit fast einer Stunde. Zeit für eine kleine Pause. 🦉', 'Fürwahr, ein fleißiger Kopf! Fünf Minuten Pause – das Gehirn sortiert dann von selbst.', 'Huhu! Kurz aufstehen, kurz durchatmen. Wissen braucht Luft.'],
  owlEvening: ['Huhu … Was hast du heute gelernt? Schreib es auf, dann bleibt es. 📖', 'Ein Tag voller Wissen! Was war heute das Interessanteste?'],
  owlNight: ['Es ist spät … Schlaf ist auch Lernen. 🌙', 'Huhu … Eulen sind nachts wach. Du musst das nicht. 🌙'],
  penguin: ['Ganz ruhig. Lust auf eine Atem-Pause? Rechtsklick auf mich → Atem-Pause. 🐧', 'Chill. Eine Minute atmen wirkt Wunder. Rechtsklick → Atem-Pause.'],
  bunnyHour: ['Schon {t} Uhr?! Wo ist die Zeit hin?! 🐰', '{t} Uhr! {t} Uhr! Nur damit du’s weißt! ⏰', 'Oh nein, schon {t} Uhr! … Alles gut, ich wollte es nur sagen. 🐰'],
  panda: ['Mmmh … 20 Sekunden in die Ferne gucken. Ich halt mir solang die Augen zu. 🐼', 'Augenpause! Schau mal aus dem Fenster. Kein Stress. 🎋', '*hält sich die Augen zu* … Du guckst jetzt weit weg, ja? 20 Sekunden.'],
  axolotlWin: ['Fertig!! Du bist so toll! 🎉', 'Wieder was geschafft! Ich bin so stolz auf dich! 💗', 'YAY! Noch ein Auftrag erledigt! 🩷✨', 'Du rockst das heute! 🎉'],
  dragonLow: ['Mein Feuer wird schwach … und deins auch! Ladekabel! 🔋', 'Fürchtet euch … der Akku ist bei {p} %! Ladekabel, schnell! 🐉'],
  dragonEmpty: ['ALARM! Nur noch {p} % Akku! Ich beschütze dich – aber das Kabel musst du holen! 🔥'],
  dragonBackup: ['Ich bin der Hüter deines Schatzes! Zeit für die wöchentliche Datensicherung. 🐉💾', 'Ein Drache sichert seinen Schatz. Du deine Daten? Heute ist Sicherungstag! 💾'],
  mushroom: ['… Pausen lassen Dinge wachsen. 🌱', 'Schön, dass du weg warst. Sieh mal, was gewachsen ist. 🍄', '… Ein neues Pflänzchen. Danke für die Pause. 🌿'],
  robotHello: ['BIP. GUTEN MORGEN, MENSCH. BEREIT FÜR FOKUS? RECHTSKLICK → FOKUS STARTEN. 🤖'],
};

// Quaks Witz des Tages: Kalauer, Frage und Pointe in einer Blase – er lacht selbst am lautesten
const JOKES = [
  'Was ist das Gegenteil von Reformhaus? … Reh hinterm Haus! QUAK! 😂',
  'Was macht ein Clown im Büro? … Faxen! *quakt vor Lachen* 🐸',
  'Warum können Seeräuber keinen Kreis berechnen? … Weil sie Pi raten! 🏴‍☠️😂',
  'Treffen sich zwei Magnete. Sagt der eine: „Was soll ich heute bloß anziehen?“ QUAK! 🧲',
  'Geht ein Cowboy zum Friseur. Kommt raus: Pony weg! 🤠😂',
  'Was sagt der große Stift zum kleinen Stift? … „Wachs mal, Stift!“ 🖍️🐸',
  'Was ist weiß und guckt durchs Schlüsselloch? … Ein Spannbettlaken! QUAK!',
  'Wie nennt man einen Schneemann im Sommer? … Pfütze. ☀️😂',
  'Was ist gelb und kann nicht schwimmen? … Ein Bagger. Warum? Er hat nur einen Arm! 🚜🐸',
  'Was macht ein Mathematiker im Garten? … Wurzeln ziehen! 🌱😂',
  'Warum summen Bienen? … Weil sie den Text vergessen haben! 🐝 QUAK!',
  'Was hat vier Beine und kann fliegen? … Zwei Vögel! 🐦🐦😂',
  'Was ist rot und sitzt auf dem Klo? … Eine Klomate! 🍅🐸',
  'Was ist ein Cowboy ohne Pferd? … Ein Sattelschlepper! 🤠😂',
  'Was ist grün und steht vor der Tür? … Ein Klopfsalat! 🥬 QUAK!',
  'Was ist braun, klebrig und läuft durch die Wüste? … Ein Karamel! 🐪😂',
  'Was ist ein Keks unter einem Baum? … Ein schattiges Plätzchen! 🍪🐸',
  'Wie heißt ein Spanier ohne Auto? … Carlos! 🚗😂',
  'Wie nennt man einen Bumerang, der nicht zurückkommt? … Stock. QUAK! 🪃',
  'Was ist orange und wandert durch die Berge? … Eine Wanderine! 🍊😂',
  'Es gibt 10 Arten von Menschen: die, die Binär verstehen, und die, die es nicht tun. QUAK! 💻',
  'Warum verwechseln Programmierer Halloween und Weihnachten? … Weil Oct 31 = Dec 25! 🎃🎄😂',
  'Wie viele Programmierer braucht man, um eine Glühbirne zu wechseln? … Keinen. Das ist ein Hardware-Problem! 💡🐸',
  'Was sitzt auf dem Baum und schreit „Aha“? … Ein Uhu mit Sprachfehler! (Huhu findet den nicht lustig.) 🦉😂',
  'Was liegt am Strand und spricht undeutlich? … Eine Nuschel! 🐚 QUAK!',
];

// ---------- Neutrale Saetze: wenn ein Pet die Faehigkeit eines anderen Tiers hat ----------
const NEUTRAL = {
  stretch: [
    'Streck-Pause! Arme über den Kopf, Hände verschränken, 10 Sekunden ganz lang machen. 🙆',
    'Nacken: Kopf langsam zur rechten Schulter, 10 Sekunden. Dann links.',
    'Schultern bis zu den Ohren hochziehen … halten … fallen lassen. Dreimal.',
    'Handgelenke: Arm nach vorn, Finger sanft zurückziehen. 10 Sekunden je Seite.',
    'Kurz aufstehen, auf die Zehenspitzen, ganz lang machen … und runter. Fünfmal.',
  ],
  water: ['Zeit für einen Schluck Wasser! 💧', 'Kleine Trinkpause? Ein Glas Wasser tut gut. 🥤', 'Hast du heute schon genug getrunken? Ein Schluck! 💧'],
  cards: ['Heute gelingt dir etwas, das du gestern noch schwer fandest.', 'Eine kleine Pause bringt dir heute eine große Idee.', 'Du musst nicht alles schaffen. Das Wichtige reicht.', 'Jemand freut sich heute über dich.', 'Wer kleine Schritte geht, kommt auch an.', 'Mut. Nicht viel. Gerade genug.', 'Was du heute anfängst, wird morgen leichter.'],
  studyBreak: ['Du lernst seit fast einer Stunde – Zeit für eine kleine Pause. 📖', 'Fünf Minuten Pause – das Gehirn sortiert dann von selbst.', 'Kurz aufstehen, kurz durchatmen. Wissen braucht Luft.'],
  studyEvening: ['Was hast du heute gelernt? Schreib es auf, dann bleibt es. 📖', 'Was war heute das Interessanteste, das du gelernt hast?'],
  studyNight: ['Es ist spät … Schlaf ist auch Lernen. 🌙'],
  breath: ['Lust auf eine Atem-Pause? Rechtsklick auf mich → Atem-Pause. 🫧'],
  eyes: ['Augenpause: 20 Sekunden in die Ferne schauen. 👀', 'Schau mal kurz aus dem Fenster – 20 Sekunden. 🌳', 'Deine Augen brauchen eine Pause: 20 Sekunden weit weg gucken. 👀'],
  batteryLow: ['Der Akku ist bei {p} % – Zeit fürs Ladekabel! 🔋'],
  batteryEmpty: ['Achtung: nur noch {p} % Akku! Schnell das Ladekabel holen! 🪫'],
  backup: ['Erinnerung: Heute ist Datensicherung! 💾', 'Wöchentliche Datensicherung fällig – deine Daten sagen danke. 💾'],
};
const SKY_TEXT = { sun: 'sonnig ☀️', rain: 'Regen 🌧️', snow: 'Schnee ❄️', fog: 'neblig 🌫️', cloud: 'bewölkt ⛅' };
const cardLine = (pet, rnd = Math.random) => (ownVoice(pet, 'card') ? pick(LINES.beau, rnd) : `🎴 Karte des Tages: „${pick(NEUTRAL.cards, rnd)}“`);
const neutralJoke = (j) => j.replace(/\s*(QUAK!|\*quakt vor Lachen\*)/g, '').replace(/🐸/g, '').trim();

// ---------- Wann meldet sich eine Faehigkeit? ----------
// x: { pet, t, mem, am (Gedaechtnis dieser Faehigkeit), ctx, rnd, now, day, min, since (Min. seit letzter Meldung), say, own, hours, onceToday }
const ABILITY_DUE = {
  stretch: (x) => (x.hours(8, 22) && x.am.count < 6 && x.ctx.activeMin >= 75 && x.since >= 75
    ? x.say(pick(x.own ? LINES.cat : NEUTRAL.stretch, x.rnd), 'stretch', { action: 'stretch', ms: 11000 }) : null),
  water: (x) => (x.hours(8, 21) && x.am.count < 8 && x.ctx.activeMin >= 10 && x.since >= 75
    ? x.say(pick(x.own ? LINES.blob : NEUTRAL.water, x.rnd), 'happy') : null),
  messenger: (x) => { // Bote: Zusammenfassung nach der Rueckkehr
    const missed = x.ctx.backFromBreak && x.ctx.missed && x.ctx.missed.length ? x.ctx.missed : null;
    if (!missed) return null;
    const items = missed.slice(0, 3).map((m) => m.short).join(' · ');
    const more = missed.length > 3 ? ` – und ${missed.length - 3} mehr!` : '';
    return x.say(x.own ? `Eilmeldung! Während du weg warst: ${items}${more} 🐦` : `Während du weg warst: ${items}${more} 📬`, 'alert', { ms: 15000, open: true });
  },
  card: (x) => (x.min >= 9 * 60 && x.ctx.activeMin >= 2 && x.onceToday('card') ? x.say(cardLine(x.pet, x.rnd), x.own ? 'greet' : 'happy', { ms: 9000 }) : null),
  endofday: (x) => { // Feierabend: 30 Minuten vorher und puenktlich
    if (!workday(x.now)) return null;
    const end = minutesOf(x.t.endTime || '17:00');
    if (x.min >= end - 30 && x.min < end - 20 && x.onceToday('plan')) {
      return x.say(x.own ? `Psst. Noch 30 Minuten bis Feierabend (${x.t.endTime}). Was ist das Eine, das du heute noch schaffen willst? 🦊` : `Noch 30 Minuten bis Feierabend (${x.t.endTime}). Was willst du heute noch schaffen? ⏳`, 'talk', { ms: 9000 });
    }
    if (x.min >= end && x.min < end + 15 && x.onceToday('end')) {
      return x.say(x.own ? 'Feierabend! 🦊 Klapp den Laptop zu, der Rest kann warten. Schönen Abend! *rollt sich ein*' : 'Feierabend! Klapp den Laptop zu, der Rest kann warten. Schönen Abend! 🌙', 'happy', { ms: 9000, action: 'sleep' });
    }
    return null;
  },
  study: (x) => { // Lernpause, Abendfrage, Nacht
    const { min, own } = x;
    if ((min >= 23 * 60 || min < 4 * 60) && x.onceToday('night')) return x.say(pick(own ? LINES.owlNight : NEUTRAL.studyNight, x.rnd), 'talk');
    if (min >= 20 * 60 && min < 22 * 60 && x.onceToday('evening')) return x.say(pick(own ? LINES.owlEvening : NEUTRAL.studyEvening, x.rnd), 'talk', { ms: 9000 });
    if (x.hours(8, 20) && x.am.count < 5 && x.ctx.activeMin >= 50 && x.since >= 50) return x.say(pick(own ? LINES.owlBreak : NEUTRAL.studyBreak, x.rnd), 'talk');
    return null;
  },
  jokes: (x) => { // einmal am Vormittag, einmal am Nachmittag (nicht zweimal derselbe)
    if (!(x.ctx.activeMin >= 5 && ((x.hours(9, 12) && x.onceToday('jokeAm')) || (x.hours(14, 17) && x.onceToday('jokePm'))))) return null;
    let j = pick(JOKES, x.rnd);
    if (j === x.mem.lastJoke) j = JOKES[(JOKES.indexOf(j) + 1) % JOKES.length];
    x.mem.lastJoke = j; x.mem.jokes = (x.mem.jokes || 0) + 1;
    return x.say(x.own ? j : neutralJoke(j), 'happy', { ms: 11000 });
  },
  breath: (x) => (x.hours(10, 18) && x.am.count < 2 && x.ctx.activeMin >= 120 && x.since >= 180
    ? x.say(pick(x.own ? LINES.penguin : NEUTRAL.breath, x.rnd), 'talk') : null),
  clock: (x) => { // volle Stunde (die Sperrzeit meldet der Hauptprozess beim Entsperren)
    if (!(x.t.hourly && x.hours(8, 21) && x.now.getMinutes() < 2 && x.mem.hour !== `${x.day}-${x.now.getHours()}`)) return null;
    x.mem.hour = `${x.day}-${x.now.getHours()}`;
    const h = String(x.now.getHours());
    return x.say(x.own ? pick(LINES.bunnyHour, x.rnd).replaceAll('{t}', h) : `Es ist ${h} Uhr. ⏰`, 'alert', { ms: 5000 });
  },
  eyes: (x) => (x.hours(8, 20) && x.am.count < 24 && x.ctx.activeMin >= 20 && x.since >= 20
    ? x.say(pick(x.own ? LINES.panda : NEUTRAL.eyes, x.rnd), 'cover', { ms: 20000, action: 'cover' }) : null),
  tasks: (x) => { // Lob fuer Erledigtes und Tagesrueckblick
    const { mem, day, min } = x;
    if (x.ctx.done > 0) {
      mem.wins = (mem.winsDay === day ? mem.wins || 0 : 0) + x.ctx.done;
      mem.winsDay = day;
      return x.since >= 2 ? x.say(pick(LINES.axolotlWin, x.rnd), 'happy') : null;
    }
    const s = minutesOf(x.t.summary || '17:30');
    if (min >= s && min < s + 60 && mem.winsDay === day && mem.wins > 0 && x.onceToday('summary')) {
      return x.say(`Heute geschafft: ${mem.wins} ${mem.wins === 1 ? 'Sache' : 'Sachen'}! ${x.own ? 'Ich bin sooo stolz auf dich! 🎉🩷' : 'Stark! 🎉'}`, 'happy', { ms: 10000 });
    }
    return null;
  },
  battery: (x) => { // warnt bei 20 % und 10 %, nach dem Laden wieder
    const b = x.ctx.battery;
    if (b && b.charging) { x.am.warned = 0; return null; }
    if (!b || typeof b.level !== 'number') return null;
    const p = Math.round(b.level * 100);
    if (p <= 10 && (x.am.warned || 100) > 10) { x.am.warned = 10; return x.say(pick(x.own ? LINES.dragonEmpty : NEUTRAL.batteryEmpty, x.rnd).replaceAll('{p}', p), 'alert', { ms: 15000 }); }
    if (p <= 20 && (x.am.warned || 100) > 20) { x.am.warned = 20; return x.say(pick(x.own ? LINES.dragonLow : NEUTRAL.batteryLow, x.rnd).replaceAll('{p}', p), 'alert', { ms: 12000 }); }
    return null;
  },
  backup: (x) => { // einmal pro Woche
    const week = weekOf(x.now);
    const bt = minutesOf(x.t.backupTime || '15:00');
    const bd = Number.isInteger(x.t.backupDay) ? x.t.backupDay : 5;
    if (x.now.getDay() === bd && x.min >= bt && x.min < bt + 120 && x.am.backupWeek !== week) { x.am.backupWeek = week; return x.say(pick(x.own ? LINES.dragonBackup : NEUTRAL.backup, x.rnd), 'talk', { ms: 10000 }); }
    return null;
  },
  weather: (x) => { // einmal am Tag ab 8 Uhr: wie wird das Wetter? (Pilzi: wie er sich angepasst hat)
    const place = x.t.place;
    const w = place && x.ctx.weather ? x.ctx.weather[place.toLowerCase()] : null;
    const look = weatherLook(w);
    if (!look || x.min < 8 * 60 || !x.onceToday('weather')) return null;
    if (x.own) return x.say(weatherSay(look), 'happy', { ms: 7000 });
    const temp = Number.isFinite(w.min) && Number.isFinite(w.max) ? `, ${Math.round(w.min)}–${Math.round(w.max)} °C` : '';
    const tip = look.sky === 'rain' ? ' Schirm nicht vergessen! ☂️' : look.cold ? ' Zieh dich warm an! 🧣' : look.hot ? ' Viel trinken! 💧' : '';
    return x.say(`Wetter heute in ${place}: ${SKY_TEXT[look.sky]}${look.windy ? ', windig' : ''}${temp}.${tip}`, 'talk', { ms: 9000 });
  },
  focus: (x) => (x.own && x.hours(8, 11) && x.ctx.activeMin >= 5 && x.onceToday('hello') ? x.say(pick(LINES.robotHello, x.rnd), 'talk') : null),
  sysreport: (x) => { // RAM fast voll: warnen (hoechstens alle 30 Min.); sonst ab und zu ein Bericht
    const s = x.ctx.sys;
    if (s && s.ram >= 90 && (!x.am.warnAt || x.now - x.am.warnAt >= 30 * 60000)) {
      x.am.warnAt = x.now.getTime();
      return x.say(x.own ? `BIP! WARNUNG: RAM ZU ${s.ram} % VOLL. EMPFEHLUNG: TABS SCHLIESSEN. 🤖` : `Achtung: Der Arbeitsspeicher ist zu ${s.ram} % voll – vielleicht ein paar Tabs oder Programme schließen? 🧠`, 'alert', { ms: 9000 });
    }
    // Bip mit Charakter macht das schon zwischendurch von selbst
    if (x.own && characterOn(x.pet)) return null;
    if (x.hours(9, 19) && x.am.count < 4 && x.ctx.activeMin >= 10 && x.since >= 90) { x.am.lastAt = x.now.getTime(); x.am.count++; return { text: '', mood: 'talk', action: 'sysreport' }; }
    return null;
  },
};

// mem: Gedaechtnis pro Pet (je Faehigkeit lastAt/count, Tageszaehler, ...), wird hier veraendert
function talentDue(pet, mem, ctx, rnd = Math.random) {
  const t = pet.talent;
  if (!t || pet.muted) return null;
  const now = ctx.now;
  const day = dayOf(now);
  const min = minOfDay(now);
  mem.ab = mem.ab || {};
  if (mem.day !== day) {
    mem.day = day; mem.once = {};
    for (const a of Object.values(mem.ab)) a.count = 0;
    if (pet.species === 'mushroom') mem.garden = 0;
    Object.assign(mem, { naps: 0, facts: 0, events: 0, focusMin: 0, breaths: 0, pets: 0, glasses: 0, flies: 0, scares: 0, panics: 0, tricks: 0, jokes: 0 }); // Tageszaehler
  }
  const onceToday = (k) => { if (mem.once[k]) return false; mem.once[k] = true; return true; };
  const hours = (a, b) => min >= a * 60 && min < b * 60;
  if (ctx.away) return null; // niemand da: nichts sagen (der Bote sammelt im Hauptprozess)

  for (const id of abilitiesOf(pet)) {
    if (!ABILITY_DUE[id]) continue;
    const am = mem.ab[id] = mem.ab[id] || { count: 0 };
    const since = am.lastAt ? (now - am.lastAt) / 60000 : Infinity;
    const say = (text, mood = 'talk', extra = {}) => { am.lastAt = now.getTime(); am.count++; return { text, mood, ...extra }; };
    const r = ABILITY_DUE[id]({ pet, t, mem, am, ctx, rnd, now, day, min, since, say, own: ownVoice(pet, id), hours, onceToday });
    if (r) return r;
  }
  // Pilzi (Charakter): mit jeder echten Pause waechst etwas neben ihm
  if (pet.species === 'mushroom' && characterOn(pet) && ctx.backFromBreak >= 5 && (mem.garden || 0) < 8) {
    mem.garden = (mem.garden || 0) + 1;
    const r = { action: { garden: mem.garden } };
    return mem.garden % 2 === 1 ? { ...r, text: pick(LINES.mushroom, rnd), mood: 'happy' } : { ...r, text: '', mood: 'happy' };
  }
  return null;
}

// ---------- Begleiter-Modus (2026-11-19): ohne App zeigt jedes Tier seinen Charakter staerker ----------
// Oefter Sprueche zu seinem Thema, eigene Aktionen und beim Drueberfahren eine Info am Namensschild.
// Huhu ist die Ausnahme: mit Nook fragt sie Karteikarten ab, sonst (auch mit anderen Apps) erzaehlt sie Fakten.

const FACTS = [
  'Wusstest du? Ein Tag auf der Venus dauert länger als ein Jahr auf der Venus. 🦉',
  'Fürwahr: Honig verdirbt nicht. In ägyptischen Gräbern fand man 3000 Jahre alten, noch essbaren Honig.',
  'Interessant: Kraken haben drei Herzen und blaues Blut.',
  'Wusstest du? Das Wort „Computer“ bezeichnete früher Menschen, die beruflich rechneten.',
  'Ein Blitz ist etwa fünfmal heißer als die Oberfläche der Sonne. ⚡',
  'Bananen sind botanisch Beeren – Erdbeeren dagegen nicht. 🍌',
  'Eulen können ihren Kopf um etwa 270 Grad drehen. Ich übe noch. 🦉',
  'Die erste E-Mail wurde 1971 verschickt. Ihr Inhalt war vermutlich „QWERTYUIOP“.',
  'Wusstest du? Faultiere können die Luft länger anhalten als Delfine – bis zu 40 Minuten.',
  'Es gibt mehr mögliche Schachpartien als Atome im beobachtbaren Universum. ♟️',
  'Schnecken können bis zu drei Jahre schlafen. Beneidenswert.',
  'Die Eiffelturm-Spitze ist im Sommer bis zu 15 cm höher – Metall dehnt sich bei Wärme aus.',
  'Wusstest du? Das Gehirn verbraucht etwa 20 % deiner Energie – Pausen sind also Wartung! 🧠',
  'Wombats machen würfelförmige Häufchen. Die Natur ist erstaunlich. Und seltsam.',
  'Licht von der Sonne braucht etwa 8 Minuten bis zur Erde. Du siehst die Sonne also immer in der Vergangenheit.',
  'Wer etwas laut erklärt, behält es besser. Das nennt man den Protégé-Effekt. 📖',
  'Das Passwort „123456“ ist seit Jahren eines der häufigsten der Welt. Bitte nicht verwenden. 🔐',
  'Wusstest du? Tintenfische können ihre Farbe ändern, obwohl sie selbst farbenblind sind.',
  'Der kürzeste Krieg der Geschichte dauerte etwa 38 Minuten (England gegen Sansibar, 1896).',
  'Wenn man lernt und danach schläft, sortiert das Gehirn das Gelernte im Schlaf neu. Fürwahr praktisch. 🌙',
];
// Reaktionen der anderen, wenn Buh sie erschrecken will (je Tierart)
const SCARED = {
  cat: 'Pff. Netter Versuch. 😼', blob: 'AAAH! … Hihi, nochmal! 💚', bird: 'EILMELDUNG! GEIST GESICHTET! 😱', beau: 'Mrrp. Ich bin ein Zauberer. Mich erschreckt nichts. … Fast nichts.',
  fox: 'Haha, den Trick kenn ich! 🦊', owl: 'Huhu! … Interessant. Mein Puls ist gestiegen.', frog: 'QUAAAK! *springt meterhoch* 🐸', penguin: '… Nein. 🐧',
  bunny: 'AAAAAH! 🐰💨', panda: '… *schläft weiter* 💤', axolotl: 'Oh! Du bist so süß, wenn du gruselig sein willst! 🩷', dragon: 'ICH FÜRCHTE MICH NICHT! … *versteckt sich hinter dem Schwanz*',
  mushroom: '… Oh. Ein Gespenst. … Hallo.', robot: 'BIP?! SCHRECK.EXE WIRD AUSGEFÜHRT. 🤖', ghost: 'AAAH! … Ach, du bist’s. Entschuldigung! 👻',
};
const MOONS = ['Neumond 🌑', 'zunehmende Sichel 🌒', 'Halbmond 🌓', 'zunehmender Mond 🌔', 'Vollmond 🌕', 'abnehmender Mond 🌖', 'Halbmond 🌗', 'abnehmende Sichel 🌘'];
const moonOf = (d) => { const days = (d - Date.UTC(2000, 0, 6, 18, 14)) / 86400000; return MOONS[Math.floor((((days % 29.53) + 29.53) % 29.53) / 29.53 * 8 + 0.5) % 8]; };
// Charakter immer aktiv – eine verbundene App bringt nur Bonusfunktionen dazu (Casey, 2026-11-19)
const companionMode = () => true;

// Platzhalter in Begleiter-Spruechen fuellen
function fillCompanion(text, pet, mem, ctx) {
  const end = pet.talent && pet.talent.endTime ? minutesOf(pet.talent.endTime) : 17 * 60;
  const left = end - minOfDay(ctx.now);
  const b = ctx.battery;
  return text
    .replaceAll('{time}', `${ctx.now.getHours()}:${String(ctx.now.getMinutes()).padStart(2, '0')}`)
    .replaceAll('{active}', ctx.activeMin >= 60 ? `Du bist seit ${Math.floor(ctx.activeMin / 60)} Std. ${Math.round(ctx.activeMin % 60)} Min. am Rechner` : 'Unser Mensch ist frisch dabei')
    .replaceAll('{events}', String(mem.events || 0))
    .replaceAll('{moon}', moonOf(ctx.now))
    .replaceAll('{feierabend}', !workday(ctx.now) ? 'Heute ist Wochenende – Feierabend den ganzen Tag!' : left > 0 ? `Noch ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} bis Feierabend.` : 'Feierabend war schon!')
    .replaceAll('{battery}', b && typeof b.level === 'number' ? `${Math.round(b.level * 100)} %${b.charging ? ' und lädt' : ''}` : 'Steckdose, alles gut')
    .replaceAll('{focus}', String(mem.focusMin || 0));
}

// Begleiter-Spruch, Fakt, Quiz oder Aktion faellig? (zusaetzlich zum Talent; nur wenn jemand da ist)
// Rueckgabe wie talentDue, dazu evtl. { quiz: { q, a } } oder action 'scare' | 'nap' | 'hop'
function companionDue(pet, mem, ctx, rnd = Math.random) {
  if (pet.muted || ctx.away || !pet.talent) return null;
  const char = characterOn(pet);
  const cards = hasAbility(pet, 'study') && pet.kind === 'nook' ? ctx.cards || [] : [];
  if (!char && !cards.length) return null;
  const now = ctx.now;
  const min = minOfDay(now);
  if (min < 8 * 60 || min >= 22 * 60) return null;
  // erster Begleiter-Spruch nach dem Start zu einer zufaelligen Zeit – sonst reden alle Pets gleichzeitig los
  if (!mem.compAt) { mem.compAt = now.getTime() - rnd() * 20 * 60000; mem.compGap = 20 + rnd() * 15; }
  const sinceMin = (now - mem.compAt) / 60000;
  // Lernpausen mit Nook: Karteikarten (alle ~35 Min); Huhu mit Charakter sonst Fakten (alle ~30 Min).
  // Andere Tiere mit dieser Faehigkeit wechseln sich ab: mal eine Karte, mal ihr Charakter.
  const quizTurn = cards.length > 0 && (!char || pet.species === 'owl' || rnd() < 0.5);
  if ((pet.species === 'owl' && char) || quizTurn) {
    const every = cards.length ? 35 : companionMode(pet) ? 30 : 90;
    if (sinceMin < (mem.compGap || every) || ctx.activeMin < 3) return null;
    mem.compAt = now.getTime(); mem.compGap = every * (0.8 + rnd() * 0.4);
    if (cards.length) { const c = cards[Math.floor(rnd() * cards.length)]; return { text: `Huhu! Quizfrage${c.subject ? ` (${c.subject})` : ''}: ${c.q} 🦉`, mood: 'talk', ms: 10000, quiz: c }; }
    mem.facts = (mem.facts || 0) + 1;
    return { text: pick(FACTS, rnd), mood: 'talk', ms: 9000 };
  }
  if (!char || !companionMode(pet)) return null;
  // besondere Momente, die an etwas Echtem haengen (Rueckkehr, Uhrzeit, Meilensteine, Wetter) – unabhaengig vom Takt
  const moment = characterMoment(pet, mem, ctx, rnd);
  if (moment) return moment;
  if (sinceMin < (mem.compGap || 25) || ctx.activeMin < 3) return null;
  mem.compAt = now.getTime(); mem.compGap = 20 + rnd() * 15; // alle 20–35 Minuten
  const r = rnd();
  const sp = pet.species;
  // eigene Aktionen je Tier (den Text dazu baut der Hauptprozess, weil er die Nachbarn und Systemwerte kennt)
  if (sp === 'ghost' && r < 0.35) return { action: 'scare' };
  if (sp === 'cat') { if (r < 0.25) return { action: 'territory' }; if (r < 0.4) return { action: 'gift' }; }
  if ((sp === 'cat' || sp === 'panda') && r < 0.6 && r >= (sp === 'cat' ? 0.4 : 0.45)) { mem.naps = (mem.naps || 0) + 1; return { text: sp === 'cat' ? '*rollt sich zusammen* Nicht stören. 😼💤' : 'Mmmh … nur fünf Minuten … 🐼💤', mood: 'sleep', ms: 4000, action: 'nap' }; }
  if (sp === 'panda') {
    if (r < 0.15) return { action: 'roll', text: '*purzelt* … Hoppla. Absicht. 🐼', mood: 'talk', ms: 4000 };
    if (r < 0.32) return { action: 'eat', text: pick(['*kaut genüsslich Bambus* 🎋', 'Mmmh … Bambus. Das Beste. *mampf*', 'Nicht stören, ich esse. 🎋 *kau kau*'], rnd), mood: 'talk', ms: 5000 };
    if (r < 0.45) return { action: 'yawn' };
  }
  if (sp === 'bird' && r < 0.45) return { action: 'gossip' };
  if (sp === 'beau' && r < 0.3) return { action: 'trick' };
  if (sp === 'fox' && r < 0.3) return { action: 'sneak' };
  if (sp === 'penguin' && r < 0.45) return { action: 'slide', text: 'Wiiiii! 🐧💨', mood: 'happy', ms: 2500 };
  if (sp === 'bunny' && r < 0.3) return { action: 'sprint', text: 'Keine Zeit, keine Zeit! 🐰💨', mood: 'alert', ms: 2500 };
  if (sp === 'robot' && r < 0.5 && hasAbility(pet, 'sysreport')) return { action: 'sysreport' };
  if (sp === 'axolotl' && r < 0.2) return { action: 'pompom', text: 'Tschakka! Du schaffst das! 🎉🩷', mood: 'happy', ms: 4000 };
  if ((sp === 'frog' || sp === 'blob') && r < 0.3) return { text: '', mood: 'happy', action: 'hop' };
  const list = pet.lines && pet.lines.length ? pet.lines : COMPANION[sp];
  if (!list || !list.length) return null;
  return { text: fillCompanion(pick(list, rnd), pet, mem, ctx), mood: pet.species === 'beau' ? 'greet' : 'talk', ms: 8000 };
}

// ---------- Hoppel: zaehlt, wie lange der PC gesperrt war oder schlief ----------
const fmtDur = (min) => (min < 60 ? `${min} ${min === 1 ? 'Minute' : 'Minuten'}` : `${Math.floor(min / 60)} Std. ${min % 60} Min.`);
const fmtClock = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
// min: diese Sperre in Minuten, total: heute insgesamt, how: 'lock' (gesperrt) oder 'sleep' (Ruhezustand)
// own = false: neutraler Satz (ein anderes Tier mit der Faehigkeit Zeitwaechter)
function lockLine(min, total, how = 'lock', rnd = Math.random, own = true) {
  const what = how === 'sleep' ? 'im Ruhezustand' : 'gesperrt';
  if (!own) return `Willkommen zurück! Der PC war ${fmtDur(min)} ${what}. Heute insgesamt: ${fmtClock(total)}. ⏱️`;
  const intro = min >= 60 ? pick(['DA BIST DU JA!!', 'ENDLICH!!', 'Ich dachte schon, du kommst nie wieder!!'], rnd)
    : min >= 15 ? pick(['Da bist du ja!', 'Wieder da!', 'Puh, endlich!'], rnd) : pick(['Schon zurück?', 'Oh, hallo!', 'Wieder da!'], rnd);
  return `${intro} Der PC war ${fmtDur(min)} ${what} – ich hab mitgezählt! Jede Sekunde! Heute insgesamt: ${fmtClock(total)}. 🐰⏱️`;
}

// ---------- Lotti: Klick = Aufgabe erledigt, je mehr, desto groesser die Freude ----------
function lottiPraise(n, rnd = Math.random) {
  const tier = n >= 10 ? [
    `${n} AUFGABEN!!! DU BIST EINE LEGENDE! Ich werde Lieder über dich schreiben! 🎉👑🩷`,
    `${n}! ${n}!! Ich hab keine Worte mehr! Nur noch Konfetti! 🎊🎊🎊`,
    `Aufgabe Nummer ${n}! Ist das überhaupt legal, so produktiv zu sein?! 🩷🔥`,
  ] : n >= 5 ? [
    `Schon ${n} Aufgaben! Du bist nicht zu stoppen! 🎉🎉`,
    `${n} geschafft! Ich hüpfe vor Freude! Hüpf! Hüpf! 🩷🎉`,
    `Nummer ${n}! Heute ist DEIN Tag! 🌟🎉`,
  ] : n >= 3 ? [
    `${n} Aufgaben erledigt! Du bist so gut! 🎉`,
    `Und noch eine! Das sind schon ${n}! Ich bin so stolz! 🩷`,
    `${n}! Du läufst dich richtig warm! ✨`,
  ] : n === 2 ? [
    'Zwei! Schon zwei! Du bist großartig! 🩷',
    'Noch eine geschafft! Weiter so! ✨',
  ] : [
    'Erste Aufgabe erledigt! Ich wusste, dass du das kannst! 🩷',
    'Geschafft! Das war super! 🎉',
    'Yay! Die erste! Jetzt bist du warm gelaufen! 🩷',
  ];
  return pick(tier, rnd);
}

// ---------- Pilzi: passt sich dem Wetter an ----------
// Wetter (Tagesvorhersage) -> Aussehen: Sonne = Sonnenbrille, Regen = Pilzfreund, Wind = kleiner, Schnee = Schneemuetze, kalt = Schal
function weatherLook(w) {
  if (!w || w.missing) return null;
  const rain = w.rain >= 50 || [51, 53, 55, 61, 63, 65, 80, 81, 82, 95, 96, 99].includes(w.code);
  const snow = [71, 73, 75, 77, 85, 86].includes(w.code);
  const sky = snow ? 'snow' : rain ? 'rain' : [0, 1].includes(w.code) ? 'sun' : [45, 48].includes(w.code) ? 'fog' : 'cloud';
  return { sky, windy: (w.wind || 0) >= 30, cold: w.max <= 3, hot: w.max >= 27 };
}
const SKY = { sun: '☀️ sonnig', rain: '🌧️ Regen', snow: '❄️ Schnee', fog: '🌫️ Nebel', cloud: '⛅ bewölkt' };
function weatherSay(look) {
  if (!look) return '';
  if (look.sky === 'sun') return '… Sonne. *setzt die Sonnenbrille auf* 😎';
  if (look.sky === 'rain') return '… Regen. Wachswetter. Mein Pilzfreund ist auch gekommen. 🌧️🍄';
  if (look.sky === 'snow') return '… Schnee. Mein Hut ist ganz weiß. Schön still heute. ❄️';
  if (look.windy) return '… Wind. Ich mach mich klein. *duckt sich* 🍃';
  if (look.cold) return '… Kalt heute. Gut, dass ich meinen Schal habe. 🧣';
  if (look.sky === 'fog') return '… Nebel. Der Wald schläft noch.';
  return '… Wolken. Ein ruhiger Tag zum Wachsen. ⛅';
}

// Momente mit echtem Bezug (Begleiter-Modus): einmal am Tag oder an Ereignisse gebunden
function characterMoment(pet, mem, ctx, rnd) {
  const now = ctx.now;
  const min = minOfDay(now);
  mem.moments = mem.moments && mem.moments.day === dayOf(now) ? mem.moments : { day: dayOf(now) };
  const once = (k) => { if (mem.moments[k]) return false; mem.moments[k] = true; return true; };
  const w = Object.values(ctx.weather || {}).find((x) => x && !x.missing);
  const rainy = w && (w.rain >= 50 || [51, 53, 55, 61, 63, 65, 80, 81, 82, 95].includes(w.code));
  switch (pet.species) {
    case 'bunny':
      // (wie lange der PC gesperrt war, meldet Hoppel direkt beim Entsperren – siehe lockLine)
      if (now.getMinutes() >= 55 && now.getMinutes() < 57 && min >= 8 * 60 && min < 20 * 60 && (mem.panics || 0) < 3 && once(`panic${now.getHours()}`)) {
        mem.panics = (mem.panics || 0) + 1;
        return { text: 'Gleich ist volle Stunde!! Gleich! GLEICH! … Was passiert dann eigentlich? 🐰', mood: 'alert', ms: 5000 };
      }
      return null;
    case 'bird':
      if (min >= 7 * 60 && min < 11 * 60 && ctx.activeMin >= 2 && once('paper')) return { action: 'paper' };
      return null;
    case 'fox':
      if (!workday(now)) return null;
      if (min >= 9 * 60 && min < 11 * 60 + 30 && ctx.activeMin >= 2 && once('plan')) return { text: 'Psst. Plan des Tages: Was ist heute das EINE, das du schaffen willst? Merk’s dir – ich frag heute Abend nach. 🦊', mood: 'talk', ms: 10000 };
      {
        const end = minutesOf((pet.talent && pet.talent.endTime) || '17:00');
        if (min >= end - 75 && min < end - 45 && once('check')) return { text: 'Und? Hast du dein EINES geschafft? Wenn ja: Ich bin beeindruckt. Wenn nein: Morgen ist auch noch ein Plan. 🦊', mood: 'talk', ms: 10000 };
      }
      return null;
    case 'axolotl': // Lotti zaehlt Aufgaben per Klick (siehe lottiPraise) – hier nichts Zeitgesteuertes
      return null;
    // (Pilzis Wetter-Spruch kommt jetzt ueber die Faehigkeit „Wetter“, siehe ABILITY_DUE.weather)
    case 'cat':
      if (ctx.activeMin >= 120 && (!mem.lastPetAt || now - mem.lastPetAt > 3 * 3600000) && once('offended')) return { text: 'Seit Stunden streichelt mich niemand. Ich bin beleidigt. 😾 … Das war ein Hinweis.', mood: 'sad', ms: 7000 };
      return null;
    default:
      return null;
  }
}

// Info am Namensschild beim Drueberfahren (nur Begleiter-Modus; Huhu mit Nook zeigt die Kartenzahl)
function companionInfo(pet, mem, ctx) {
  if (!pet.talent) return '';
  const char = characterOn(pet);
  const parts = [];
  const c = char ? characterInfo(pet, mem, ctx) : '';
  if (c) parts.push(c);
  // Faehigkeiten, die nicht schon in der Charakter-Info stecken (fremde – oder alle, wenn der Charakter aus ist)
  for (const id of abilitiesOf(pet)) {
    if (char && ownVoice(pet, id) && !(id === 'study' && pet.kind === 'nook' && pet.species !== 'owl')) continue;
    const a = abilityInfo(id, pet, mem, ctx);
    if (a && !parts.includes(a)) parts.push(a);
  }
  return parts.slice(0, 3).join(' · ');
}
const batteryInfo = (b) => (b && typeof b.level === 'number' ? `🔋 ${Math.round(b.level * 100)} %${b.charging ? ' ⚡' : ''}` : '🔌 kein Akku – volle Energie');
const cardsInfo = (ctx) => { const n = ctx.cards ? ctx.cards.length : 0; return n ? `🗂️ ${n} ${n === 1 ? 'Karteikarte' : 'Karteikarten'}` : '🗂️ keine Karten gefunden'; };
function weatherInfo(pet, ctx) {
  const look = weatherLook(pet.talent.place && ctx.weather ? ctx.weather[pet.talent.place.toLowerCase()] : null);
  return look ? `${SKY[look.sky]}${look.windy ? ', windig' : ''}${look.cold ? ', kalt' : ''}` : '🌦️ Ort fürs Wetter eintragen';
}
const clockInfo = (mem, ctx) => `⏰ ${ctx.now.getHours()}:${String(ctx.now.getMinutes()).padStart(2, '0')}${mem.lockDay === dayOf(ctx.now) && mem.lockTotal ? ` · 🔒 ${fmtClock(mem.lockTotal)} gesperrt` : ''}`;
const todayCount = (mem, ctx, id) => (mem.day === dayOf(ctx.now) && mem.ab && mem.ab[id] ? mem.ab[id].count || 0 : 0);

// Info einer einzelnen Faehigkeit (fuer Pets, die sie von einem anderen Tier haben)
function abilityInfo(id, pet, mem, ctx) {
  switch (id) {
    case 'water': return `🥛 ${mem.glasses || 0} ${mem.glasses === 1 ? 'Glas' : 'Gläser'}`;
    case 'battery': return batteryInfo(ctx.battery);
    case 'tasks': return `🎉 ${mem.winsDay === dayOf(ctx.now) ? mem.wins || 0 : 0} geschafft`;
    case 'sysreport': return ctx.sys ? `💻 RAM ${ctx.sys.ram} %` : '';
    case 'weather': return weatherInfo(pet, ctx);
    case 'clock': return clockInfo(mem, ctx);
    case 'study': return pet.kind === 'nook' ? cardsInfo(ctx) : '';
    case 'focus': return mem.focusMin ? `🎯 ${mem.focusMin} Min Fokus` : '';
    case 'eyes': { const n = todayCount(mem, ctx, 'eyes'); return n ? `👀 ${n} Augenpausen` : ''; }
    default: return '';
  }
}

// Info des Charakters (Laune, Mut, Mond …) – mit den Werten seiner eigenen Faehigkeiten
function characterInfo(pet, mem, ctx) {
  if (pet.species === 'owl' && pet.kind === 'nook' && hasAbility(pet, 'study')) return cardsInfo(ctx);
  if (!companionMode(pet)) return '';
  switch (pet.species) {
    case 'ghost': return `👻 Mut: ${Math.min(100, 3 + (mem.pets || 0) * 7)} %`;
    case 'cat': {
      const since = mem.lastPetAt ? (ctx.now - mem.lastPetAt) / 60000 : Infinity;
      return since < 30 ? '😽 Laune: gnädig' : since > 180 && ctx.activeMin >= 120 ? '😾 Laune: beleidigt' : `😼 Laune: ${['verschlafen', 'königlich', 'huldvoll', 'unbeeindruckt'][ctx.now.getHours() % 4]}`;
    }
    case 'blob': return `🥛 ${mem.glasses || 0} ${mem.glasses === 1 ? 'Glas' : 'Gläser'} · Stimmung SUPER`;
    case 'bird': return `📰 ${mem.events || 0} Meldungen heute`;
    case 'beau': return `🌙 ${moonOf(ctx.now)}`;
    case 'fox': return `⏳ ${fillCompanion('{feierabend}', pet, mem, ctx).replace(/^Noch /, 'noch ')}`;
    case 'owl': return `📚 ${mem.facts || 0} Fakten heute`;
    case 'frog': return `😂 ${mem.jokes || 0} Witze · 🪰 ${mem.flies || 0} gefangen`;
    case 'penguin': return `🫧 Atem-Pausen heute: ${mem.breaths || 0}`;
    case 'bunny': return clockInfo(mem, ctx);
    case 'panda': return `👀 Augenpausen heute: ${todayCount(mem, ctx, 'eyes')}`;
    case 'axolotl': return `🎉 heute geschafft: ${mem.winsDay === dayOf(ctx.now) ? mem.wins || 0 : 0} · Klick = erledigt`;
    case 'dragon': return batteryInfo(ctx.battery);
    case 'mushroom': return hasAbility(pet, 'weather') ? weatherInfo(pet, ctx) : `🌱 Garten: ${mem.garden || 0}`;
    case 'robot': return `${ctx.sys && hasAbility(pet, 'sysreport') ? `RAM ${ctx.sys.ram} % · ` : ''}🎯 Fokus ${mem.focusMin || 0} Min`;
    default: return '';
  }
}

// Kurzform einer Meldung fuer den Boten ("✅ 3C fertig (Pets)")
function shortEvent(ev, src) {
  const where = ev.project ? ` (${ev.project})` : '';
  if (ev.type === 'task-done') return `✅ ${src} fertig${where}`;
  if (ev.type === 'task-error') return `⚠️ Fehler in ${src}${where}`;
  if (ev.type === 'decision') return `❓ ${src} braucht dich${where}`;
  return `💬 ${ev.text}`.slice(0, 60);
}

// Atem-Pause: Ablauf (Text, Stimmung, Dauer in ms)
const BREATH = [];
for (let i = 0; i < 6; i++) { BREATH.push({ text: i ? 'Einatmen … 🫧' : 'Los geht’s. Einatmen … 🫧', mood: 'inhale', ms: 4000 }); BREATH.push({ text: 'Ausatmen …', mood: 'exhale', ms: 6000 }); }
BREATH.push({ text: 'Schön. Ganz ruhig. 🐧', mood: 'happy', ms: 3000 });

// Fokus-Timer des Roboters: Phasen
const FOCUS = { work: 25, rest: 5 };
const FOCUS_LINES = {
  start: 'BIP. FOKUS-MODUS AKTIVIERT. 25:00 MINUTEN. VIEL ERFOLG, MENSCH. 🤖',
  rest: 'BIP BIP! 25 MINUTEN GESCHAFFT. ICH BERECHNE: STOLZ. 5 MINUTEN PAUSE. 🤖💙',
  again: 'PAUSE BEENDET. NOCH EINE RUNDE? RECHTSKLICK → FOKUS STARTEN. 🤖',
  stop: 'FOKUS BEENDET. GUTE ARBEIT, MENSCH. 🤖',
};
const TIMER_LINES = { set: (m) => `Okay! In ${m} Minuten sag ich Bescheid! Versprochen! ⏰🐰`, done: (m) => `ZEIT IST UM! ${m} Minuten sind vorbei! ⏰🐰` };
// dieselben Saetze neutral, fuer Pets, die die Faehigkeit von einem anderen Tier haben
const NEUTRAL_FOCUS = { start: 'Fokus-Zeit! 25 Minuten konzentriert arbeiten – ich pass auf. 🎯', rest: '25 Minuten geschafft! Jetzt 5 Minuten Pause. ☕', again: 'Pause vorbei. Noch eine Runde? Rechtsklick → Fokus starten. 🎯', stop: 'Fokus beendet. Gute Arbeit! 🎯' };
const NEUTRAL_TIMER = { set: (m) => `Okay, in ${m} Minuten sag ich Bescheid. ⏰`, done: (m) => `Zeit ist um! ${m} Minuten sind vorbei. ⏰` };
const focusLines = (pet) => (ownVoice(pet, 'focus') ? FOCUS_LINES : NEUTRAL_FOCUS);
const timerLines = (pet) => (ownVoice(pet, 'clock') ? TIMER_LINES : NEUTRAL_TIMER);
const breathSteps = (pet) => (ownVoice(pet, 'breath') ? BREATH : BREATH.map((b) => ({ ...b, text: b.text.replace(' 🐧', ' 🫧') })));

module.exports = { lockLine, lottiPraise, weatherLook, weatherSay, fmtClock, COMPANION, FACTS, SCARED, companionDue, companionInfo, companionMode, moonOf, TALENTS, LINES, normalizeTalent, talentDue, JOKES, shortEvent, BREATH, FOCUS, FOCUS_LINES, TIMER_LINES, hhmm, weekOf, ABILITIES, defaultAbilities, abilitiesOf, hasAbility, characterOn, ownVoice, cardLine, focusLines, timerLines, breathSteps };
