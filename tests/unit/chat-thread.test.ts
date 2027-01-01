import { describe, expect, it } from "vitest";
import { compileHtml6 } from "@omega/html6-compiler";
import { evaluateFrame } from "@omega/html6-timeline";
import { buildGraphicSvgDataUrl } from "@omega/html6-compositor";

describe("Chat-style animation preset (chat-thread)", () => {
  it("renders sequential bubbles, typing indicator, Seen receipt, and contact header for 9:16 Shorts", () => {
    const compiled = compileHtml6(`
      <h6-film id="chat-story" fps="60" width="1080" height="1920">
        <h6-scene id="s1" duration="4s">
          <h6-timeline>
            <h6-graphic id="g-chat" preset="chat-thread" start="0s" end="4s"
              subtitle="Maya" accent="#25d366" stagger="0.8"
              title="them: Did you see the demo? | me: Yep! Made it in HTML6 | them: No way, link??"></h6-graphic>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `);

    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);

    // 1. Frame 36 (0.6s): right before message 1 (0.8s) -> typing indicator is active, no message text yet
    const typingDecoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 36).activeGraphics[0]!, 1080, 1920).split(",")[1]!
    );
    expect(typingDecoded).toContain("Maya");
    expect(typingDecoded).toContain("typing...");
    expect(typingDecoded).not.toContain("Did you see the demo?");

    // 2. Frame 60 (1.0s): message 1 visible, status online
    const msg1Decoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 60).activeGraphics[0]!, 1080, 1920).split(",")[1]!
    );
    expect(msg1Decoded).toContain("Did you see the demo?");
    expect(msg1Decoded).toContain("online");
    expect(msg1Decoded).not.toContain("Made it in HTML6");

    // 3. Frame 108 (1.8s): message 2 (outgoing) visible with accent bubble and Seen ✓✓ receipt
    const msg2Decoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 108).activeGraphics[0]!, 1080, 1920).split(",")[1]!
    );
    expect(msg2Decoded).toContain("Yep! Made it in HTML6");
    expect(msg2Decoded).toContain("#25d366");
    expect(msg2Decoded).toContain("Seen ✓✓");

    // 4. Frame 180 (3.0s): all 3 messages visible, incoming message is last so no trailing Seen on old bubble
    const msg3Decoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 180).activeGraphics[0]!, 1080, 1920).split(",")[1]!
    );
    expect(msg3Decoded).toContain("No way, link??");
  });

  it("alternates unprefixed messages and supports light backgrounds cleanly", () => {
    const compiled = compileHtml6(`
      <h6-film id="chat-alt" fps="30" width="1080" height="1920">
        <h6-scene id="s1" duration="3s">
          <h6-timeline>
            <h6-graphic id="g-chat-light" preset="chat-thread" start="0s" end="3s"
              subtitle="Alex" bg="#f8fafc" accent="#0a84ff" stagger="0.5"
              title="First | Second"></h6-graphic>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `);

    expect(compiled.ok).toBe(true);
    const decoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 45).activeGraphics[0]!, 1080, 1920).split(",")[1]!
    );
    expect(decoded).toContain("First");
    expect(decoded).toContain("Second");
    expect(decoded).toContain("#e2e8f0");
    expect(decoded).toContain("#0a84ff");
    expect(decoded).toContain("Seen ✓✓");
  });
});
