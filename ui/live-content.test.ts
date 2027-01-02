import { describe, expect, it } from "vitest";
import { liveContent, liveMarkup } from "./live-content";

describe("Live interface", () => {
  it("localizes the same controls without rebuilding the form", () => {
    const ru = liveContent(false).copy;
    const en = liveContent(true).copy;
    const keys = Array.from(liveMarkup.matchAll(/data-live-copy="(\w+)"/g), match => match[1]);
    expect(keys).toContain("arm");
    for (const key of keys) {
      expect(ru[key]).toMatch(/[а-яё]/i);
      expect(en[key]).toMatch(/[a-z]/i);
    }
    expect(ru.primary).toBe("Экран");
    expect(ru.active).toBe("Окно");
    expect(en.active).toBe("Window");
  });

  it("keeps the emergency shortcut in both languages without the old notice", () => {
    expect(liveMarkup).toContain('data-live-copy="emergency"');
    expect(liveMarkup).toContain("<kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>Esc</kbd>");
    for (const en of [true, false]) expect(liveContent(en).copy).not.toHaveProperty("privacy");
  });

  it("has one failure banner and no native dropdown", () => {
    expect(liveMarkup.match(/role="alert"/g)).toHaveLength(1);
    expect(liveMarkup).not.toContain("<select");
    expect(liveMarkup).toContain('id="live-retry"');
  });
});
