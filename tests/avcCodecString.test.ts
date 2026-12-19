import { describe, expect, it } from "vitest";
import { avcCodecString } from "../src/export/avcCodecString";

describe("avcCodecString", () => {
  it("declares the level 1080p60 needs rather than the one its frame size suggests", () => {
    // 8,160 macroblocks a frame fits level 4.0's 8,192, but 60 of those a second is 489,600
    // against that level's 245,760, which is why the string has to be 4.2.
    expect(avcCodecString(1920, 1080, 60, 12_441_600)).toBe("avc1.64002a");
  });

  it("declares level 5.1 for 1440p60 and level 5.2 for 4K60", () => {
    expect(avcCodecString(2560, 1440, 60, 22_118_400)).toBe("avc1.640033");
    expect(avcCodecString(3840, 2160, 60, 49_766_400)).toBe("avc1.640034");
  });

  it("keeps 4K30 on level 5.1, where the macroblock rate still fits", () => {
    // 32,400 macroblocks a frame at 30 a second is 972,000, just inside level 5.1's 983,040.
    expect(avcCodecString(3840, 2160, 30, 24_883_200)).toBe("avc1.640033");
  });

  it("leaves the levels the library already got right alone", () => {
    expect(avcCodecString(1920, 1080, 30, 6_220_800)).toBe("avc1.640028");
  });

  it("raises 720p60 from the library's level 3.1 to 3.2", () => {
    // 3,600 macroblocks a frame fits 3.1, but 216,000 a second is twice its 108,000.
    expect(avcCodecString(1280, 720, 60, 5_529_600)).toBe("avc1.640020");
  });

  it("lets the bitrate column bind when the rate is what a level cannot carry", () => {
    // A 1080p30 frame fits level 4.0, whose ceiling is 20 Mbps, so 40 Mbps needs 4.1.
    expect(avcCodecString(1920, 1080, 30, 40_000_000)).toBe("avc1.640029");
  });

  it("picks the level from frame size and rate when there is no bitrate to honour", () => {
    expect(avcCodecString(1920, 1080, 30)).toBe("avc1.640028");
    expect(avcCodecString(3840, 2160, 60)).toBe("avc1.640034");
  });

  it("reads the same level from a vertical frame and the Short pass's own frame rate", () => {
    expect(avcCodecString(1080, 1920, 59.7333, 12_441_600)).toBe("avc1.64002a");
  });
});
