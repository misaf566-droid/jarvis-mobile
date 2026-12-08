import { ArrowUp, Loader2, Mic, Paperclip, Square, X } from "lucide-react";
import { useRef, useState } from "react";
import type { StoredFile } from "../../shared/types";
import { upload } from "../lib/api";
import { haptic } from "../lib/platform";
import { useAssistant, type Attachment } from "../state/assistant";
import { useSession } from "../state/session";
import { toast } from "../state/toast";
import { voice } from "../voice/engine";
import { AttachmentIcon } from "./ChatParts";
import { cx } from "./ui";

export const ACCEPT = ".pdf,.docx,.txt,.md,.csv,.tsv,.json,.xlsx,image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif";

/** Downscale big photos before upload: saves bandwidth and model tokens. */
export async function prepareImage(file: File, maxSide = 1600): Promise<{ blob: Blob; name: string }> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return { blob: file, name: file.name };
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 1.5 * 1024 * 1024 && file.type !== "image/heic") return { blob: file, name: file.name };
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    if (!blob) return { blob: file, name: file.name };
    return { blob, name: file.name.replace(/\.[^.]+$/, "") + ".jpg" };
  } catch {
    return { blob: file, name: file.name };
  }
}

export async function uploadFile(file: File): Promise<StoredFile & { scanned?: boolean; truncated?: boolean }> {
  const { blob, name } = await prepareImage(file);
  return upload("/api/files", blob, name);
}

export function Composer({ autoFocus = false, placeholder }: { autoFocus?: boolean; placeholder?: string }) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(0);
  const send = useAssistant((s) => s.send);
  const busy = useAssistant((s) => s.busy);
  const stop = useAssistant((s) => s.stop);
  const micOn = useAssistant((s) => s.micOn);
  const startVoice = useAssistant((s) => s.startVoice);
  const stopVoice = useAssistant((s) => s.stopVoice);
  const caps = useSession((s) => s.capabilities);
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const submit = () => {
    if (uploading) return;
    if (!text.trim() && !attachments.length) return;
    voice.unlock();
    void send(text, { attachments });
    setText("");
    setAttachments([]);
    requestAnimationFrame(() => {
      if (taRef.current) taRef.current.style.height = "auto";
    });
  };

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files).slice(0, 5 - attachments.length);
    for (const f of list) {
      if (f.size > (caps?.maxUploadMb ?? 15) * 1024 * 1024) {
        toast(`«${f.name}» больше ${caps?.maxUploadMb ?? 15} МБ`, "error");
        continue;
      }
      setUploading((n) => n + 1);
      try {
        const r = await uploadFile(f);
        setAttachments((a) => [...a, { id: r.id, name: r.name, kind: r.kind }]);
        if (r.scanned) toast("Похоже, это скан без текстового слоя — текст извлечь не удалось.", "error", 6000);
        else if (r.truncated) toast("Файл очень большой — прочитана только часть текста.", "info", 5000);
      } catch (e) {
        toast((e as Error).message, "error");
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (fileRef.current) fileRef.current.value = "";
  };

  const canSend = (text.trim() || attachments.length) && !uploading;

  return (
    <div className="glass rounded-[26px] p-1.5">
      {(attachments.length > 0 || uploading > 0) && (
        <div className="flex flex-wrap gap-1.5 px-1.5 pb-1.5 pt-1">
          {attachments.map((a) => (
            <span key={a.id} className="inline-flex max-w-[60%] items-center gap-1.5 rounded-xl bg-white/[0.07] py-1 pl-2 pr-1 text-[12px] text-ink-100">
              <AttachmentIcon kind={a.kind} />
              <span className="truncate">{a.name}</span>
              <button aria-label="Убрать файл" className="grid h-6 w-6 place-items-center rounded-full active:bg-white/10" onClick={() => setAttachments((x) => x.filter((y) => y.id !== a.id))}>
                <X size={13} />
              </button>
            </span>
          ))}
          {uploading > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.05] px-2.5 py-1 text-[12px] text-ink-300">
              <Loader2 size={13} className="animate-spin" /> Загрузка…
            </span>
          )}
        </div>
      )}
      <div className="flex items-end gap-1">
        <input ref={fileRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => void onFiles(e.target.files)} />
        <button
          aria-label="Прикрепить файл"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-300 active:bg-white/10 disabled:opacity-40"
          onClick={() => fileRef.current?.click()}
          disabled={attachments.length >= 5}
        >
          <Paperclip size={20} />
        </button>
        <textarea
          ref={taRef}
          value={text}
          autoFocus={autoFocus}
          rows={1}
          placeholder={placeholder ?? "Напишите или скажите…"}
          enterKeyHint="send"
          onChange={(e) => {
            setText(e.target.value);
            e.target.style.height = "auto";
            e.target.style.height = `${Math.min(140, e.target.scrollHeight)}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(hover: hover)").matches) {
              e.preventDefault();
              submit();
            }
          }}
          className="max-h-[140px] min-h-11 flex-1 resize-none bg-transparent py-2.5 text-[16px] leading-6 text-white outline-none placeholder:text-ink-400"
          data-testid="composer-input"
        />
        {busy && !canSend ? (
          <button aria-label="Остановить" onClick={stop} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10 text-white active:scale-95">
            <Square size={16} fill="currentColor" />
          </button>
        ) : canSend ? (
          <button aria-label="Отправить" onClick={submit} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-ink-950 active:scale-95" data-testid="send">
            <ArrowUp size={21} strokeWidth={2.5} />
          </button>
        ) : (
          <button
            aria-label={micOn ? "Остановить запись" : "Говорить"}
            onClick={() => {
              haptic("medium");
              if (micOn) return stopVoice();
              voice.unlock();
              void startVoice();
            }}
            className={cx("grid h-11 w-11 shrink-0 place-items-center rounded-full active:scale-95", micOn ? "bg-red-500 text-white" : "bg-accent-soft text-accent")}
          >
            {micOn ? <Square size={16} fill="currentColor" /> : <Mic size={20} />}
          </button>
        )}
      </div>
    </div>
  );
}
