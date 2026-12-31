import { expect, it } from "vitest";
import { menuBounds } from "./steam-picker";

it("opens upwards within the Steam settings viewport", () => {
  const box = menuBounds({ top: 350, bottom: 392, left: 570, width: 220 }, 816, 505);
  expect(box.top).toBe("auto");
  expect(box.bottom).toBe("161px");
  expect(box.maxHeight).toBeLessThanOrEqual(336);
  expect(box.left + box.width).toBeLessThanOrEqual(808);
});

it("keeps a top-aligned menu within a narrow window", () => {
  const box = menuBounds({ top: 10, bottom: 52, left: 0, width: 460 }, 430, 250);
  expect(box.top).toBe("58px");
  expect(box.maxHeight).toBe(184);
  expect(box.left).toBe(8);
  expect(box.width).toBe(414);
});
