import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { post } from "../api";
import { Logo } from "../components/icons";
import { LangSwitch } from "../components/Layout";

export function Login({ setup, onDone }: { setup: boolean; onDone: () => void }) {
  const { t } = useTranslation();
  const [username, setUsername] = useState(setup ? "admin" : "");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (setup && password !== repeat) {
      setError(t("login.mismatch"));
      return;
    }
    setBusy(true);
    try {
      await post(setup ? "/api/auth/setup" : "/api/auth/login", { username, password });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="grid-bg" />
      <div className="login">
        <form className="card" onSubmit={submit}>
          <div className="logo">
            <Logo size={64} />
            <b>PILOT</b>
            <span>{setup ? t("login.setup_intro") : t("login.intro")}</span>
          </div>
          <div className="fld">
            <label htmlFor="u">{t("login.username")}</label>
            <input id="u" className="inp" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus={!setup} />
          </div>
          <div className="fld">
            <label htmlFor="p">{t("login.password")}</label>
            <input id="p" className="inp" type="password" autoComplete={setup ? "new-password" : "current-password"} value={password}
              onChange={(e) => setPassword(e.target.value)} required minLength={setup ? 8 : undefined} autoFocus={setup} />
          </div>
          {setup && (
            <div className="fld">
              <label htmlFor="r">{t("login.repeat")}</label>
              <input id="r" className="inp" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} required minLength={8} />
              <span className="help">{t("login.min_length")}</span>
            </div>
          )}
          {error && <div className="err" role="alert" style={{ fontSize: 13 }}>{error}</div>}
          <button className="btn pri" type="submit" disabled={busy}>{setup ? t("login.create") : t("login.submit")}</button>
          <LangSwitch />
        </form>
      </div>
    </>
  );
}
