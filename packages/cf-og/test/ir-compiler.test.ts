import { describe, expect, it } from "vitest";
import {
  MANIFEST_MAGIC,
  parseBorder,
  parseColorRgba,
  parseInlineStyle,
  parseLinearGradient,
  parsePadding,
  parsePx,
  parseTemplateHtml,
} from "../src/ir-compiler.js";

describe("CSS parsing helpers", () => {
  it("parses hex, short hex, rgba(), and transparent colors (little-endian RGBA)", () => {
    expect(parseColorRgba("#ff0000")).toBe(0xff0000ff);
    expect(parseColorRgba("#0f0")).toBe(0xff00ff00);
    expect(parseColorRgba("#11223380")).toBe(0x80332211);
    expect(parseColorRgba("transparent")).toBe(0x00000000);
    expect(parseColorRgba("rgba(255, 0, 128, 0.5)")).toBe(0x808000ff);
  });

  it("parses 2-stop linear gradients", () => {
    const grad = parseLinearGradient("linear-gradient(135deg, #0f172a, #1e3a8a)");
    expect(grad).not.toBeNull();
    expect(grad?.angle).toBe(135);
    expect(grad?.c0).toBe(parseColorRgba("#0f172a"));
    expect(grad?.c1).toBe(parseColorRgba("#1e3a8a"));
    expect(parseLinearGradient("solid red")).toBeNull();
  });

  it("parses pixel and viewport lengths", () => {
    expect(parsePx("42px")).toBe(42);
    expect(parsePx("100vw", 0, { canvasW: 1200, canvasH: 630 })).toBe(1200);
    expect(parsePx("50vh", 0, { canvasW: 1200, canvasH: 630 })).toBe(315);
    expect(parsePx(undefined, 12)).toBe(12);
  });

  it("parses shorthand padding and borders", () => {
    expect(parsePadding({ padding: "10px 20px" })).toEqual({
      top: 10,
      right: 20,
      bottom: 10,
      left: 20,
    });
    expect(parseBorder({ border: "2px solid #ded7ca" })).toEqual({
      width: 2,
      rgba: parseColorRgba("#ded7ca"),
    });
  });

  it("parses inline style declarations into camelCase keys", () => {
    expect(parseInlineStyle("display: flex; flex-direction: column; font-size: 24px;")).toEqual({
      display: "flex",
      flexDirection: "column",
      fontSize: "24px",
    });
  });
});

describe("HTML template parsing", () => {
  it("separates static <svg> chrome from the layout tree", () => {
    const { tree, staticSvgs } = parseTemplateHtml(`
      <svg width="1200" height="630"><rect width="1200" height="630" fill="#000"/></svg>
      <div style="display:flex;width:1200px;height:630px;">
        <h1 style="font-size:48px;">Hello &amp; World</h1>
      </div>
    `);

    expect(staticSvgs).toHaveLength(1);
    expect(staticSvgs[0]).toContain("<svg");
    expect(tree.type).toBe("box");
    expect(MANIFEST_MAGIC).toBe(0x46474f42);
  });
});
