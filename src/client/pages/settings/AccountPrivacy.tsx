import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { MeResponse } from "../../../shared/types";
import { Badge, Button, Field, inputCls, Section, Segmented, Sheet } from "../../components/ui";
import { del, post } from "../../lib/api";
import { invalidate, queryClient } from "../../lib/query";
import { useAssistant } from "../../state/assistant";
import { useSession } from "../../state/session";
import { toast } from "../../state/toast";

export function AccountSettings() {
  const user = useSession((s) => s.user!);
  const apply = useSession((s) => s.apply);
  const logout = useSession((s) => s.logout);
  const [mode, setMode] = useState<"register" | "login">("register");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [delOpen, setDelOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const nav = useNavigate();

  const submit = async () => {
    setBusy(true);
    try {
      const me = await post<MeResponse>(mode === "register" ? "/api/auth/register" : "/api/auth/login", { email, password });
      apply(me);
      queryClient.clear();
      void useAssistant.getState().openConversation(null);
      setPassword("");
      toast(mode === "register" ? "Аккаунт создан. Ваши данные сохранены." : "Вы вошли", "success");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Section title="Статус">
        <div className="flex items-center justify-between py-3">
          <span className="truncate text-[15px]">{user.isGuest ? "Гостевой режим" : user.email}</span>
          {user.isGuest ? <Badge tone="warn">Гость</Badge> : <Badge tone="accent">Аккаунт</Badge>}
        </div>
      </Section>
      {user.isGuest ? (
        <Section title="Сохранить данные" footer="Гостевые данные привязаны к этому браузеру: если очистить данные сайта, они пропадут. Зарегистрируйтесь, чтобы не потерять задачи и память и входить с других устройств. Всё, что уже есть, сохранится в аккаунте.">
          <div className="py-3">
            <Segmented value={mode} onChange={setMode} options={[{ value: "register", label: "Регистрация" }, { value: "login", label: "Вход" }]} />
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <Field label="Email">
              <input className={inputCls} type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            <Field label="Пароль" hint={mode === "register" ? "Минимум 8 символов" : undefined}>
              <input className={inputCls} type="password" autoComplete={mode === "register" ? "new-password" : "current-password"} value={password} minLength={mode === "register" ? 8 : 1} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            <div className="py-3">
              <Button type="submit" variant="primary" full loading={busy}>
                {mode === "register" ? "Создать аккаунт" : "Войти"}
              </Button>
            </div>
          </form>
          {mode === "login" && <p className="pb-3 text-[12px] text-ink-400">При входе текущие гостевые данные останутся в гостевой сессии и не объединятся с аккаунтом.</p>}
        </Section>
      ) : (
        <Section>
          <div className="py-3">
            <Button full onClick={() => void logout().then(() => { queryClient.clear(); nav("/"); })}>
              Выйти
            </Button>
          </div>
        </Section>
      )}
      <Section title="Опасная зона">
        <div className="py-3">
          <Button variant="danger" full onClick={() => setDelOpen(true)}>
            Удалить аккаунт и все данные
          </Button>
        </div>
      </Section>
      <Sheet open={delOpen} onClose={() => setDelOpen(false)} title="Удалить всё?">
        <p className="text-[14px] text-ink-200">Будут безвозвратно удалены задачи, проекты, память, разговоры, файлы и автоматизации. Введите DELETE для подтверждения.</p>
        <input className={`${inputCls} my-3`} value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="DELETE" autoCapitalize="characters" />
        <Button
          variant="danger"
          full
          disabled={confirmText !== "DELETE"}
          onClick={async () => {
            try {
              await del("/api/account", { confirm: "DELETE" });
              queryClient.clear();
              await useAssistant.getState().openConversation(null);
              await useSession.getState().boot();
              setDelOpen(false);
              nav("/onboarding");
            } catch (e) {
              toast((e as Error).message, "error");
            }
          }}
        >
          Удалить навсегда
        </Button>
      </Sheet>
    </>
  );
}

export function PrivacySettings() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      toast(ok, "success");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <Section title="Ваши данные" footer="Данные хранятся на сервере владельца приложения и изолированы от других пользователей. Ключи API и пароли не попадают в журналы.">
        <div className="py-3">
          <a href="/api/export" download className="inline-flex min-h-11 w-full items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.06] text-[15px] text-ink-100">
            Скачать все данные (JSON)
          </a>
        </div>
        <Link to="/activity" className="flex min-h-12 items-center text-[15px] text-accent">
          Журнал действий ассистента
        </Link>
      </Section>
      <Section title="Очистка">
        <div className="space-y-2 py-3">
          <Button
            full
            loading={busy === "conv"}
            onClick={() =>
              void run(
                "conv",
                async () => {
                  await del("/api/conversations");
                  await useAssistant.getState().openConversation(null);
                  invalidate(["conversations", "overview"]);
                },
                "История разговоров удалена",
              )
            }
          >
            Удалить историю разговоров
          </Button>
          <Button full loading={busy === "mem"} onClick={() => void run("mem", async () => { await del("/api/memory"); invalidate(["memory"]); }, "Память очищена")}>
            Очистить память
          </Button>
          <Button full loading={busy === "notif"} onClick={() => void run("notif", async () => { await del("/api/notifications"); invalidate(["notifications"]); }, "Уведомления удалены")}>
            Удалить уведомления
          </Button>
        </div>
      </Section>
    </>
  );
}
