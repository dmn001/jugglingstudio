/**
 * The AVC codec string for a frame size, frame rate and bitrate request.
 *
 * Mediabunny builds one when none is given, but its level table only checks the macroblocks in
 * one frame and the bitrate, never the macroblock rate. It therefore declares level 4.0 for
 * 1080p60, whose 489,600 macroblocks a second are well past that level's 245,760, and level 5.1
 * where 2160p60 needs 5.2. Chrome overrides the level it is handed and writes the right one
 * into the stream regardless, so nothing looks wrong here, but an encoder that trusts the
 * declaration can refuse the configuration and fail an export outright. Deriving it here keeps
 * the declaration honest; `fullCodecString` is how the writer passes it on.
 *
 * Rows are ITU-T H.264 Table A-1, with the High profile ceiling in the bitrate column, that
 * being the profile the export encodes with. The bitrate is only checked when the caller has
 * one: with no rate to honour, frame size and rate alone pick the level, which is a level that
 * can carry the frame whatever the encoder's rate control then decides to spend.
 */
type AvcLevel = {
  /** The level indication as it appears in the codec string, e.g. 0x2a for level 4.2. */
  level: number;
  maxMacroblocksPerSecond: number;
  maxMacroblocksPerFrame: number;
  /** Bits per second, High profile. */
  maxBitrate: number;
};

const AVC_LEVELS: AvcLevel[] = [
  { level: 0x0a, maxMacroblocksPerSecond: 1_485, maxMacroblocksPerFrame: 99, maxBitrate: 64_000 },
  { level: 0x0b, maxMacroblocksPerSecond: 3_000, maxMacroblocksPerFrame: 396, maxBitrate: 192_000 },
  { level: 0x0c, maxMacroblocksPerSecond: 6_000, maxMacroblocksPerFrame: 396, maxBitrate: 384_000 },
  { level: 0x0d, maxMacroblocksPerSecond: 11_880, maxMacroblocksPerFrame: 396, maxBitrate: 768_000 },
  { level: 0x14, maxMacroblocksPerSecond: 11_880, maxMacroblocksPerFrame: 396, maxBitrate: 2_000_000 },
  { level: 0x15, maxMacroblocksPerSecond: 19_800, maxMacroblocksPerFrame: 792, maxBitrate: 4_000_000 },
  { level: 0x16, maxMacroblocksPerSecond: 20_250, maxMacroblocksPerFrame: 1_620, maxBitrate: 4_000_000 },
  { level: 0x1e, maxMacroblocksPerSecond: 40_500, maxMacroblocksPerFrame: 1_620, maxBitrate: 10_000_000 },
  { level: 0x1f, maxMacroblocksPerSecond: 108_000, maxMacroblocksPerFrame: 3_600, maxBitrate: 14_000_000 },
  { level: 0x20, maxMacroblocksPerSecond: 216_000, maxMacroblocksPerFrame: 5_120, maxBitrate: 20_000_000 },
  { level: 0x28, maxMacroblocksPerSecond: 245_760, maxMacroblocksPerFrame: 8_192, maxBitrate: 20_000_000 },
  { level: 0x29, maxMacroblocksPerSecond: 245_760, maxMacroblocksPerFrame: 8_192, maxBitrate: 50_000_000 },
  { level: 0x2a, maxMacroblocksPerSecond: 522_240, maxMacroblocksPerFrame: 8_704, maxBitrate: 50_000_000 },
  { level: 0x32, maxMacroblocksPerSecond: 589_824, maxMacroblocksPerFrame: 22_080, maxBitrate: 135_000_000 },
  { level: 0x33, maxMacroblocksPerSecond: 983_040, maxMacroblocksPerFrame: 36_864, maxBitrate: 240_000_000 },
  { level: 0x34, maxMacroblocksPerSecond: 2_073_600, maxMacroblocksPerFrame: 36_864, maxBitrate: 240_000_000 },
  { level: 0x3c, maxMacroblocksPerSecond: 4_177_920, maxMacroblocksPerFrame: 139_264, maxBitrate: 240_000_000 },
  { level: 0x3d, maxMacroblocksPerSecond: 8_355_840, maxMacroblocksPerFrame: 139_264, maxBitrate: 480_000_000 },
  { level: 0x3e, maxMacroblocksPerSecond: 16_711_680, maxMacroblocksPerFrame: 139_264, maxBitrate: 800_000_000 },
];

export function avcCodecString(
  width: number,
  height: number,
  frameRate: number,
  bitrate?: number,
): string {
  const macroblocksPerFrame = Math.ceil(width / 16) * Math.ceil(height / 16);
  const macroblocksPerSecond = macroblocksPerFrame * frameRate;
  const level = AVC_LEVELS.find(candidate =>
    macroblocksPerFrame <= candidate.maxMacroblocksPerFrame
    && macroblocksPerSecond <= candidate.maxMacroblocksPerSecond
    && (bitrate === undefined || bitrate <= candidate.maxBitrate),
  ) ?? AVC_LEVELS[AVC_LEVELS.length - 1];
  // High profile (0x64), no constraint flags, then the level: the shape Mediabunny writes.
  return `avc1.6400${level.level.toString(16).padStart(2, "0")}`;
}
