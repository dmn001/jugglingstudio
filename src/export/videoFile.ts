import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
  type StreamTargetChunk,
} from "mediabunny";

import { avcCodecString } from "./avcCodecString";

/**
 * Upper-bound packet counts for `Mp4OutputFormat({ fastStart: "reserve" })`.
 * Mediabunny recommends ~33% headroom on `maximumPacketCount`; the extra bytes
 * become harmless `free` padding in the MP4 header (a few KB in a 500 MB file).
 */
export function reservePacketCounts(expectedFrames: number, frameRate: number): {
  video: number;
  audio: number;
} {
  const safeFrames = Math.max(1, Math.ceil(expectedFrames));
  const safeRate = Math.max(1, frameRate);
  const durationSeconds = safeFrames / safeRate;
  // AAC encodes 1024 samples per frame; sizing for 48 kHz with 1.5x headroom
  // covers 44.1/48 kHz soundtracks plus encoder priming/flush packets.
  const audioPackets = Math.ceil((durationSeconds * 48_000) / 1024);
  return {
    video: Math.max(60, Math.ceil(safeFrames * 1.35)),
    audio: Math.max(128, Math.ceil(audioPackets * 1.5)),
  };
}

export type VideoFileOptions = {
  /** Output resolution in pixels. */
  width: number;
  height: number;
  /** Frames per second; every frame is one `1 / frameRate` long. */
  frameRate: number;
  /**
   * Target bitrate in bits per second. Callers pick this from the resolution, since
   * a qualitative preset sized for 1080p under-serves a 4K frame. Defaults to the
   * library's "high" preset when omitted.
   *
   * It is a request the encoder may under-spend rather than a quality setting: Chrome's H.264
   * encoder runs constant-quality, so the content and the export resolution decide what a file
   * actually carries. See EXPORT_BITS_PER_PIXEL in main.ts for the measurements.
   */
  bitrate?: number;
  /**
   * Stereo audio for the file, already rendered at the routine's own timeline. It is
   * added before the video frames so the muxer has only one unknown-size track left to
   * interleave, which keeps its packet buffering small.
   */
  audio?: AudioBuffer;
  /**
   * The file has a soundtrack that is still being rendered: the audio track is opened now
   * and the sound given later with `addAudio`, before `finish`, so the video frames need not
   * wait for it.
   */
  audioLater?: boolean;
  /**
   * Ask for the graphics card's own encoder. Set it only when `hardwareEncoderAvailable`
   * said the card can encode this size and rate; otherwise the browser picks.
   */
  hardware?: boolean;
  /** AAC bitrate for the audio track. Defaults to 192 kbps, which is fine for YouTube. */
  audioBitrate?: number;
  /**
   * Optional writable stream (such as a `FileSystemWritableFileStream` from
   * `showSaveFilePicker`) to stream the MP4 directly to disk instead of holding the
   * finished file in memory.
   */
  writable?: WritableStream<StreamTargetChunk>;
  /**
   * Expected total video frame count. When streaming to disk, this lets the muxer
   * reserve header space (`fastStart: "reserve"`) so the finished MP4 has its `moov`
   * index at the start of the file without buffering media in RAM.
   */
  expectedFrames?: number;
};

export type VideoFileResult = {
  /** Present when using the in-memory fallback (`BufferTarget`); omitted when streamed to disk. */
  blob?: Blob;
  /** Total size of the written MP4 file in bytes. */
  bytes: number;
};

/**
 * Whether the graphics card's own H.264 encoder can take frames of this size and rate. The
 * browser only says so when it really has one for this configuration, so an export can ask
 * for it by name and say afterwards which encoder it used.
 */
export async function hardwareEncoderAvailable(width: number, height: number, frameRate: number, bitrate?: number): Promise<boolean> {
  if (typeof VideoEncoder === "undefined") return false;
  try {
    const result = await VideoEncoder.isConfigSupported({
      codec: avcCodecString(width, height, frameRate, bitrate),
      width,
      height,
      framerate: frameRate,
      ...(bitrate === undefined ? {} : { bitrate }),
      hardwareAcceleration: "prefer-hardware",
    });
    return result.supported === true;
  } catch {
    return false;
  }
}

/**
 * Writes canvas frames to a single H.264/MP4 file. The caller supplies one frame
 * at a time, so a deterministic render loop decides the timing rather than the
 * browser capturing real time. `addFrame` reads the canvas synchronously, so it
 * must be called in the same task as the render that produced the frame.
 *
 * Capturing the canvas waits for the graphics card to finish drawing it, so that capture -
 * not the encoder, which keeps up - is where a 4K frame's time goes. Handing frames to the
 * encoder without waiting for each was tried, and gained nothing for that reason.
 */
export class VideoFileWriter {
  private readonly bufferTarget?: BufferTarget;
  private readonly output: Output;
  private readonly source: CanvasSource;
  private readonly frameDuration: number;
  private readonly audioSource?: AudioBufferSource;
  private readonly audioBuffer?: AudioBuffer;
  private bytesWritten = 0;
  private closed = false;

  constructor(canvas: HTMLCanvasElement, options: VideoFileOptions) {
    this.frameDuration = 1 / options.frameRate;
    const streaming = options.writable !== undefined;
    const reserve = streaming && options.expectedFrames !== undefined
      ? reservePacketCounts(options.expectedFrames, options.frameRate)
      : undefined;
    const target = options.writable !== undefined
      ? new StreamTarget(options.writable, { chunked: true })
      : (this.bufferTarget = new BufferTarget());
    target.on("write", ({ end }) => {
      if (end > this.bytesWritten) this.bytesWritten = end;
    });
    this.output = new Output({
      format: new Mp4OutputFormat({
        fastStart: streaming ? (reserve ? "reserve" : false) : "in-memory",
      }),
      target,
    });
    this.source = new CanvasSource(canvas, {
      codec: "avc",
      // Derived here rather than left to the library, whose level table ignores the macroblock
      // rate and so under-declares anything above 1080p30. See avcCodecString.ts.
      fullCodecString: avcCodecString(options.width, options.height, options.frameRate, options.bitrate),
      quality: options.bitrate === undefined
        ? new Quality("high")
        // Constant bitrate, because the default is variable and a juggler on a flat
        // backdrop compresses so well that VBR spends a fraction of the target. A
        // bitrate is only ever a request: hardware encoders honour constant mode and land
        // near it, while Chrome's software H.264 encoder picks its own rate and ignores
        // the number entirely (raising the target tenfold produced an identical file).
        : new Quality({ bitrate: options.bitrate, bitrateMode: "constant" }),
      // A key frame every couple of seconds keeps the file seekable.
      keyFrameInterval: 2,
      hardwareAcceleration: options.hardware ? "prefer-hardware" : "no-preference",
    });
    this.output.addVideoTrack(this.source, {
      frameRate: options.frameRate,
      ...(reserve ? { maximumPacketCount: reserve.video } : {}),
    });
    if (options.audio || options.audioLater) {
      this.audioBuffer = options.audio;
      this.audioSource = new AudioBufferSource({
        codec: "aac",
        quality: new Quality({ bitrate: options.audioBitrate ?? 192_000 }),
      });
      this.output.addAudioTrack(this.audioSource, reserve ? { maximumPacketCount: reserve.audio } : undefined);
    }
  }

  async start(): Promise<void> {
    await this.output.start();
    // The whole soundtrack is one known buffer, so it goes in first: the muxer then
    // only has the video frames to interleave against it.
    if (this.audioSource && this.audioBuffer) await this.audioSource.add(this.audioBuffer);
  }

  /**
   * The soundtrack, for a writer opened with `audioLater`, once it has rendered. The whole
   * file is assembled in memory before it is written, so the sound can follow the frames.
   */
  async addAudio(audio: AudioBuffer): Promise<void> {
    if (!this.audioSource) throw new Error("This video file was opened without an audio track.");
    await this.audioSource.add(audio);
  }

  /** Captures the canvas as the frame at `frameIndex`, respecting encoder backpressure. */
  async addFrame(frameIndex: number): Promise<void> {
    await this.source.add(frameIndex * this.frameDuration, this.frameDuration);
  }

  /** Releases the encoder once no more frames will be added. Safe to call twice. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.source.close();
  }

  /** Finalizes the file and returns its size (plus the Blob when using the in-memory target). */
  async finish(): Promise<VideoFileResult> {
    this.close();
    await this.output.finalize();
    if (this.bufferTarget) {
      const buffer = this.bufferTarget.buffer;
      if (!buffer) throw new Error("The video encoder produced no data.");
      const blob = new Blob([buffer], { type: "video/mp4" });
      return { blob, bytes: blob.size };
    }
    if (this.bytesWritten === 0) throw new Error("The video encoder produced no data.");
    return { bytes: this.bytesWritten };
  }

  /** Releases encoder resources after a failure. */
  async cancel(): Promise<void> {
    if (
      this.output.state === "pending" ||
      this.output.state === "started" ||
      this.output.state === "finalizing"
    ) {
      await this.output.cancel();
    }
  }
}
