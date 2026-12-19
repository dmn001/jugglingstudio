import { describe, expect, it } from "vitest";
import {
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  type StreamTargetChunk,
} from "mediabunny";

import { reservePacketCounts } from "../src/export/videoFile";

describe("reservePacketCounts", () => {
  it("gives at least 33% headroom on video frames and scales audio packets with duration", () => {
    const counts = reservePacketCounts(3600, 60); // 60 seconds at 60 fps
    expect(counts.video).toBeGreaterThanOrEqual(Math.ceil(3600 * 1.33));
    // 60 s at 48 kHz / 1024 samples per AAC frame ~= 2813 packets
    expect(counts.audio).toBeGreaterThanOrEqual(Math.ceil(2813 * 1.33));
  });

  it("clamps very short or degenerate inputs to safe positive floors", () => {
    const counts = reservePacketCounts(0, 60);
    expect(counts.video).toBeGreaterThanOrEqual(60);
    expect(counts.audio).toBeGreaterThanOrEqual(128);
  });

  it("works with mediabunny StreamTarget + fastStart 'reserve' and places moov before mdat", async () => {
    const chunks: StreamTargetChunk[] = [];
    let maxEnd = 0;
    const writable = new WritableStream<StreamTargetChunk>({
      write(chunk) {
        chunks.push({
          type: chunk.type,
          position: chunk.position,
          data: new Uint8Array(chunk.data),
        });
        maxEnd = Math.max(maxEnd, chunk.position + chunk.data.byteLength);
      },
    });

    const reserve = reservePacketCounts(10, 30);
    const target = new StreamTarget(writable, { chunked: true });
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: "reserve" }),
      target,
    });
    const video = new EncodedVideoPacketSource("avc");
    output.addVideoTrack(video, { frameRate: 30, maximumPacketCount: reserve.video });
    await output.start();

    // Minimal valid AVCC description (avcC box payload) + 3 synthetic keyframes
    const avcC = new Uint8Array([1, 0x42, 0x00, 0x1e, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x42, 0x00, 0x1e, 0x01, 0x00, 0x02, 0x68, 0xce]);
    for (let i = 0; i < 3; i++) {
      await video.add(
        new EncodedPacket(new Uint8Array([0, 0, 0, 2, 0x65, 0x88]), "key", i / 30, 1 / 30),
        i === 0 ? { decoderConfig: { codec: "avc1.42001e", codedWidth: 64, codedHeight: 64, description: avcC } } : undefined,
      );
    }
    video.close();
    await output.finalize();

    // Reassemble the random-access StreamTarget writes into the final file bytes.
    const file = new Uint8Array(maxEnd);
    for (const chunk of chunks) {
      file.set(chunk.data, chunk.position);
    }
    const text = new TextDecoder("latin1").decode(file);
    const moovIndex = text.indexOf("moov");
    const mdatIndex = text.indexOf("mdat");
    expect(moovIndex).toBeGreaterThan(0);
    expect(mdatIndex).toBeGreaterThan(0);
    expect(moovIndex).toBeLessThan(mdatIndex);
  });
});
