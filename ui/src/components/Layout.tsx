import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, useLocation } from "react-router-dom";
import { useMeters, useMetersConnected } from "../meters";
import { useApp } from "../store";
import { Icon, Logo, type IconName } from "./icons";
import { InfoDialog } from "./InfoDialog";

const ON_AIR: { to: string; key: string; icon: IconName; live?: boolean }[] = [
  { to: "/", key: "dashboard", icon: "dashboard", live: true },
  { to: "/input", key: "input", icon: "input" },
  { to: "/processing", key: "processing", icon: "processing" },
  { to: "/stereo", key: "stereo", icon: "stereo" },
  { to: "/rds", key: "rds", icon: "rds" },
  { to: "/outputs", key: "outputs", icon: "outputs" },
];
const SYSTEM: { to: string; key: string; icon: IconName }[] = [
  { to: "/activity", key: "activity", icon: "activity" },
  { to: "/account", key: "account", icon: "account" },
];

export function LangSwitch() {
  const { i18n } = useTranslation();
  return (
    <div className="lang" role="group" aria-label="Language">
      {["en", "nl"].map((l) => (
        <button key={l} type="button" className={i18n.language === l ? "on" : ""} aria-pressed={i18n.language === l} onClick={() => i18n.changeLanguage(l)}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return <b>{now.toLocaleTimeString("en-GB")}</b>;
}

function OnAir() {
  const { t } = useTranslation();
  const { status, config } = useApp();
  const m = useMeters();
  const main = status?.outputs.find((o) => o.enabled && o.role === "master") ?? status?.outputs.find((o) => o.enabled);
  const audio = !!status?.input.connected && !status.engine.buffering;
  const cls = !main ? "off" : audio && main.running && !main.error ? "" : "idle";
  const label = !main ? t("onair.no_output") : t(`output.name.${main.name}`, { defaultValue: main.name });
  return (
    <div className={`onair ${cls}`}>
      <i></i>
      <div>
        <b>{cls === "" ? "ON AIR" : cls === "idle" ? t("onair.standby") : t("onair.off")}</b>
        <span>{label} · {m ? `${m.deviation_hold_khz.toFixed(1)}` : "–"} / {config?.limits.max_deviation_khz ?? 75} kHz</span>
      </div>
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const loc = useLocation();
  const { info, status } = useApp();
  const wsOk = useMetersConnected();
  const [showInfo, setShowInfo] = useState(false);
  const all = [...ON_AIR, ...SYSTEM];
  const cur = all.find((n) => (n.to === "/" ? loc.pathname === "/" : loc.pathname.startsWith(n.to))) ?? ON_AIR[0];
  const inp = status?.input;
  const micro = status?.outputs.find((o) => o.name === "micrompx");

  useEffect(() => {
    document.title = `${t(`nav.${cur.key}`)} · PILOT`;
  }, [cur.key, t]);

  return (
    <>
      <div className="grid-bg" />
      <div className="app">
        <aside className="side">
          <div className="brand">
            <Logo />
            <div><b>PILOT</b><small>MPX · RDS · DSP</small></div>
          </div>
          <nav className="nav" aria-label={t("nav.menu")}>
            <div className="navgrp">
              <div className="navlbl">{t("nav.on_air")}</div>
              {ON_AIR.map((n) => (
                <NavLink key={n.to} to={n.to} end={n.to === "/"} title={t(`nav.${n.key}`)}>
                  <Icon name={n.icon} /><span className="t">{t(`nav.${n.key}`)}</span>
                  {n.live && wsOk && <span className="pill">LIVE</span>}
                </NavLink>
              ))}
            </div>
            <div className="navgrp">
              <div className="navlbl">{t("nav.system")}</div>
              {SYSTEM.map((n) => (
                <NavLink key={n.to} to={n.to} title={t(`nav.${n.key}`)}>
                  <Icon name={n.icon} /><span className="t">{t(`nav.${n.key}`)}</span>
                </NavLink>
              ))}
            </div>
          </nav>
          <div className="side-foot">
            <OnAir />
            <button className="infobtn" type="button" onClick={() => setShowInfo(true)}>
              <Icon name="info" size={18} /><span className="lbl">{t("info.button")}</span>
              <span className="ver">v{info?.version ?? "…"}</span>
            </button>
          </div>
        </aside>

        <div className="main">
          <header className="top">
            <div>
              <div className="crumb">{cur.key === "activity" || cur.key === "account" ? t("nav.system") : t("nav.on_air")}</div>
              <h1>{t(`nav.${cur.key}`)}</h1>
            </div>
            <div className="chips">
              <span className={`chip ${!inp ? "n" : inp.connected ? "" : "e"}`}>
                <i></i>{t("chips.input")} <b>{inp?.connected ? `${inp.codec.toUpperCase()}${inp.source && inp.source !== "primary" ? " · " + t(`input.source.${inp.source}`, { defaultValue: inp.source }) : ""}` : t("chips.offline")}</b>
              </span>
              {micro?.enabled && (
                <span className={`chip ${micro.error ? "e" : micro.running ? "" : "w"}`}><i></i>MicroMPX <b>{micro.running ? t("chips.running") : t("chips.waiting")}</b></span>
              )}
              <span className={`chip ${info?.channel === "production" ? "" : "w"}`}><i></i>{t("chips.channel")} <b>{info ? t(`channel.${info.channel}`, { defaultValue: info.channel }) : "…"}</b></span>
              {!wsOk && <span className="chip e"><i></i><b>{t("chips.no_connection")}</b></span>}
              <span className="chip"><Clock /></span>
              <LangSwitch />
            </div>
          </header>
          <main className="content">
            <div className="view on" key={loc.pathname}>{children}</div>
          </main>
        </div>
      </div>
      {showInfo && <InfoDialog onClose={() => setShowInfo(false)} />}
    </>
  );
}
