// Turning streamed assistant text into speakable chunks.

/** Remove markdown and things that sound bad when read aloud. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\((?:https?:)?[^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, "$1")
    .replace(/[|>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Accumulates streamed text and emits sentence-sized chunks as soon as they are
 * complete. The first chunk is allowed to be short so speech starts quickly.
 */
export class SentenceChunker {
  private buf = "";
  private emitted = 0;

  constructor(private onChunk: (text: string) => void) {}

  push(delta: string) {
    this.buf += delta;
    this.drain(false);
  }

  end() {
    this.drain(true);
  }

  private drain(final: boolean) {
    while (true) {
      const min = this.emitted === 0 ? 10 : 60;
      const max = 260;
      const re = /([.!?…]+["»”)]*\s+|\n{1,}|[:;]\s*\n)/g;
      let cut = -1;
      let m: RegExpExecArray | null;
      while ((m = re.exec(this.buf))) {
        const end = m.index + m[0].length;
        if (end >= min) {
          cut = end;
          break;
        }
      }
      if (cut < 0 && this.buf.length > max) {
        // Very long sentence: break on a comma or space so speech does not stall.
        const slice = this.buf.slice(0, max);
        const at = Math.max(slice.lastIndexOf(", "), slice.lastIndexOf(" "));
        cut = at > 40 ? at + 1 : max;
      }
      if (cut < 0) break;
      this.emit(this.buf.slice(0, cut));
      this.buf = this.buf.slice(cut);
    }
    if (final && this.buf.trim()) {
      this.emit(this.buf);
      this.buf = "";
    }
  }

  private emit(raw: string) {
    const t = speakable(raw);
    if (t.length < 2 || !/[\p{L}\p{N}]/u.test(t)) return;
    this.emitted++;
    this.onChunk(t);
  }
}
