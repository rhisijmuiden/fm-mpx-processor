import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, useLocation } from "react-router-dom";
import { useMeters, useMetersConnected } from "../meters";
import { usePresets } from "../presets";
import { useHealth, type Health } from "../status";
import { useApp } from "../store";
import { Icon, Logo } from "./icons";
import { InfoDialog } from "./InfoDialog";
import { fmt } from "./ui";

const ON_AIR = [
  { to: "/", key: "dashboard" },
  { to: "/input", key: "input" },
  { to: "/processing", key: "processing" },
  { to: "/stereo", key: "stereo" },
  { to: "/rds", key: "rds" },
  { to: "/outputs", key: "outputs" },
];
const SYSTEM = [
  { to: "/activity", key: "activity" },
  { to: "/account", key: "account" },
];
// Mobile tab bar: the four pages used most, the rest sits behind "More".
const TABS = [
  { to: "/", key: "live", page: "dashboard" },
  { to: "/input", key: "input", page: "input" },
  { to: "/processing", key: "sound", page: "processing" },
  { to: "/rds", key: "rds", page: "rds" },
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

/** Whether the main output is actually carrying audio. */
function useAirState(): "live" | "standby" | "off" {
  const { status } = useApp();
  const main = status?.outputs.find((o) => o.enabled && o.role === "master") ?? status?.outputs.find((o) => o.enabled);
  if (!main) return "off";
  const audio = !!status?.input.connected && !status.engine.buffering;
  return audio && main.running && !main.error ? "live" : "standby";
}

function Hero({ k, state, stateCls, value, unit, frac, peak, limit, grad, lo, note, hi }: {
  k: string; state: string; stateCls: Health; value: string; unit: string; frac: number; peak?: number; limit: number;
  grad: string; lo: string; note: string; hi: string;
}) {
  const pct = (f: number) => `${Math.max(0, Math.min(1, f)) * 100}%`;
  return (
    <div className="hero">
      <div className="hd"><span className="k">{k}</span><span className={`st ${stateCls ? stateCls + "c" : ""}`}>{state}</span></div>
      <div className="v"><b>{value}</b><small>{unit}</small></div>
      <div className="track" role="meter" aria-label={k} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)}>
        <div className="f" style={{ width: pct(frac), background: grad }} />
        {peak !== undefined && <div className="pk" style={{ left: pct(peak) }} />}
        <div className="lim" style={{ left: pct(limit) }} />
      </div>
      <div className="sc"><span>{lo}</span><span>{note}</span><span>{hi}</span></div>
    </div>
  );
}

function Heroes() {
  const { t } = useTranslation();
  const { config: c } = useApp();
  const m = useMeters();
  if (!c) return null;
  const maxDev = c.limits.max_deviation_khz;
  const pwrLim = c.limits.mpx_power_dbr;
  const dev = m?.deviation_hold_khz ?? 0;
  const pwr = m?.mpx_power_dbr ?? -9;
  const st = m?.output_loudness.short_term ?? -70;
  const target = c.processing.agc.target_db;
  const devWarn = !!m && dev > maxDev - 0.2;
  const pwrWarn = !!m && c.limits.mpx_power_enabled && pwr > pwrLim - 0.1;
  return (
    <div className="heroes">
      <Hero k={t("air.deviation")} value={m ? fmt.n(dev, 1) : "–"} unit="kHz" frac={dev / 100} peak={m ? m.deviation_khz / 100 : undefined} limit={maxDev / 100}
        state={!m ? "" : devWarn ? t("dash.at_limit") : t("dash.within")} stateCls={!m ? "" : devWarn ? "warn" : "ok"}
        grad="linear-gradient(90deg,#1BB7D8,#5CE1FF 80%,#FFB547)" lo="0" note={`${t("dash.limit")} ${maxDev}`} hi="100" />
      <Hero k={t("air.mpx_power")} value={m ? fmt.signed(pwr, 2) : "–"} unit="dBr" frac={(pwr + 9) / 15} limit={(pwrLim + 9) / 15}
        state={!m ? "" : !c.limits.mpx_power_enabled ? t("common.off") : pwrWarn ? t("dash.at_limit") : t("dash.within")} stateCls={!m ? "" : pwrWarn ? "warn" : "ok"}
        grad="linear-gradient(90deg,#6B54C8,#9D7BFF 80%,#FFB547)" lo="−9" note={`${t("dash.limit")} ${fmt.signed(pwrLim)}`} hi="+6" />
      <Hero k={t("air.loudness")} value={fmt.lufs(m?.output_loudness.short_term)} unit="LUFS" frac={(st + 30) / 30} limit={(target + 30) / 30}
        state={t("air.target", { v: fmt.n(target, 0) })} stateCls=""
        grad="linear-gradient(90deg,#1BB7D8,#3DFFB0)" lo="−30" note="EBU R128" hi="0" />
    </div>
  );
}

function AirBar({ full }: { full: boolean }) {
  const { t } = useTranslation();
  const { config: c, status, info } = useApp();
  const m = useMeters();
  const wsOk = useMetersConnected();
  const air = useAirState();
  const inp = status?.input;
  const micro = status?.outputs.find((o) => o.name === "micrompx" && o.enabled);
  const ps = c?.rds.enabled ? (m?.rds_ps ?? c.rds.ps) : "";
  const np = inp?.now_playing;
  return (
    <header className="airbar">
      <div className="row1">
        <span className={`onairtag ${air}`}><i />{air === "live" ? "ON AIR" : air === "standby" ? t("onair.standby") : t("onair.off")}</span>
        {ps && <span className="ps">{ps}</span>}
        {full || !c ? (
          <span className="np">{np ? `${t("air.now")}: ${np}` : ""}</span>
        ) : (
          <span className="np mini">
            <span>{t("air.dev_short")} <b>{m ? fmt.n(m.deviation_hold_khz, 1) : "–"}</b> / {c.limits.max_deviation_khz} kHz</span>
            <span>MPX <b>{m ? fmt.signed(m.mpx_power_dbr, 1) : "–"}</b> / {fmt.signed(c.limits.mpx_power_dbr)} dBr</span>
            <span>{t("air.loud_short")} <b>{fmt.lufs(m?.output_loudness.short_term)}</b> LUFS</span>
          </span>
        )}
        <span className="pills">
          <span className={`pillc ${!inp ? "" : !inp.connected ? "crit" : inp.source !== "primary" ? "warn" : "ok"}`}>
            {t("chips.input")} {inp?.connected ? `${inp.codec.toUpperCase()}${inp.source !== "primary" ? " · " + t(`input.source.${inp.source}`, { defaultValue: inp.source }) : " · OK"}` : t("chips.offline")}
          </span>
          {micro && <span className={`pillc ${micro.error ? "crit" : micro.running ? "ok" : "warn"}`}>uMPX · {micro.error ? t("chips.error") : micro.running ? "OK" : t("chips.waiting")}</span>}
          {info && <span className={`pillc ${info.channel === "production" ? "" : "warn"}`}>{t(`channel.${info.channel}`, { defaultValue: info.channel })}</span>}
          {!wsOk && <span className="pillc crit">{t("chips.no_connection")}</span>}
        </span>
        <LangSwitch />
      </div>
      {full && <Heroes />}
    </header>
  );
}

function NavItems({ onPick }: { onPick?: () => void }) {
  const { t } = useTranslation();
  const { pages } = useHealth();
  const { active } = usePresets();
  if (pages.processing && !pages.processing.meta) pages.processing.meta = active ?? t("dash.custom");
  const item = (n: { to: string; key: string }) => (
    <NavLink key={n.to} to={n.to} end={n.to === "/"} onClick={onPick}>
      <span className={`sdot ${pages[n.key]?.dot ?? ""}`} />
      <span className="t">{t(`nav.${n.key}`)}</span>
      {pages[n.key]?.meta && <span className="meta">{pages[n.key].meta}</span>}
    </NavLink>
  );
  return (
    <nav className="nav" aria-label={t("nav.menu")}>
      <div className="navgrp">
        <div className="navlbl">{t("nav.on_air")}</div>
        {ON_AIR.map(item)}
      </div>
      <div className="navgrp">
        <div className="navlbl">{t("nav.system")}</div>
        {SYSTEM.map(item)}
      </div>
    </nav>
  );
}

function InfoButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  const { info } = useApp();
  return (
    <button className="infobtn" type="button" onClick={onClick}>
      <Icon name="info" size={18} /><span className="lbl">{t("info.button")}</span>
      <span className="ver">v{info?.version ?? "…"}</span>
    </button>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const loc = useLocation();
  const { pages } = useHealth();
  const [showInfo, setShowInfo] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const all = [...ON_AIR, ...SYSTEM];
  const cur = all.find((n) => (n.to === "/" ? loc.pathname === "/" : loc.pathname.startsWith(n.to))) ?? ON_AIR[0];
  const isDash = cur.key === "dashboard";
  const tabActive = TABS.some((x) => x.page === cur.key);

  useEffect(() => {
    document.title = `${t(`nav.${cur.key}`)} · PILOT`;
  }, [cur.key, t]);
  useEffect(() => setDrawer(false), [loc.pathname]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer]);

  return (
    <>
      <div className="grid-bg" />
      <div className="app">
        <aside className="side">
          <div className="brand">
            <Logo />
            <div><b>PILOT</b><small>MPX · RDS · DSP</small></div>
          </div>
          <NavItems />
          <div className="side-foot">
            <InfoButton onClick={() => setShowInfo(true)} />
          </div>
        </aside>

        <div className="main">
          <AirBar full={isDash} />
          <main className="content">
            {!isDash && (
              <div className="pagehead">
                <div className="crumb">{cur.key === "activity" || cur.key === "account" ? t("nav.system") : t("nav.on_air")}</div>
                <h1>{t(`nav.${cur.key}`)}</h1>
              </div>
            )}
            <div className="view on" key={loc.pathname}>{children}</div>
          </main>
        </div>
      </div>

      <nav className="tabbar" aria-label={t("nav.menu")}>
        {TABS.map((x) => (
          <NavLink key={x.to} to={x.to} end={x.to === "/"} className={({ isActive }) => (isActive ? "active" : "")}>
            <i className={pages[x.page]?.dot || "ok"} />{t(`nav.tab_${x.key}`)}
          </NavLink>
        ))}
        <button type="button" className={!tabActive ? "active" : ""} aria-expanded={drawer} onClick={() => setDrawer(true)}>
          <i className={pages.outputs?.dot || ""} />{t("nav.tab_more")}
        </button>
      </nav>

      {drawer && (
        <div className="drawer" onClick={() => setDrawer(false)}>
          <div className="in" role="dialog" aria-modal="true" aria-label={t("nav.menu")} onClick={(e) => e.stopPropagation()}>
            <div className="brand"><Logo /><div><b>PILOT</b><small>MPX · RDS · DSP</small></div></div>
            <NavItems onPick={() => setDrawer(false)} />
            <LangSwitch />
            <div className="side-foot">
              <InfoButton onClick={() => { setDrawer(false); setShowInfo(true); }} />
            </div>
          </div>
        </div>
      )}
      {showInfo && <InfoDialog onClose={() => setShowInfo(false)} />}
    </>
  );
}
