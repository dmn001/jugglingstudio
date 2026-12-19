import { describe, expect, it } from "vitest";
import { encodeWav } from "../src/export/wavFile";

describe("soundtrack WAV file", () => {
  it("writes a 16-bit stereo PCM file with interleaved, clamped samples", () => {
    const left = new Float32Array([0, 1, -1, 2]);
    const right = new Float32Array([0.5, -0.5, 0, -2]);
    const view = new DataView(encodeWav([left, right], 48000));
    const text = (offset: number) => String.fromCharCode(...[0, 1, 2, 3].map(i => view.getUint8(offset + i)));
    expect([text(0), text(8), text(12), text(36)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint32(40, true)).toBe(16);
    expect(view.byteLength).toBe(44 + 16);
    const samples = Array.from({ length: 8 }, (_, i) => view.getInt16(44 + i * 2, true));
    expect(samples).toEqual([0, 16384, 32767, -16384, -32768, 0, 32767, -32768]);
  });
});
