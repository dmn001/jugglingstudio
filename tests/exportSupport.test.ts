import { describe, expect, it } from "vitest";
import {
  encoderSupport,
  videoExportBlockedReason,
  type EncoderSupport,
} from "../src/export/exportSupport";

/** The WebCodecs globals, which node has no more of than an insecure page does. */
const scope = globalThis as unknown as Record<string, unknown>;

/** Runs `body` with the two encoder globals as named, then puts back what was there. */
function withEncoders(video: boolean, audio: boolean, body: () => void): void {
  const videoWas = scope.VideoEncoder;
  const audioWas = scope.AudioEncoder;
  scope.VideoEncoder = video ? class {} : undefined;
  scope.AudioEncoder = audio ? class {} : undefined;
  try {
    body();
  } finally {
    scope.VideoEncoder = videoWas;
    scope.AudioEncoder = audioWas;
  }
}

describe("export support", () => {
  it("sees both encoders where WebCodecs is exposed", () => {
    withEncoders(true, true, () => {
      expect(encoderSupport()).toEqual({ video: true, audio: true });
    });
  });

  it("sees neither of them in an insecure context, which is what node looks like", () => {
    withEncoders(false, false, () => {
      expect(encoderSupport()).toEqual({ video: false, audio: false });
    });
  });

  it("tells the user the address is wrong rather than that the export failed", () => {
    const support: EncoderSupport = { video: false, audio: false };
    const reason = videoExportBlockedReason(support);
    expect(reason).toContain("localhost");
    expect(reason).toContain("HTTPS");
  });

  it("lets a pass start when a video can be encoded but audio cannot", () => {
    // A browser gap rather than a wrong address: the file is written, silent.
    expect(videoExportBlockedReason({ video: true, audio: false })).toBeUndefined();
    expect(videoExportBlockedReason({ video: true, audio: true })).toBeUndefined();
  });
});
