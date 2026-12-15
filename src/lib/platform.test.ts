import { expect, test } from "vitest";
import { detectPlatform } from "./platform";

test("detectPlatform tells the systems the page runs on apart", () => {
  const android =
    "Mozilla/5.0 (Linux; Android 16; CPH2493) AppleWebKit/537.36 Chrome/139 Mobile Safari/537.36";
  const iphone =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
  const ipad =
    "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15";
  const mac =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
  const windows =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/139 Safari/537.36 Edg/139";
  expect(detectPlatform(android, 5)).toBe("android");
  expect(detectPlatform(iphone, 5)).toBe("ios");
  expect(detectPlatform(ipad, 5)).toBe("ios");
  expect(detectPlatform(mac, 0)).toBe("macos");
  expect(detectPlatform(windows, 0)).toBe("other");
  // iPadOS asks for the desktop site: its agent says Macintosh, and only the touch screen gives it away
  expect(detectPlatform(mac, 5)).toBe("ios");
  expect(detectPlatform("", 0)).toBe("other");
});
