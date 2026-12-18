"use strict";

// Draws LorChess's own piece set, "LorChess Staunton", into
// public/assets/pieces/lorchess/ as twelve SVGs (wK.svg ... bP.svg); Rifle
// Chess 10x10's WWII army into public/assets/pieces/wwii/, the same way; Duck
// Chess's duck (public/assets/duck.svg); and for Capture the Flag and Hidden
// Fortress the flag in both colours (flag-w.svg, flag-b.svg) and Hidden
// Fortress's mine (mine.svg); and Elemental Chess's stone (stone.svg). Run by
// hand after changing a shape or a colour:
//
//   node tools/pieces/build.js
//
// Each piece is a list of shapes drawn in a 100 x 100 box, standing on y = 92,
// so the two colours always share one drawing: `d` a filled, outlined shape,
// `line` a detail drawn inside it, `dot` a small solid mark (the knight's eye
// and nostril). Never loaded by the app; the SVGs it writes are.

const fs = require("fs");
const path = require("path");

const OUT = path.join(__dirname, "../../public/assets/pieces/lorchess");
const OUT_WWII = path.join(__dirname, "../../public/assets/pieces/wwii");

// Ivory and near-black, each outlined dark so it reads on light and dark
// squares alike; `line` draws the details inside a piece.
const PALETTES = {
  w: { top: "#fffcf3", bottom: "#e4d8be", stroke: "#2a241c", line: "#2a241c" },
  b: { top: "#4a4a50", bottom: "#17171a", stroke: "#0c0c0e", line: "#a8a196" },
  // WWII Chess's barricade, no one's: rusty steel.
  n: { top: "#b58a62", bottom: "#6e4a2e", stroke: "#2a1d12", line: "#2a1d12" },
};

// A rounded box: x0..x1, y0..y1, corner r.
function box(x0, y0, x1, y1, r) {
  return `M${x0 + r} ${y0} H${x1 - r} Q${x1} ${y0} ${x1} ${y0 + r} V${y1 - r} Q${x1} ${y1} ${x1 - r} ${y1}` +
    ` H${x0 + r} Q${x0} ${y1} ${x0} ${y1 - r} V${y0 + r} Q${x0} ${y0} ${x0 + r} ${y0} Z`;
}
// The two-step base every piece stands on, `w` wide at the foot.
function base(w) {
  const h = w / 2;
  return [
    { d: box(50 - h, 84, 50 + h, 92, 3) },
    { d: box(50 - h + 6, 78, 50 + h - 6, 84.5, 2) },
  ];
}
const circle = (cx, cy, r) => ({ d: `M${cx - r} ${cy} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0 Z` });

const PIECES = {
  p: [
    ...base(60),
    { d: "M30 78.5 C34 69 40 61 41 54 H59 C60 61 66 69 70 78.5 Z" },
    { d: box(32, 47, 68, 54.5, 3) },
    circle(50, 33.5, 15),
  ],
  r: [
    ...base(70),
    { d: "M27 78.5 L31 42 H69 L73 78.5 Z" },
    { d: box(25, 35, 75, 42.5, 1.5) },
    { d: "M24 35.5 V15 H35 V23 H44.5 V15 H55.5 V23 H65 V15 H76 V35.5 Z" },
    { line: "M31 49 H69" },
  ],
  b: [
    ...base(64),
    { d: "M30 78.5 C35 69 40 61 41 52 H59 C60 61 65 69 70 78.5 Z" },
    { d: box(33, 45.5, 67, 52.5, 3) },
    { d: "M36 46 C28 37 34 26 50 13 C66 26 72 37 64 46 Z" },
    circle(50, 9.5, 5),
    { line: "M58 23.5 L47 37.5" },
  ],
  q: [
    ...base(72),
    { d: "M27 78.5 C33 67 38 57 39.5 48 H60.5 C62 57 67 67 73 78.5 Z" },
    { d: box(32, 42.5, 68, 49.5, 3) },
    { d: "M33 43 L22 21 L35 32 L37 13 L44.5 30 L50 9 L55.5 30 L63 13 L65 32 L78 21 L67 43 Z" },
    circle(22, 19, 3.8), circle(37, 11, 3.8), circle(50, 7, 4), circle(63, 11, 3.8), circle(78, 19, 3.8),
  ],
  k: [
    ...base(72),
    { d: "M27 78.5 C33 67 38 57 39.5 48 H60.5 C62 57 67 67 73 78.5 Z" },
    { d: box(32, 42.5, 68, 49.5, 3) },
    { d: "M47 3 H53 V8.5 H58.5 V14.5 H53 V25 H47 V14.5 H41.5 V8.5 H47 Z" },
    { d: "M33.5 43 C26 33 29 23.5 40.5 23 C45 22.8 48.5 25 50 27.5 C51.5 25 55 22.8 59.5 23 C71 23.5 74 33 66.5 43 Z" },
  ],
  n: [
    ...base(70),
    {
      // Facing left: the chest, the throat, the jaw forward to the chin, the
      // nose, the face and forehead up to the ear, then the arched back of
      // the neck.
      d: "M25.5 78.5 C25.5 69 29.5 62 37 58.5 C40.5 56.5 41.5 54 39.5 52 C34 54.5 27 57.5 22 57" +
        " C18 56.5 16 54 17 51 C15 49 13 46 15 43 C18 36 26 27 35 19 C38 16 41 13 44 11" +
        " C44.5 7.5 45.5 5 47.5 2.5 C50 5.5 51.5 9 51.5 12.5 C60 12 68 17 73 25 C80 36 82 56 77 78.5 Z",
    },
    { dot: "M30 31 C31.5 28.5 35 28 37 30.5 C35 33 31.5 33.5 30 31 Z" },
    { line: "M29.5 26.5 C32 24.3 36 24.3 39 27" },
    { dot: circle(18.6, 46.6, 1.6).d },
    { line: "M17.8 52 L22.5 51" },
    { line: "M52 13 C63 18 71 30 73 52" },
    { line: "M40 30 C44 37 44 46 39 52.5" },
  ],
};

// WWII Chess's army, in the same palette and outline: infantry
// (pawn), jeep (knight), artillery gun (bishop), tank (rook), heavy tank (queen)
// and the HQ tent (king). Vehicles face left, as the knight does.
// Silhouettes, to read on small squares.
const WWII = {
  p: [
    // Rifle at the soldier's side, then the boots, the greatcoat, the face
    // and the helmet with its brim.
    { d: box(23, 22, 28.5, 70, 1.5) },
    { d: "M22 68 H30 L32.5 86 H21.5 Z" },
    { d: box(36.5, 80, 48, 91, 2) },
    { d: box(52, 80, 63.5, 91, 2) },
    { d: "M32 83 L34.5 53 C35 46 41 43 50 43 C59 43 65 46 65.5 53 L68 83 Z" },
    { d: "M41.5 30 V37 C41.5 44 58.5 44 58.5 37 V30 Z" },
    { d: "M34 30 C34 13 66 13 66 30 Z" },
    { d: box(30.5, 28.5, 69.5, 32.5, 2) },
    { line: "M33.5 64 H66.5" },
    { line: "M50 46 V82" },
    { line: "M25.75 22 V13" },
  ],
  n: [
    // The folded-up windshield, the body, the spare wheel at the back, the
    // two wheels, then the grille, the hubs and the steering wheel.
    { d: "M40 60 L45.5 37 H50 L45 60 Z" },
    { d: "M8 76 V63.5 C8 61 9.5 59.5 12 59.5 H86 C88.5 59.5 90 61 90 63.5 V76 Z" },
    circle(88, 66, 8),
    circle(26, 79, 11),
    circle(71, 79, 11),
    { line: "M12.5 64 V72 M16 64 V72 M19.5 64 V72" },
    { line: circle(26, 79, 4).d },
    { line: circle(71, 79, 4).d },
    { line: circle(88, 66, 3).d },
    { line: "M54 59.5 L58 51 M54 50 H63" },
    { line: "M8.5 69 H22" },
  ],
  b: [
    // The trail to the ground at the back, the barrel raised to the front
    // left, the cradle it recoils in, the shield, the wheel and its spokes.
    { d: "M54 66 L93 86 L90 91 L50 72 Z" },
    { d: "M55.9 49.7 L15.9 16.7 L12.1 21.3 L52.1 54.3 Z" },
    { d: "M11 13.5 L18.5 22.5 L13 27 L5.5 18 Z" },
    { d: "M66.5 54.8 L45.5 37.3 L38.5 45.7 L59.5 63.2 Z" },
    { d: "M36 40 L44 36.5 L45 70 L37 72.5 Z" },
    circle(57, 74, 15.5),
    { line: "M57 59 V89 M42 74 H72 M46.4 63.4 L67.6 84.6 M46.4 84.6 L67.6 63.4" },
    { dot: circle(57, 74, 4).d },
  ],
  r: [
    // The tracks, the hull, the turret with its gun and muzzle brake and the
    // commander's hatch, then the road wheels and a line along the hull.
    { d: box(12, 69, 88, 89, 10) },
    { d: "M8 71 L17 57 H85 L91 71 Z" },
    { d: box(4, 46.5, 36, 52.5, 1.5) },
    { d: box(2, 44.5, 9, 54.5, 1.5) },
    { d: "M31 57.5 C31.5 45 38 41 50 41 H66 C73 41 75 47 75 57.5 Z" },
    { d: box(54, 35, 66, 41.5, 2) },
    { line: [22, 35, 50, 65, 78].map((x) => circle(x, 79, 5.5).d).join(" ") },
    { line: "M18 64 H84" },
  ],
  q: [
    // A heavy tank, told from the tank by its tall box of a turret and short,
    // thick gun: the wider tracks, the hull, the gun and its muzzle, the
    // turret and its cupola, then the six road wheels and the hull's line.
    { d: box(6, 68, 94, 90, 11) },
    { d: "M3 70 L12 56 H88 L97 70 Z" },
    { d: box(11, 33, 34, 42, 1.5) },
    { d: box(5, 30.5, 13, 44.5, 1.5) },
    { d: "M30 57 L33 22 H71 L74 57 Z" },
    { d: box(53, 14.5, 66, 22.5, 2) },
    { line: [16, 29.5, 43, 57, 70.5, 84].map((x) => circle(x, 79, 5).d).join(" ") },
    { line: "M12 63 H88 M34 34 H70" },
  ],
  k: [
    // The tent, its flagpole and pennant, then the door flaps and a star.
    { d: box(47.5, 7, 51.5, 44, 1) },
    { d: "M51.5 8 L76 14.5 L51.5 21 Z" },
    { d: "M6 90 L49.5 38 L94 90 Z" },
    { line: "M49.5 46 L40 89.5 M49.5 46 L59 89.5" },
    { dot: "M27 62 L28.8 67.4 L34.4 67.4 L29.9 70.7 L31.6 76 L27 72.8 L22.4 76 L24.1 70.7 L19.6 67.4 L25.2 67.4 Z" },
  ],
};

// A piece drawn larger than its shapes, from the middle of its foot, with its
// lines kept the same weight as every other piece's. The pawn is drawn a bit
// bigger than its shapes, to stand up among the others.
const SCALE = { p: 1.06 };

// A list of shapes in a colour's palette: the gradient they fill with (`defs`,
// its id `id`) and the paths (`body`), scaled by `k` from the middle of the
// foot with the lines kept at every piece's weight.
function draw(shapes, colour, id, k = 1) {
  const p = PALETTES[colour];
  const w = (n) => +(n / k).toFixed(2);
  const paths = shapes.map((s) => (s.line
    ? `<path d="${s.line}" fill="none" stroke="${p.line}" stroke-width="${w(1.8)}" stroke-linecap="round"/>`
    : s.dot
      ? `<path d="${s.dot}" fill="${p.line}"/>`
      : `<path d="${s.d}" fill="url(#${id})" stroke="${p.stroke}" stroke-width="${w(2.6)}" stroke-linejoin="round"/>`));
  return {
    defs: `<linearGradient id="${id}" x1="0.2" y1="0" x2="0.8" y2="1">` +
      `<stop offset="0" stop-color="${p.top}"/><stop offset="1" stop-color="${p.bottom}"/></linearGradient>`,
    body: k === 1 ? paths.join("") : `<g transform="translate(50 92) scale(${k}) translate(-50 -92)">${paths.join("")}</g>`,
  };
}

function svg(set, colour, type, k = 1) {
  const { defs, body } = draw(set[type], colour, `g${colour}${type}`, k);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs>${defs}</defs>${body}</svg>\n`;
}

// WWII Chess's barricade, no one's (nX.svg): a Czech hedgehog, three steel
// beams crossed, on a pile of sandbags.
const BARRICADE = [
  { d: "M10 91 C10 82 14 80 22 80 H40 C48 80 50 83 50 91 Z M50 91 C50 82 53 80 60 80 H78 C86 80 90 83 90 91 Z" },
  { d: "M28 80 C28 72 31 70 39 70 H61 C69 70 72 72 72 80 Z" },
  { d: "M17 74 L23 68 L83 20 L77 14 L71 20 Z" },
  { d: "M83 74 L77 68 L17 20 L23 14 L29 20 Z" },
  { d: box(46.5, 10, 53.5, 72, 1.5) },
  { line: "M24 23 L30 29 M76 23 L70 29 M47 42 H53" },
];
fs.writeFileSync(path.join(OUT_WWII, "nX.svg"), (() => {
  const { defs, body } = draw(BARRICADE, "n", "gnx");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs>${defs}</defs>${body}</svg>\n`;
})());
console.log("wrote the barricade to", path.relative(process.cwd(), path.join(OUT_WWII, "nX.svg")));

for (const [set, dir, scale] of [[PIECES, OUT, SCALE], [WWII, OUT_WWII, {}]]) {
  fs.mkdirSync(dir, { recursive: true });
  for (const c of ["w", "b"]) {
    for (const t of Object.keys(set)) {
      fs.writeFileSync(path.join(dir, `${c}${t.toUpperCase()}.svg`), svg(set, c, t, scale[t] || 1));
    }
  }
  console.log("wrote 12 pieces to", path.relative(process.cwd(), dir));
}

// Duck Chess's duck, the same in every set: a yellow duck facing left, outlined
// like the pieces so it reads on light and dark squares.
const DUCK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">` +
  `<defs><linearGradient id="duck" x1="0.2" y1="0" x2="0.8" y2="1">` +
  `<stop offset="0" stop-color="#ffe36b"/><stop offset="1" stop-color="#f0b419"/></linearGradient></defs>` +
  // Body and tail, then the head, the beak, the wing and the eye.
  `<path d="M24 66 C24 54 36 48 50 50 C60 51 66 48 72 42 C76 52 82 52 86 46 C88 62 80 82 56 84 C36 85 24 78 24 66 Z"` +
  ` fill="url(#duck)" stroke="#2a241c" stroke-width="3" stroke-linejoin="round"/>` +
  `<path d="M32 34 m-15 0 a15 15 0 1 0 30 0 a15 15 0 1 0 -30 0 Z" transform="translate(6 2)"` +
  ` fill="url(#duck)" stroke="#2a241c" stroke-width="3"/>` +
  `<path d="M24 37 C17 36 11 38 8 41 C12 44 18 45 24 43 Z" fill="#f28a1e" stroke="#2a241c" stroke-width="2.6" stroke-linejoin="round"/>` +
  `<path d="M48 62 C56 58 66 59 72 64 C66 71 56 72 48 68 Z" fill="#e9a812" stroke="#2a241c" stroke-width="2.4" stroke-linejoin="round"/>` +
  `<circle cx="35" cy="31" r="3.2" fill="#2a241c"/>` +
  `</svg>\n`;
fs.writeFileSync(path.join(OUT, "../../duck.svg"), DUCK_SVG);
console.log("wrote the duck to", path.relative(process.cwd(), path.join(OUT, "../../duck.svg")));

// The flag of Capture the Flag and Hidden Fortress, a piece of its own in each
// colour, drawn like the set's: on the same base, a pole with a ball on top
// and a cloth flying to the right, a fold drawn across it.
const FLAG = [
  ...base(44),
  { d: box(32, 17, 38.5, 79, 2) },
  circle(35.25, 13.5, 4.8),
  { d: "M38.5 20 C48 15 57 25 68 21 C72 19.5 76 18.5 80 18 L80 48 C71 52 62 42 51 46 C46 48 42 48.5 38.5 48.5 Z" },
  { line: "M44 31 C52 27 60 37 73 31" },
];
for (const c of ["w", "b"]) {
  const { defs, body } = draw(FLAG, c, `gflag${c}`, 1.1);
  const file = path.join(OUT, `../../flag-${c}.svg`);
  fs.writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs>${defs}</defs>${body}</svg>\n`);
}
console.log("wrote the flags to", path.relative(process.cwd(), path.join(OUT, "../../flag-w.svg")), "and flag-b.svg");

// Hidden Fortress's mine, the same for both sides (a player only ever sees
// their own): a round iron bomb with a shine, a cap and a lit fuse.
const MINE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">` +
  `<defs><radialGradient id="mine" cx="0.38" cy="0.36" r="0.7">` +
  `<stop offset="0" stop-color="#6b6f78"/><stop offset="0.55" stop-color="#2b2d33"/><stop offset="1" stop-color="#0d0e11"/></radialGradient>` +
  `<radialGradient id="spark" cx="0.5" cy="0.5" r="0.5">` +
  `<stop offset="0" stop-color="#fff6c2"/><stop offset="0.5" stop-color="#ffb627"/><stop offset="1" stop-color="#ff5a1f" stop-opacity="0"/></radialGradient></defs>` +
  // The fuse, the cap it comes out of, the bomb (filling the square as a
  // piece does), its shine, the spark.
  `<path d="M68 20 C72 12 78 8 85 8" fill="none" stroke="#7a5a32" stroke-width="3.6" stroke-linecap="round"/>` +
  `<path d="M55 17 L69 12 L74 25 L60 30 Z" fill="#3a3c42" stroke="#0c0c0e" stroke-width="2.6" stroke-linejoin="round"/>` +
  `<circle cx="46" cy="56" r="37" fill="url(#mine)" stroke="#0c0c0e" stroke-width="2.6"/>` +
  `<path d="M24 45 C28 34 38 26 50 25" fill="none" stroke="#c9ccd3" stroke-width="4" stroke-linecap="round" opacity="0.7"/>` +
  `<circle cx="86" cy="9" r="8.5" fill="url(#spark)"/>` +
  `<path d="M86 1.5 L87.5 6.5 L92.5 5.5 L88.5 9 L91.5 13.5 L86.5 11.5 L83.5 15.5 L84 10.5 L79 9 L84 7 Z" fill="#ffd34d" stroke="#d9781c" stroke-width="1"/>` +
  `</svg>\n`;
fs.writeFileSync(path.join(OUT, "../../mine.svg"), MINE_SVG);
console.log("wrote the mine to", path.relative(process.cwd(), path.join(OUT, "../../mine.svg")));

// Elemental Chess's stone, nobody's: a grey boulder filling the square as a
// piece does, lit from the top left, with a crack and a few facets.
const STONE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">` +
  `<defs><radialGradient id="stone" cx="0.35" cy="0.3" r="0.8">` +
  `<stop offset="0" stop-color="#c9c6bd"/><stop offset="0.55" stop-color="#8d8a82"/><stop offset="1" stop-color="#55534e"/></radialGradient></defs>` +
  `<path d="M14 80 L10 58 L20 34 L40 18 L64 16 L84 30 L91 54 L86 78 L68 90 L34 91 Z" fill="url(#stone)" stroke="#2e2d2a" stroke-width="2.6" stroke-linejoin="round"/>` +
  `<path d="M40 18 L46 40 L20 34 M46 40 L64 16 M46 40 L60 58 L91 54 M60 58 L68 90 M60 58 L34 91 L46 40" fill="none" stroke="#5e5b55" stroke-width="1.6" stroke-linejoin="round" opacity="0.55"/>` +
  `<path d="M70 34 L64 46 L70 52" fill="none" stroke="#2e2d2a" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>` +
  `<path d="M24 40 C30 30 38 24 48 22" fill="none" stroke="#ecebe6" stroke-width="3.5" stroke-linecap="round" opacity="0.6"/>` +
  `</svg>\n`;
fs.writeFileSync(path.join(OUT, "../../stone.svg"), STONE_SVG);
console.log("wrote the stone to", path.relative(process.cwd(), path.join(OUT, "../../stone.svg")));
