import { describe, expect, it } from "vitest";
import { BUILTIN_UTILITIES, compileUtilitiesCss, resolveCascade } from "@omega/html6-utilities";

describe("Bootstrap-Style CSS Utilities & Strict Cascade", () => {
  it("resolves conflicting utilities by documented stylesheet order, NOT HTML class order", () => {
    // lens-24 appears earlier in stylesheet than lens-85, so lens-85 must win regardless of HTML class order
    const orderA = resolveCascade({ tag: "h6-camera", classes: ["lens-24", "lens-85"] });
    const orderB = resolveCascade({ tag: "h6-camera", classes: ["lens-85", "lens-24"] });

    expect(orderA.styles["--h6-focal-length"]).toBe("85mm");
    expect(orderB.styles["--h6-focal-length"]).toBe("85mm");
  });

  it("enforces full Spec §5 precedence: defaults < theme < preset < utility < user stylesheet < timeline", () => {
    const res = resolveCascade({
      tag: "h6-camera",
      id: "cam1",
      classes: ["lens-50"],
      defaults: { "--h6-focal-length": "24mm", "--h6-shadow-softness": "0.1" },
      theme: { "--h6-focal-length": "35mm", "--h6-shadow-softness": "0.3" },
      componentPreset: { "--h6-focal-length": "40mm" },
      userRules: [
        { selector: "h6-camera", declarations: { "--h6-focal-length": "70mm" }, sourceOrder: 0 },
        { selector: "#cam1", declarations: { "--h6-focal-length": "85mm" }, sourceOrder: 1 }
      ],
      timelineOverrides: { "--h6-focal-length": "135mm" }
    });
    expect(res.diagnostics).toHaveLength(0);
    expect(res.styles["--h6-focal-length"]).toBe("135mm");
    expect(res.styles["--h6-shadow-softness"]).toBe("0.3");

    // Without timeline override, #cam1 user rule beats utility .lens-50
    const withoutTimeline = resolveCascade({
      tag: "h6-camera",
      id: "cam1",
      classes: ["lens-50"],
      userRules: [{ selector: "#cam1", declarations: { "--h6-focal-length": "85mm" }, sourceOrder: 0 }]
    });
    expect(withoutTimeline.styles["--h6-focal-length"]).toBe("85mm");
  });

  it("rejects invalid units and arbitrary CSS expressions (calc/var/url)", () => {
    const badExpr = resolveCascade({
      tag: "h6-camera",
      classes: [],
      inlineStyle: { "--h6-focal-length": "calc(50mm + 10mm)" }
    });
    expect(badExpr.diagnostics[0]?.code).toBe("H6_CSS_FORBIDDEN_EXPR");

    const badUnit = resolveCascade({
      tag: "h6-camera",
      classes: [],
      inlineStyle: { "--h6-focal-length": "50px" }
    });
    expect(badUnit.diagnostics[0]?.code).toBe("H6_CSS_INVALID_UNIT");
  });

  it("supports Bootstrap-safe prefixing and production tree-shaking of used utilities", () => {
    expect(BUILTIN_UTILITIES.length).toBeGreaterThanOrEqual(50);
    const prefixed = resolveCascade({ tag: "h6-camera", classes: ["h6-lens-85", "h6-shot-closeup"] });
    expect(prefixed.styles["--h6-focal-length"]).toBe("85mm");
    expect(prefixed.styles["--h6-camera-framing"]).toBe("close-up");

    const fullCss = compileUtilitiesCss({ minify: true });
    const treeShaken = compileUtilitiesCss({ usedClasses: ["lens-50", "theme-anime"], minify: true });
    expect(treeShaken.length).toBeLessThan(fullCss.length);
    expect(treeShaken).toContain("@layer h6-reset,h6-theme,h6-components,h6-utilities,user;");
    expect(treeShaken).toContain(".lens-50{--h6-focal-length:50mm}");
    expect(treeShaken).not.toContain(".lens-135");
  });
});
