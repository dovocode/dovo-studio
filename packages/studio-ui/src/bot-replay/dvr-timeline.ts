import type { BotDvrFrame } from '@dovo/protocol'

/** Frames can arrive in batches, out of order or twice. The recording sequence decides. */
export const dvrTimeline = (frames: readonly BotDvrFrame[]) =>
  [...new Map(frames.map((frame) => [frame.seq, frame])).values()].sort((a, b) => a.seq - b.seq)

/** Follow the newest frame until the viewer picks one. A picked frame that expired moves on. */
export function dvrIndex(timeline: readonly BotDvrFrame[], selectedSeq: number | undefined) {
  if (selectedSeq === undefined) return timeline.length - 1
  const index = timeline.findIndex((frame) => frame.seq >= selectedSeq)
  return index < 0 ? timeline.length - 1 : index
}
