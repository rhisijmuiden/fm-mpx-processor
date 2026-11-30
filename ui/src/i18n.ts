import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./locales/en.json";
import nl from "./locales/nl.json";

const KEY = "pilot.lang";
function initial(): string {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "en" || saved === "nl") return saved;
  } catch {
    /* storage blocked */
  }
  // English is the default; Dutch only when chosen.
  return "en";
}

i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, nl: { translation: nl } },
  lng: initial(),
  fallbackLng: "en",
  interpolation: { escapeValue: false },
});

i18n.on("languageChanged", (l) => {
  document.documentElement.lang = l;
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* ignore */
  }
});
document.documentElement.lang = i18n.language;

export default i18n;
