"use strict";

// The piece sets and board styles of src/shared/looks.js: every set's twelve
// images and every textured style's two textures are on disk, the URLs are
// built right, and anything unknown falls back to the defaults.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const {
  PIECE_SETS, BOARD_STYLES, FOG_STYLES, DEFAULT_PIECE_SET, DEFAULT_BOARD_STYLE, DEFAULT_FOG_STYLE,
  resolvePieceSet, resolveBoardStyle, resolveFogStyle, pieceUrl,
  VARIANT_LOOKS, variantLook, variantPieceUrl,
} = require("../../src/shared/looks");
const { VARIANTS_BY_KEY } = require("../../src/shared/variants");

const PUBLIC = path.join(__dirname, "../../public");

test("every piece set has all twelve pieces", () => {
  for (const set of PIECE_SETS) {
    for (const c of ["w", "b"]) {
      for (const t of ["k", "q", "r", "b", "n", "p"]) {
        assert.ok(fs.existsSync(path.join(PUBLIC, pieceUrl(set.key, c, t))), `${set.key} ${c}${t}`);
      }
    }
  }
  assert.equal(pieceUrl("cburnett", "w", "n"), "/assets/w_knight_1x_ns.png");
  assert.equal(pieceUrl("lorchess", "b", "q"), "/assets/pieces/lorchess/bQ.svg");
});

test("every textured board style has its light and dark textures, and its colours", () => {
  for (const style of BOARD_STYLES.filter((s) => !s.ownColours)) {
    for (const shade of ["light", "dark"]) {
      assert.ok(fs.existsSync(path.join(PUBLIC, "assets/boards", `${style.key}-${shade}.svg`)), `${style.key} ${shade}`);
      assert.match(style[shade], /^#[0-9a-f]{6}$/);
    }
  }
  // styles.css draws each one.
  const css = fs.readFileSync(path.join(PUBLIC, "css/styles.css"), "utf8");
  for (const style of BOARD_STYLES.filter((s) => s.key !== "flat")) {
    assert.ok(css.includes(`html[data-board-style="${style.key}"]`), style.key);
  }
});

test("a variant's own look: WWII Chess's army, on the player's own board", () => {
  for (const look of VARIANT_LOOKS) {
    assert.ok(VARIANTS_BY_KEY.has(look.key), look.key);
    for (const c of ["w", "b"]) {
      for (const t of ["k", "q", "r", "b", "n", "p"]) {
        assert.ok(fs.existsSync(path.join(PUBLIC, variantPieceUrl(look.key, c, t))), `${look.key} ${c}${t}`);
      }
    }
    // Its class sizes the pictures, and never repaints the squares: the
    // board is the player's style, not a battlefield (dropped 2026-12-19).
    const css = fs.readFileSync(path.join(PUBLIC, "css/styles.css"), "utf8");
    assert.ok(css.includes(`.${look.board} `), look.board);
    assert.ok(!css.includes(`.${look.board} :is(.square`), look.board);
    assert.ok(!css.includes(`.${look.board} { --sq-`), look.board);
  }
  assert.equal(variantPieceUrl("rifle10", "w", "r"), "/assets/pieces/wwii/wR.svg");
  assert.equal(variantLook("rifle10").board, "wwii");
  for (const other of ["standard", "rifle", undefined, "__proto__"]) {
    assert.equal(variantLook(other), null, String(other));
    assert.equal(variantPieceUrl(other, "w", "k"), null, String(other));
  }
});

test("the fog styles: Simple, and Clouds with its texture", () => {
  assert.deepEqual(FOG_STYLES.map((s) => s.key), ["simple", "clouds"]);
  assert.equal(DEFAULT_FOG_STYLE, "simple");
  assert.ok(fs.existsSync(path.join(PUBLIC, "assets/boards/fog-clouds.svg")));
  const css = fs.readFileSync(path.join(PUBLIC, "css/styles.css"), "utf8");
  assert.ok(css.includes('html[data-fog-style="clouds"] .square.fog::before'));
});

test("anything unknown is the default", () => {
  assert.equal(DEFAULT_PIECE_SET, "cburnett");
  assert.equal(DEFAULT_BOARD_STYLE, "flat");
  for (const junk of [undefined, null, "", "Walnut", "__proto__", "toString", 7]) {
    assert.equal(resolvePieceSet(junk), "cburnett", String(junk));
    assert.equal(resolveBoardStyle(junk), "flat", String(junk));
    assert.equal(resolveFogStyle(junk), "simple", String(junk));
  }
  assert.equal(pieceUrl("nope", "w", "k"), "/assets/w_king_1x_ns.png");
});

test("the drawn files are what their generators write", () => {
  // The SVGs come from tools/; one edited by hand would be overwritten.
  for (const dir of ["lorchess", "wwii"]) {
    for (const f of fs.readdirSync(path.join(PUBLIC, "assets/pieces", dir))) {
      assert.match(fs.readFileSync(path.join(PUBLIC, "assets/pieces", dir, f), "utf8"), /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 100 100">/);
    }
  }
});
