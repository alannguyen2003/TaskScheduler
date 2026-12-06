import { describe, expect, it } from "vitest";
import { mediaTypeFor } from "./media-types.js";

// 004 T026: FILE_READ's mimeType comes from the extension only (data-model §1.3).

describe("mediaTypeFor", () => {
  it.each([
    ["notes.txt", "text/plain"],
    ["server.log", "text/plain"],
    ["README.md", "text/markdown"],
    ["orders.csv", "text/csv"],
    ["data.json", "application/json"],
    ["feed.xml", "application/xml"],
    ["page.html", "text/html"],
    ["report.pdf", "application/pdf"],
    ["logo.png", "image/png"],
    ["photo.jpg", "image/jpeg"],
    ["photo.jpeg", "image/jpeg"],
  ])("%s → %s", (name, expected) => {
    expect(mediaTypeFor(name)).toBe(expected);
  });

  it("ignores the extension's case", () => {
    expect(mediaTypeFor("REPORT.CSV")).toBe("text/csv");
    expect(mediaTypeFor("Photo.JpEg")).toBe("image/jpeg");
  });

  it("uses only the last segment of a nested path, with either separator", () => {
    expect(mediaTypeFor("reports/2026/daily.csv")).toBe("text/csv");
    expect(mediaTypeFor("archive.d/notes")).toBe("application/octet-stream");
    expect(mediaTypeFor("reports\\daily.json")).toBe("application/json");
  });

  it.each(["Makefile", "archive.tar.gz", "image.webp", ".txt", "trailing."])(
    "%s → application/octet-stream",
    (name) => {
      expect(mediaTypeFor(name)).toBe("application/octet-stream");
    },
  );

  it("uses the last extension of a multi-dot name", () => {
    expect(mediaTypeFor("backup.2026.csv")).toBe("text/csv");
  });
});
