import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { post } from "../api";
import { Icon } from "../components/icons";
import { Field, Panel } from "../components/ui";
import { useApp } from "../store";

export function Account() {
  const { t } = useTranslation();
  const { user, logout, toast } = useApp();
  const [cur, setCur] = useState("");
  const [n1, setN1] = useState("");
  const [n2, setN2] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (n1 !== n2) { toast(t("login.mismatch"), "warn"); return; }
    setBusy(true);
    try {
      await post("/api/auth/password", { current: cur, new: n1 });
      toast(t("acc.changed"));
      setCur(""); setN1(""); setN2("");
    } catch (err) { toast((err as Error).message, "err"); } finally { setBusy(false); }
  };

  return (
    <div className="row c2">
      <Panel title={t("acc.title")}>
        <p>{t("acc.logged_in_as")} <b className="mono">{user}</b></p>
        <p className="note">{t("acc.session_note")}</p>
        <button className="btn" onClick={logout}><Icon name="logout" size={16} />{t("acc.logout")}</button>
      </Panel>
      <Panel title={t("acc.password")}>
        <form className="stack" style={{ gap: 14 }} onSubmit={submit}>
          <input type="text" name="username" autoComplete="username" value={user} readOnly hidden />
          <Field label={t("acc.current")}><input className="inp" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required /></Field>
          <Field label={t("acc.new")} help={t("login.min_length")}><input className="inp" type="password" autoComplete="new-password" minLength={8} value={n1} onChange={(e) => setN1(e.target.value)} required /></Field>
          <Field label={t("login.repeat")}><input className="inp" type="password" autoComplete="new-password" minLength={8} value={n2} onChange={(e) => setN2(e.target.value)} required /></Field>
          <div><button className="btn pri" type="submit" disabled={busy}>{t("acc.change")}</button></div>
        </form>
      </Panel>
    </div>
  );
}
