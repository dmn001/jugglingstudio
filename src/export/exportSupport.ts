/**
 * What this page can actually encode.
 *
 * WebCodecs, which every frame of an export is encoded with, is only exposed in a secure
 * context. A page opened over plain HTTP from anything but localhost - the address
 * `vite --host` prints as its own "Network" URL, or a build opened from disk - has no
 * encoder at all, and Mediabunny reports that as a raw "AudioEncoder is not available in
 * this environment" error, which reads like a bug in the app rather than the wrong
 * address. An export asks here first, so it can say which of the two is wrong.
 */
export type EncoderSupport = {
  /** Whether a frame can be encoded at all. Without this no export can start. */
  video: boolean;
  /** Whether sound and music can be encoded. A pass without this is written silent. */
  audio: boolean;
};

/** Which of the two WebCodecs encoders this page has. */
export function encoderSupport(): EncoderSupport {
  return {
    video: typeof VideoEncoder !== "undefined",
    audio: typeof AudioEncoder !== "undefined",
  };
}

/**
 * Why a video export cannot start. The address the app was opened at is the whole of the
 * fix, so the message names it rather than reporting that something went wrong.
 */
export const SECURE_CONTEXT_HINT =
  "This page cannot encode video: WebCodecs is only available over HTTPS or on localhost. "
  + "If you opened the app at a network address such as http://192.168.1.5:5173/, open "
  + "http://localhost:5173/ on this machine instead.";

/** The message an export that cannot encode video shows, or undefined when it can. */
export function videoExportBlockedReason(support: EncoderSupport): string | undefined {
  return support.video ? undefined : SECURE_CONTEXT_HINT;
}
