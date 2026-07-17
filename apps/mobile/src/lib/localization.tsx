import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { translateAppStrings } from "./api";
import { ZH_HANS_STATIC_TRANSLATIONS } from "./staticTranslations.zh-Hans";
import { APP_TRANSLATION_SOURCES } from "./translationSources";

export const SUPPORTED_LANGUAGES = [
  { code: "en", englishName: "English", nativeName: "English" },
  { code: "es", englishName: "Spanish", nativeName: "Español" },
  { code: "fr", englishName: "French", nativeName: "Français" },
  { code: "pt", englishName: "Portuguese", nativeName: "Português" },
  { code: "de", englishName: "German", nativeName: "Deutsch" },
  { code: "zh-Hans", englishName: "Chinese (Simplified)", nativeName: "简体中文" },
  { code: "zh-Hant", englishName: "Chinese (Traditional)", nativeName: "繁體中文" },
  { code: "ja", englishName: "Japanese", nativeName: "日本語" },
  { code: "ko", englishName: "Korean", nativeName: "한국어" },
  { code: "hi", englishName: "Hindi", nativeName: "हिन्दी" },
  { code: "ar", englishName: "Arabic", nativeName: "العربية" },
  { code: "bn", englishName: "Bengali", nativeName: "বাংলা" },
  { code: "ru", englishName: "Russian", nativeName: "Русский" },
  { code: "it", englishName: "Italian", nativeName: "Italiano" },
  { code: "nl", englishName: "Dutch", nativeName: "Nederlands" },
  { code: "sv", englishName: "Swedish", nativeName: "Svenska" },
  { code: "no", englishName: "Norwegian", nativeName: "Norsk" },
  { code: "da", englishName: "Danish", nativeName: "Dansk" },
  { code: "fi", englishName: "Finnish", nativeName: "Suomi" },
  { code: "pl", englishName: "Polish", nativeName: "Polski" },
  { code: "tr", englishName: "Turkish", nativeName: "Türkçe" },
  { code: "vi", englishName: "Vietnamese", nativeName: "Tiếng Việt" },
  { code: "th", englishName: "Thai", nativeName: "ไทย" },
  { code: "id", englishName: "Indonesian", nativeName: "Bahasa Indonesia" },
  { code: "ms", englishName: "Malay", nativeName: "Bahasa Melayu" },
  { code: "tl", englishName: "Filipino", nativeName: "Filipino" },
  { code: "uk", englishName: "Ukrainian", nativeName: "Українська" },
  { code: "el", englishName: "Greek", nativeName: "Ελληνικά" },
  { code: "he", englishName: "Hebrew", nativeName: "עברית" },
  { code: "fa", englishName: "Persian", nativeName: "فارسی" },
  { code: "ur", englishName: "Urdu", nativeName: "اردو" },
  { code: "ta", englishName: "Tamil", nativeName: "தமிழ்" },
  { code: "te", englishName: "Telugu", nativeName: "తెలుగు" },
  { code: "mr", englishName: "Marathi", nativeName: "मराठी" },
  { code: "gu", englishName: "Gujarati", nativeName: "ગુજરાતી" },
  { code: "pa", englishName: "Punjabi", nativeName: "ਪੰਜਾਬੀ" },
  { code: "ro", englishName: "Romanian", nativeName: "Română" },
  { code: "cs", englishName: "Czech", nativeName: "Čeština" },
  { code: "hu", englishName: "Hungarian", nativeName: "Magyar" },
  { code: "sk", englishName: "Slovak", nativeName: "Slovenčina" },
  { code: "hr", englishName: "Croatian", nativeName: "Hrvatski" },
  { code: "sr", englishName: "Serbian", nativeName: "Srpski" },
  { code: "bg", englishName: "Bulgarian", nativeName: "Български" },
  { code: "ca", englishName: "Catalan", nativeName: "Català" },
  { code: "sw", englishName: "Swahili", nativeName: "Kiswahili" },
  { code: "am", englishName: "Amharic", nativeName: "አማርኛ" },
] as const;

export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number]["code"];

const APP_LANGUAGE_KEY = "fitfo.appLanguage";
const TRANSLATION_CACHE_PREFIX = "fitfo.translationCache.v4.";
const TRANSLATION_BATCH_SIZE = 24;
const PRELOAD_TRANSLATION_BATCH_SIZE = 60;
const TRANSLATION_DEBOUNCE_MS = 90;
const TRANSLATION_RETRY_COOLDOWN_MS = 30_000;
const MAX_CLIENT_TRANSLATION_CHARS = 800;

const SKIP_EXACT = new Set([
  "Fitfo",
  "fitfo",
  "fit",
  "fo",
  "TikTok",
  "Instagram",
  "Apple",
  "SMS",
  "URL",
  "AI",
  "PR",
  "RIR",
  "AMRAP",
  "lb",
  "lbs",
  "kg",
  "cm",
  "ft",
  "in",
]);

interface LocalizationContextValue {
  cacheVersion: number;
  isLanguageReady: boolean;
  isLanguageUpdating: boolean;
  language: LanguageCode;
  preloadTranslations: (
    strings: readonly string[],
    targetLanguage?: string,
  ) => Promise<boolean>;
  setLanguage: (language: string) => Promise<void>;
  /** Pure lookup — safe to call during render. */
  translateString: (source: string) => string;
  /** Queue a missing translation fetch — call from effects, not render. */
  queueTranslation: (source: string) => void;
}

const defaultLocalization: LocalizationContextValue = {
  cacheVersion: 0,
  isLanguageReady: true,
  isLanguageUpdating: false,
  language: "en",
  preloadTranslations: async () => true,
  setLanguage: async () => undefined,
  translateString: (source) => source,
  queueTranslation: () => undefined,
};

const LocalizationContext =
  createContext<LocalizationContextValue>(defaultLocalization);

function cacheKey(language: LanguageCode): string {
  return `${TRANSLATION_CACHE_PREFIX}${language}`;
}

export function normalizeLanguageCode(value?: string | null): LanguageCode {
  const normalized = (value || "").trim();
  const exact = SUPPORTED_LANGUAGES.find((language) => language.code === normalized);
  if (exact) {
    return exact.code;
  }
  const primary = normalized.split("-")[0]?.toLowerCase();
  const primaryMatch = SUPPORTED_LANGUAGES.find(
    (language) => language.code.toLowerCase() === primary,
  );
  return primaryMatch?.code ?? "en";
}

export function getLanguageName(code: string): string {
  return (
    SUPPORTED_LANGUAGES.find((language) => language.code === code)?.englishName ??
    code
  );
}

export async function getStoredAppLanguage(): Promise<LanguageCode | null> {
  const stored = await AsyncStorage.getItem(APP_LANGUAGE_KEY);
  return stored ? normalizeLanguageCode(stored) : null;
}

export async function storeAppLanguage(language: string): Promise<void> {
  await AsyncStorage.setItem(APP_LANGUAGE_KEY, normalizeLanguageCode(language));
}

function safeParseCache(raw: string | null): Record<string, string> {
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const cache: Record<string, string> = {};
    for (const [source, translated] of Object.entries(parsed)) {
      if (typeof translated === "string") {
        cache[source] = translated;
      }
    }
    return cache;
  } catch {
    return {};
  }
}

function hasLetter(value: string): boolean {
  return /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u097F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/.test(
    value,
  );
}

function shouldTranslate(value: string): boolean {
  const source = value.trim();
  if (
    source.length <= 1 ||
    source.length > MAX_CLIENT_TRANSLATION_CHARS ||
    SKIP_EXACT.has(source)
  ) {
    return false;
  }
  if (!hasLetter(source)) {
    return false;
  }
  if (/^https?:\/\//i.test(source) || source.includes("@")) {
    return false;
  }
  if (/^[\w.-]+\.[A-Za-z]{2,}(\/\S*)?$/.test(source)) {
    return false;
  }
  if (/^[a-z0-9]+(?:[_-][a-z0-9]+)+$/i.test(source)) {
    return false;
  }
  return true;
}

const BUILT_IN_TRANSLATIONS: Partial<
  Record<LanguageCode, Record<string, string>>
> = {
  nl: {
    "3-20 characters, letters / numbers / underscores.": "3-20 tekens, letters / cijfers / underscores.",
    "A coach that reads your body.": "Een coach die je lichaam leest.",
    "App language": "App-taal",
    "Settings": "Instellingen",
    "Language": "Taal",
    "Need help?": "Hulp nodig?",
    "Fitness profile": "Fitnessprofiel",
    "Suggest features": "Functies voorstellen",
    "Log out": "Uitloggen",
    "Delete account": "Account verwijderen",
    "Already taken. Try a different handle.": "Al bezet. Probeer een andere gebruikersnaam.",
    "Available.": "Beschikbaar.",
    "Birthday": "Verjaardag",
    "Build strength": "Kracht opbouwen",
    "By continuing you agree to the Terms and Privacy Policy.": "Door verder te gaan ga je akkoord met de voorwaarden en het privacybeleid.",
    "Cannot start or end with an underscore.": "Kan niet beginnen of eindigen met een underscore.",
    "Checking availability…": "Beschikbaarheid controleren…",
    "Choose your language.": "Kies je taal.",
    "Choose your look": "Kies je uiterlijk",
    "Continue": "Doorgaan",
    "Copy link": "Link kopiëren",
    "Couldn't verify right now. We'll confirm at sign-up.": "Kan nu niet verifiëren. We controleren het bij het aanmelden.",
    "Current session": "Huidige sessie",
    "Dark mode": "Donkere modus",
    "Day": "Dag",
    "Enter a username.": "Voer een gebruikersnaam in.",
    "Explore": "Ontdekken",
    "Feet": "Voet",
    "Female": "Vrouw",
    "Fitfo will keep using this language across the app.": "Fitfo blijft deze taal in de hele app gebruiken.",
    "Follow coach notes": "Volg coachnotities",
    "Following": "Volgend",
    "For You": "Voor jou",
    "Friends": "Vrienden",
    "Full Name": "Volledige naam",
    "Gain muscle": "Spiermassa opbouwen",
    "Get started": "Aan de slag",
    "He / him": "Hij / hem",
    "Height": "Lengte",
    "Height and weight": "Lengte en gewicht",
    "Hybrid athlete training": "Hybride atleettraining",
    "Imported": "Geïmporteerd",
    "Importing to Fitfo": "Importeren naar Fitfo",
    "Improve cardio": "Conditie verbeteren",
    "Inbox": "Inbox",
    "Inches": "Inches",
    "Kilograms and meters": "Kilogrammen en meters",
    "Log in": "Inloggen",
    "Log In": "Inloggen",
    "Lose body fat": "Lichaamsvet verliezen",
    "Male": "Man",
    "Metric": "Metrisch",
    "Metric units": "Metrische eenheden",
    "Month": "Maand",
    "Multi-month programs. Scheduled.": "Programma's van meerdere maanden. Ingepland.",
    "Only letters, numbers, and underscores allowed.": "Alleen letters, cijfers en underscores toegestaan.",
    "Open chat. The coach already sees what's ready, what's still recovering, and what to hit next.": "Open de chat. De coach ziet al wat klaar is, wat nog herstelt en wat je hierna moet trainen.",
    "Phone Number": "Telefoonnummer",
    "Pick all that fit. Fitfo will bias your setup around these goals.": "Kies alles wat past. Fitfo stemt je instellingen af op deze doelen.",
    "Pick your username.": "Kies je gebruikersnaam.",
    "Pounds and feet / inches": "Ponden en voet / inches",
    "Privacy Policy & Terms": "Privacybeleid en voorwaarden",
    "Preparing language...": "Taal voorbereiden...",
    "Preparing your language...": "Je taal voorbereiden...",
    "Could not prepare this language. Check your connection and try again.": "Kan deze taal niet voorbereiden. Controleer je verbinding en probeer opnieuw.",
    "Reading caption, frames, and exercises...": "Bijschrift, beelden en oefeningen lezen...",
    "Save a workout video.": "Bewaar een workoutvideo.",
    "Send to": "Versturen naar",
    "Sending Code": "Code verzenden",
    "She / her": "Zij / haar",
    "Sign Up": "Aanmelden",
    "Start like you would in TikTok.": "Begin zoals je in TikTok zou doen.",
    "Stay consistent": "Consistent blijven",
    "Take it for a spin.": "Probeer het uit.",
    "Tap Fitfo to import this workout.": "Tik op Fitfo om deze workout te importeren.",
    "Tap Share": "Tik op Delen",
    "Tap Share, choose Fitfo, and watch the workout appear.": "Tik op Delen, kies Fitfo en zie de workout verschijnen.",
    "This gives progress charts a baseline. You can edit it any time.": "Dit geeft je voortgangsgrafieken een startpunt. Je kunt dit altijd aanpassen.",
    "This handle is unique to you. We'll lock it in when you sign up.": "Deze gebruikersnaam is uniek voor jou. We leggen hem vast wanneer je je aanmeldt.",
    "Time elapsed": "Verstreken tijd",
    "Try again": "Opnieuw proberen",
    "Train it tomorrow.": "Train het morgen.",
    "Try it again": "Nog eens proberen",
    "Turn on dark mode for a dimmer canvas, or leave it off for light mode.": "Zet donkere modus aan voor een rustiger scherm, of laat hem uit voor lichte modus.",
    "Units": "Eenheden",
    "Used for creator-style previews and personalization.": "Gebruikt voor previews in creator-stijl en personalisatie.",
    "Username is too long.": "Gebruikersnaam is te lang.",
    "Username is too short.": "Gebruikersnaam is te kort.",
    "View original reel": "Originele reel bekijken",
    "We'll use this for age-based defaults.": "We gebruiken dit voor leeftijdsgebonden standaardinstellingen.",
    "Weight": "Gewicht",
    "What drives you?": "Wat motiveert je?",
    "What's your sex?": "Wat is je geslacht?",
    "When's your birthday?": "Wanneer ben je jarig?",
    "Works with TikTok and Instagram.": "Werkt met TikTok en Instagram.",
    "Year": "Jaar",
    "Your age": "Je leeftijd",
    "or": "of",
  },
  fr: {
    "3-20 characters, letters / numbers / underscores.": "3 à 20 caractères, lettres / chiffres / traits de soulignement.",
    "A coach that reads your body.": "Un coach qui comprend ton corps.",
    "App language": "Langue de l'app",
    "Settings": "Réglages",
    "Language": "Langue",
    "Need help?": "Besoin d'aide ?",
    "Fitness profile": "Profil fitness",
    "Suggest features": "Suggérer des fonctionnalités",
    "Log out": "Se déconnecter",
    "Delete account": "Supprimer le compte",
    "Available.": "Disponible.",
    "Birthday": "Date de naissance",
    "Build strength": "Gagner en force",
    "By continuing you agree to the Terms and Privacy Policy.": "En continuant, tu acceptes les conditions et la politique de confidentialité.",
    "Cannot start or end with an underscore.": "Ne peut pas commencer ou finir par un trait de soulignement.",
    "Checking availability…": "Vérification de la disponibilité…",
    "Choose your language.": "Choisis ta langue.",
    "Choose your look": "Choisis ton apparence",
    "Continue": "Continuer",
    "Copy link": "Copier le lien",
    "Couldn't verify right now. We'll confirm at sign-up.": "Impossible de vérifier maintenant. Nous confirmerons à l'inscription.",
    "Current session": "Séance en cours",
    "Dark mode": "Mode sombre",
    "Day": "Jour",
    "Enter a username.": "Entre un nom d'utilisateur.",
    "Explore": "Explorer",
    "Feet": "Pieds",
    "Female": "Femme",
    "Fitfo will keep using this language across the app.": "Fitfo continuera d'utiliser cette langue dans toute l'app.",
    "Follow coach notes": "Suis les notes du coach",
    "Following": "Abonnements",
    "For You": "Pour toi",
    "Friends": "Amis",
    "Full Name": "Nom complet",
    "Gain muscle": "Prendre du muscle",
    "Get started": "Commencer",
    "He / him": "Il / lui",
    "Height": "Taille",
    "Height and weight": "Taille et poids",
    "Hybrid athlete training": "Entraînement d'athlète hybride",
    "Imported": "Importé",
    "Importing to Fitfo": "Importation dans Fitfo",
    "Improve cardio": "Améliorer le cardio",
    "Inbox": "Boîte de réception",
    "Inches": "Pouces",
    "Kilograms and meters": "Kilogrammes et mètres",
    "Log in": "Se connecter",
    "Log In": "Connexion",
    "Lose body fat": "Perdre de la graisse",
    "Male": "Homme",
    "Metric": "Métrique",
    "Metric units": "Unités métriques",
    "Month": "Mois",
    "Multi-month programs. Scheduled.": "Programmes sur plusieurs mois. Planifiés.",
    "Only letters, numbers, and underscores allowed.": "Lettres, chiffres et traits de soulignement uniquement.",
    "Open chat. The coach already sees what's ready, what's still recovering, and what to hit next.": "Ouvre le chat. Le coach voit déjà ce qui est prêt, ce qui récupère encore et quoi travailler ensuite.",
    "Phone Number": "Numéro de téléphone",
    "Pick all that fit. Fitfo will bias your setup around these goals.": "Choisis tout ce qui correspond. Fitfo adaptera ta configuration à ces objectifs.",
    "Pick your username.": "Choisis ton nom d'utilisateur.",
    "Pounds and feet / inches": "Livres et pieds / pouces",
    "Privacy Policy & Terms": "Politique de confidentialité et conditions",
    "Preparing language...": "Préparation de la langue...",
    "Preparing your language...": "Préparation de ta langue...",
    "Could not prepare this language. Check your connection and try again.": "Impossible de préparer cette langue. Vérifie ta connexion et réessaie.",
    "Reading caption, frames, and exercises...": "Lecture de la légende, des images et des exercices...",
    "Save a workout video.": "Enregistre une vidéo d'entraînement.",
    "Send to": "Envoyer à",
    "Sending Code": "Envoi du code",
    "She / her": "Elle",
    "Sign Up": "S'inscrire",
    "Start like you would in TikTok.": "Commence comme tu le ferais dans TikTok.",
    "Stay consistent": "Rester régulier",
    "Take it for a spin.": "Essaie-le.",
    "Tap Fitfo to import this workout.": "Touche Fitfo pour importer cet entraînement.",
    "Tap Share": "Touche Partager",
    "Tap Share, choose Fitfo, and watch the workout appear.": "Touche Partager, choisis Fitfo et regarde l'entraînement apparaître.",
    "This gives progress charts a baseline. You can edit it any time.": "Cela donne une base à tes graphiques de progression. Tu peux la modifier à tout moment.",
    "This handle is unique to you. We'll lock it in when you sign up.": "Cet identifiant est unique. Nous le réserverons à l'inscription.",
    "Time elapsed": "Temps écoulé",
    "Try again": "Réessayer",
    "Train it tomorrow.": "Entraîne-toi avec demain.",
    "Try it again": "Réessayer",
    "Turn on dark mode for a dimmer canvas, or leave it off for light mode.": "Active le mode sombre pour une interface plus douce, ou garde le mode clair.",
    "Units": "Unités",
    "Used for creator-style previews and personalization.": "Utilisé pour les aperçus façon créateur et la personnalisation.",
    "Username is too long.": "Nom d'utilisateur trop long.",
    "Username is too short.": "Nom d'utilisateur trop court.",
    "View original reel": "Voir la reel originale",
    "We'll use this for age-based defaults.": "Nous l'utiliserons pour les réglages par défaut liés à l'âge.",
    "Weight": "Poids",
    "What drives you?": "Qu'est-ce qui te motive ?",
    "What's your sex?": "Quel est ton sexe ?",
    "When's your birthday?": "Quelle est ta date de naissance ?",
    "Works with TikTok and Instagram.": "Fonctionne avec TikTok et Instagram.",
    "Year": "Année",
    "Your age": "Ton âge",
    "or": "ou",
  },
  de: {
    "Choose your language.": "Wähle deine Sprache.",
    "Fitfo will keep using this language across the app.": "Fitfo verwendet diese Sprache in der gesamten App.",
    "App language": "App-Sprache",
    "Settings": "Einstellungen",
    "Language": "Sprache",
    "Dark mode": "Dunkler Modus",
    "Need help?": "Brauchst du Hilfe?",
    "Fitness profile": "Fitnessprofil",
    "Suggest features": "Funktionen vorschlagen",
    "Log out": "Abmelden",
    "Delete account": "Konto löschen",
    "Continue": "Weiter",
    "When's your birthday?": "Wann hast du Geburtstag?",
    "We'll use this for age-based defaults.": "Wir nutzen das für altersbasierte Voreinstellungen.",
    "Birthday": "Geburtstag",
    "Month": "Monat",
    "Day": "Tag",
    "Year": "Jahr",
    "Your age": "Dein Alter",
    "What's your sex?": "Was ist dein Geschlecht?",
    "Male": "Männlich",
    "Female": "Weiblich",
    "What drives you?": "Was motiviert dich?",
    "Height and weight": "Größe und Gewicht",
    "Weight": "Gewicht",
    "Height": "Größe",
    "Pick your username.": "Wähle deinen Benutzernamen.",
    "Take it for a spin.": "Probier es aus.",
    "Get started": "Loslegen",
    "Log in": "Einloggen",
    "Preparing language...": "Sprache wird vorbereitet...",
    "Preparing your language...": "Deine Sprache wird vorbereitet...",
    "Could not prepare this language. Check your connection and try again.": "Diese Sprache konnte nicht vorbereitet werden. Prüfe deine Verbindung und versuche es erneut.",
    "Try again": "Erneut versuchen",
  },
  es: {
    "Choose your language.": "Elige tu idioma.",
    "Fitfo will keep using this language across the app.": "Fitfo seguirá usando este idioma en toda la app.",
    "App language": "Idioma de la app",
    "Settings": "Ajustes",
    "Language": "Idioma",
    "Dark mode": "Modo oscuro",
    "Need help?": "¿Necesitas ayuda?",
    "Fitness profile": "Perfil fitness",
    "Suggest features": "Sugerir funciones",
    "Log out": "Cerrar sesión",
    "Delete account": "Eliminar cuenta",
    "Continue": "Continuar",
    "When's your birthday?": "¿Cuándo es tu cumpleaños?",
    "We'll use this for age-based defaults.": "Lo usaremos para valores predeterminados según la edad.",
    "Birthday": "Cumpleaños",
    "Month": "Mes",
    "Day": "Día",
    "Year": "Año",
    "Your age": "Tu edad",
    "Get started": "Empezar",
    "Log in": "Iniciar sesión",
    "Preparing language...": "Preparando idioma...",
    "Preparing your language...": "Preparando tu idioma...",
    "Could not prepare this language. Check your connection and try again.": "No se pudo preparar este idioma. Revisa tu conexión e inténtalo de nuevo.",
    "Try again": "Intentar de nuevo",
  },
  pt: {
    "Choose your language.": "Escolha seu idioma.",
    "Fitfo will keep using this language across the app.": "O Fitfo continuará usando este idioma em todo o app.",
    "App language": "Idioma do app",
    "Settings": "Configurações",
    "Language": "Idioma",
    "Dark mode": "Modo escuro",
    "Need help?": "Precisa de ajuda?",
    "Fitness profile": "Perfil fitness",
    "Suggest features": "Sugerir recursos",
    "Log out": "Sair",
    "Delete account": "Excluir conta",
    "Continue": "Continuar",
    "When's your birthday?": "Quando é seu aniversário?",
    "We'll use this for age-based defaults.": "Usaremos isso para padrões baseados na idade.",
    "Birthday": "Aniversário",
    "Month": "Mês",
    "Day": "Dia",
    "Year": "Ano",
    "Your age": "Sua idade",
    "Get started": "Começar",
    "Log in": "Entrar",
    "Preparing language...": "Preparando idioma...",
    "Preparing your language...": "Preparando seu idioma...",
    "Could not prepare this language. Check your connection and try again.": "Não foi possível preparar este idioma. Verifique sua conexão e tente novamente.",
    "Try again": "Tentar novamente",
  },
  "zh-Hans": {
    ...ZH_HANS_STATIC_TRANSLATIONS,
    ", barbell row": "、杠铃划船",
    ", face pull": "、面拉",
    ". Keep RIR 1-2. Biceps are trainable, not fully recovered yet.": "。保持 RIR 1-2。二头肌可以训练，但还没有完全恢复。",
    ". Pull or quad day fits.": "。适合练拉力日或股四头肌日。",
    "). Back and legs are": "）。背部和腿部",
    "0 of": "0 /",
    "3-20 characters, letters / numbers / underscores.": "3-20 个字符，可使用字母、数字或下划线。",
    "3×10": "3×10",
    "3×12": "3×12",
    "3×8": "3×8",
    "6 days a week, built from your goals": "每周 6 天，根据你的目标生成",
    "6:30 PM · 5 exercises": "下午 6:30 · 5 个动作",
    "A coach that reads your body.": "懂你身体状态的教练。",
    "Add 1st": "添加第 1 个",
    "Alex Rivera": "Alex Rivera",
    "Already taken. Try a different handle.": "已被占用。试试其他用户名。",
    "Available.": "可用。",
    "Biceps": "二头肌",
    "Birthday": "生日",
    "Build a program from your goals. Fitfo drops every session on your calendar and nudges you when it's time.": "根据你的目标生成计划。Fitfo 会把每次训练放进日历，并在该训练时提醒你。",
    "Build me a 30-min pull session.": "给我安排 30 分钟拉力训练。",
    "Build strength": "提升力量",
    "By continuing you agree to the Terms and Privacy Policy.": "继续即表示你同意条款和隐私政策。",
    "Cannot start or end with an underscore.": "不能以下划线开头或结尾。",
    "cellular": "蜂窝网络",
    "Checking availability…": "正在检查是否可用…",
    "checkmark": "勾选",
    "Chest": "胸部",
    "Chest, triceps, and shoulders are still cooking from yesterday (~": "胸部、三头肌和肩部还在从昨天恢复（约",
    "Choose your language.": "选择你的语言。",
    "Choose your look": "选择外观",
    "Close theme picker": "关闭外观选择器",
    "Continue": "继续",
    "Copy link": "复制链接",
    "Could not prepare this language. Check your connection and try again.": "无法准备此语言。请检查网络连接后重试。",
    "Couldn't verify right now. We'll confirm at sign-up.": "现在无法验证。我们会在注册时确认。",
    "Current session": "当前训练",
    "Dark mode": "深色模式",
    "Day": "日",
    "DB sumo squats": "哑铃相扑深蹲",
    "Enter a username.": "请输入用户名。",
    "Explore": "探索",
    "Feet": "英尺",
    "Female": "女性",
    "Fitfo will keep using this language across the app.": "Fitfo 将在整个应用中使用此语言。",
    "Follow coach notes": "按照教练提示",
    "Following": "关注",
    "For You": "为你推荐",
    "Friends": "朋友",
    "ft · in": "英尺 · 英寸",
    "Full Name": "全名",
    "Gain muscle": "增肌",
    "Get started": "开始",
    "Hamstring curls": "腿弯举",
    "He / him": "他",
    "Height": "身高",
    "Height and weight": "身高和体重",
    "Hip abductors": "髋外展",
    "Hip thrust": "臀推",
    "Hybrid athlete training": "综合运动表现训练",
    "Imported": "已导入",
    "Imported from TikTok and tagged as": "从 TikTok 导入，标签为",
    "Importing to Fitfo": "正在导入到 Fitfo",
    "Improve cardio": "提升心肺",
    "Inbox": "收件箱",
    "Inches": "英寸",
    "Incline press": "上斜推举",
    "Instagram": "Instagram",
    "kg": "kg",
    "kg / m": "kg / m",
    "Lat pulldown": "高位下拉",
    "lb": "lb",
    "lb / ft": "lb / ft",
    "Legs · Session 1": "腿部 · 第 1 次训练",
    "Live": "进行中",
    "Log in": "登录",
    "Log In": "登录",
    "Lose body fat": "减脂",
    "Male": "男性",
    "Metric": "公制",
    "Metric units": "公制单位",
    "Month": "月",
    "Month 2": "第 2 个月",
    "Multi-month program": "多月计划",
    "Multi-month programs. Scheduled.": "多月计划。已安排。",
    "notifications": "通知",
    "of": "/",
    "Only letters, numbers, and underscores allowed.": "只能使用字母、数字和下划线。",
    "Open chat. The coach already sees what's ready, what's still recovering, and what to hit next.": "打开聊天。教练已经知道哪些部位准备好了、哪些还在恢复，以及下一步该练什么。",
    "or": "或",
    "Pec dec": "蝴蝶机夹胸",
    "Personal coach": "私人教练",
    "Phone Number": "电话号码",
    "Pick all that fit. Fitfo will bias your setup around these goals.": "选择所有符合你的目标。Fitfo 会围绕这些目标调整设置。",
    "Pick your username.": "选择你的用户名。",
    "Plate-loaded RDLs": "片加载罗马尼亚硬拉",
    "Preparing your language...": "正在准备你的语言...",
    "Privacy Policy & Terms": "隐私政策和条款",
    "Push / Pull / Legs × 2": "推 / 拉 / 腿 × 2",
    "Reading caption, frames, and exercises...": "正在读取说明、画面和动作...",
    "Recovery map": "恢复地图",
    "refresh": "刷新",
    "Reminder set": "提醒已设置",
    "Rest": "休息",
    "Save a workout video.": "保存一段训练视频。",
    "Scheduled": "已安排",
    "Sees your recovery": "了解你的恢复状态",
    "Send to": "发送给",
    "sets logged": "组已记录",
    "She / her": "她",
    "Shoulder press machine": "肩推机",
    "Sign Up": "注册",
    "Single arm cable extension": "单臂绳索臂屈伸",
    "Single arm lateral raise": "单臂侧平举",
    "SMS": "短信",
    "Start like you would in TikTok.": "像在 TikTok 里一样开始。",
    "Stay consistent": "保持规律",
    "Step": "步骤",
    "Take it for a spin.": "先试试看。",
    "Tap Fitfo to import this workout.": "点按 Fitfo 导入这次训练。",
    "Tap Share": "点按分享",
    "Tap Share, choose Fitfo, and watch the workout appear.": "点按分享，选择 Fitfo，然后看训练自动出现。",
    "This gives progress charts a baseline. You can edit it any time.": "这会给进度图表一个基准。你随时可以修改。",
    "This handle is unique to you. We'll lock it in when you sign up.": "这个用户名属于你。注册时我们会为你锁定。",
    "This week": "本周",
    "Time elapsed": "已用时间",
    "Train it tomorrow.": "明天就能练。",
    "Tricep dip machine": "三头肌下压机",
    "Triceps": "三头肌",
    "Try it again": "再试一次",
    "Turn on dark mode for a dimmer canvas, or leave it off for light mode.": "开启深色模式获得更暗的界面，或保持浅色模式。",
    "Units": "单位",
    "Up next · Today": "接下来 · 今天",
    "Use metric units": "使用公制单位",
    "Used for creator-style previews and personalization.": "用于创作者风格预览和个性化。",
    "Username is too long.": "用户名太长。",
    "Username is too short.": "用户名太短。",
    "View original reel": "查看原始短片",
    "We'll use this for age-based defaults.": "我们会用它来设置基于年龄的默认值。",
    "Weight": "体重",
    "What drives you?": "是什么驱动你？",
    "What should I train today?": "今天我该练什么？",
    "What's your sex?": "你的性别是什么？",
    "When's your birthday?": "你的生日是哪一天？",
    "Works with TikTok and Instagram.": "支持 TikTok 和 Instagram。",
    "Year": "年",
    "Your age": "你的年龄",
  },
};

function getBuiltInTranslation(
  source: string,
  targetLanguage: LanguageCode,
): string | null {
  if (targetLanguage === "en") {
    return source;
  }
  const stepMatch = /^Step (\d+) of (\d+)$/i.exec(source.trim());
  if (stepMatch) {
    switch (targetLanguage) {
      case "nl":
        return `Stap ${stepMatch[1]} van ${stepMatch[2]}`;
      case "fr":
        return `Étape ${stepMatch[1]} sur ${stepMatch[2]}`;
      case "de":
        return `Schritt ${stepMatch[1]} von ${stepMatch[2]}`;
      case "es":
        return `Paso ${stepMatch[1]} de ${stepMatch[2]}`;
      case "pt":
        return `Etapa ${stepMatch[1]} de ${stepMatch[2]}`;
      default:
        return null;
    }
  }
  return BUILT_IN_TRANSLATIONS[targetLanguage]?.[source] ?? null;
}

/** Merge cached + bundled translations so UI updates before network preload. */
function seedCacheWithBuiltIns(
  cache: Record<string, string>,
  targetLanguage: LanguageCode,
): Record<string, string> {
  if (targetLanguage === "en") {
    return {};
  }
  const merged = { ...cache };
  for (const source of APP_TRANSLATION_SOURCES) {
    if (merged[source]) {
      continue;
    }
    const builtIn = getBuiltInTranslation(source, targetLanguage);
    if (builtIn) {
      merged[source] = builtIn;
    }
  }
  return merged;
}

async function loadLanguageCache(
  targetLanguage: LanguageCode,
): Promise<Record<string, string>> {
  if (targetLanguage === "en") {
    return {};
  }
  const storedCache = safeParseCache(
    await AsyncStorage.getItem(cacheKey(targetLanguage)).catch(() => null),
  );
  return seedCacheWithBuiltIns(storedCache, targetLanguage);
}

export function LocalizationProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>("en");
  const [isLanguageReady, setIsLanguageReady] = useState(false);
  const [isLanguageUpdating, setIsLanguageUpdating] = useState(false);
  const [cacheVersion, setCacheVersion] = useState(0);
  const cacheRef = useRef<Record<string, string>>({});
  const cacheLanguageRef = useRef<LanguageCode>("en");
  const pendingRef = useRef<Set<string>>(new Set());
  const inFlightRef = useRef<Set<string>>(new Set());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cooldownUntilRef = useRef(0);
  const languageRef = useRef<LanguageCode>("en");
  const userHasSetLanguageRef = useRef(false);

  useEffect(() => {
    let alive = true;
    void getStoredAppLanguage()
      .then(async (storedLanguage) => {
        if (!alive || !storedLanguage || userHasSetLanguageRef.current) {
          return;
        }
        languageRef.current = storedLanguage;
        cacheLanguageRef.current = storedLanguage;
        cacheRef.current = await loadLanguageCache(storedLanguage);
        setLanguageState(storedLanguage);
        setCacheVersion((version) => version + 1);
      })
      .finally(() => {
        if (alive) {
          setIsLanguageReady(true);
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    languageRef.current = language;
    pendingRef.current.clear();
    inFlightRef.current.clear();
    cooldownUntilRef.current = 0;

    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }

    if (language === "en") {
      const hadNonEnglishCache =
        cacheLanguageRef.current !== "en" ||
        Object.keys(cacheRef.current).length > 0;
      cacheLanguageRef.current = "en";
      cacheRef.current = {};
      if (hadNonEnglishCache) {
        setCacheVersion((version) => version + 1);
      }
      return () => {
        alive = false;
      };
    }

    void loadLanguageCache(language).then((nextCache) => {
      if (!alive || languageRef.current !== language) {
        return;
      }
      cacheRef.current = nextCache;
      cacheLanguageRef.current = language;
      setCacheVersion((version) => version + 1);
    });

    return () => {
      alive = false;
    };
  }, [language]);

  const preloadTranslations = useCallback(
    async (
      strings: readonly string[],
      targetLanguageOverride?: string,
    ): Promise<boolean> => {
      const targetLanguage = normalizeLanguageCode(
        targetLanguageOverride ?? languageRef.current,
      );
      if (targetLanguage === "en") {
        return true;
      }

      const storedCache = safeParseCache(
        await AsyncStorage.getItem(cacheKey(targetLanguage)).catch(() => null),
      );
      const cache =
        targetLanguage === languageRef.current &&
        cacheLanguageRef.current === targetLanguage
          ? { ...storedCache, ...cacheRef.current }
          : storedCache;
      const unique = Array.from(
        new Set(
          strings
            .map((value) => String(value).trim())
            .filter((value) => shouldTranslate(value)),
        ),
      );
      const missing: string[] = [];

      for (const source of unique) {
        const builtIn = getBuiltInTranslation(source, targetLanguage);
        if (builtIn) {
          cache[source] = builtIn;
          continue;
        }
        if (!cache[source]) {
          missing.push(source);
        }
      }

      try {
        for (let index = 0; index < missing.length; index += PRELOAD_TRANSLATION_BATCH_SIZE) {
          const batch = missing.slice(index, index + PRELOAD_TRANSLATION_BATCH_SIZE);
          const response = await translateAppStrings({
            strings: batch,
            targetLanguage,
            targetLanguageName: getLanguageName(targetLanguage),
          });
          for (const source of batch) {
            const translated = response.translations[source];
            if (typeof translated === "string" && translated.trim()) {
              cache[source] = translated;
            }
          }
        }
      } catch {
        // Built-in translations may still cover the blocking onboarding copy.
      }

      const mergedCache =
        targetLanguage === languageRef.current &&
        cacheLanguageRef.current === targetLanguage
          ? { ...cacheRef.current, ...cache }
          : cache;
      if (targetLanguage === languageRef.current) {
        cacheRef.current = mergedCache;
        cacheLanguageRef.current = targetLanguage;
        setCacheVersion((version) => version + 1);
      }
      await AsyncStorage.setItem(
        cacheKey(targetLanguage),
        JSON.stringify(mergedCache),
      ).catch(() => undefined);

      return unique.every(
        (source) =>
          Boolean(mergedCache[source]) ||
          Boolean(getBuiltInTranslation(source, targetLanguage)),
      );
    },
    [],
  );

  const appPreloadStartedRef = useRef<Set<LanguageCode>>(new Set());

  const queueAppTranslationPreload = useCallback(
    (targetLanguage: LanguageCode) => {
      if (
        targetLanguage === "en" ||
        appPreloadStartedRef.current.has(targetLanguage)
      ) {
        return;
      }
      appPreloadStartedRef.current.add(targetLanguage);
      void preloadTranslations(APP_TRANSLATION_SOURCES, targetLanguage);
    },
    [preloadTranslations],
  );

  useEffect(() => {
    if (
      !isLanguageReady ||
      language === "en" ||
      appPreloadStartedRef.current.has(language)
    ) {
      return;
    }
    queueAppTranslationPreload(language);
  }, [isLanguageReady, language, queueAppTranslationPreload]);

  const persistCache = useCallback((targetLanguage: LanguageCode) => {
    if (targetLanguage === "en") {
      return;
    }
    if (cacheLanguageRef.current !== targetLanguage) {
      return;
    }
    void AsyncStorage.setItem(
      cacheKey(targetLanguage),
      JSON.stringify(cacheRef.current),
    ).catch(() => undefined);
  }, []);

  const flushTranslations = useCallback(async () => {
    flushTimerRef.current = null;
    const targetLanguage = languageRef.current;
    if (targetLanguage === "en" || pendingRef.current.size === 0) {
      return;
    }

    const batch = Array.from(pendingRef.current).slice(0, TRANSLATION_BATCH_SIZE);
    batch.forEach((source) => {
      pendingRef.current.delete(source);
      inFlightRef.current.add(source);
    });

    try {
      const response = await translateAppStrings({
        strings: batch,
        targetLanguage,
        targetLanguageName: getLanguageName(targetLanguage),
      });
      if (languageRef.current !== targetLanguage) {
        return;
      }
      if (cacheLanguageRef.current !== targetLanguage) {
        cacheRef.current = {};
        cacheLanguageRef.current = targetLanguage;
      }
      for (const source of batch) {
        const translated = response.translations[source];
        if (typeof translated === "string" && translated.trim()) {
          cacheRef.current[source] = translated;
        }
      }
      setCacheVersion((version) => version + 1);
      persistCache(targetLanguage);
    } catch {
      cooldownUntilRef.current = Date.now() + TRANSLATION_RETRY_COOLDOWN_MS;
    } finally {
      batch.forEach((source) => {
        inFlightRef.current.delete(source);
      });
      if (pendingRef.current.size > 0 && languageRef.current !== "en") {
        flushTimerRef.current = setTimeout(
          () => void flushTranslations(),
          TRANSLATION_DEBOUNCE_MS,
        );
      }
    }
  }, [persistCache]);

  const requestTranslation = useCallback(
    (source: string) => {
      if (
        languageRef.current === "en" ||
        !shouldTranslate(source) ||
        (cacheLanguageRef.current === languageRef.current &&
          cacheRef.current[source]) ||
        pendingRef.current.has(source) ||
        inFlightRef.current.has(source) ||
        Date.now() < cooldownUntilRef.current
      ) {
        return;
      }

      pendingRef.current.add(source);
      if (!flushTimerRef.current) {
        flushTimerRef.current = setTimeout(
          () => void flushTranslations(),
          TRANSLATION_DEBOUNCE_MS,
        );
      }
    },
    [flushTranslations],
  );

  const translateString = useCallback(
    (source: string) => {
      if (language === "en" || !shouldTranslate(source)) {
        return source;
      }
      const builtIn = getBuiltInTranslation(source, language);
      if (builtIn) {
        return builtIn;
      }
      const cached = cacheRef.current[source];
      if (cacheLanguageRef.current === language && cached) {
        return cached;
      }
      return source;
    },
    [cacheVersion, language],
  );

  const queueTranslation = useCallback(
    (source: string) => {
      requestTranslation(source);
    },
    [requestTranslation],
  );

  const setLanguage = useCallback(async (nextLanguage: string) => {
    const normalized = normalizeLanguageCode(nextLanguage);
    userHasSetLanguageRef.current = true;
    languageRef.current = normalized;
    pendingRef.current.clear();
    inFlightRef.current.clear();
    cooldownUntilRef.current = 0;
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }

    setIsLanguageUpdating(true);
    try {
      cacheLanguageRef.current = normalized;
      cacheRef.current = await loadLanguageCache(normalized);
      setLanguageState(normalized);
      setCacheVersion((version) => version + 1);
      await storeAppLanguage(normalized).catch(() => undefined);
    } finally {
      setIsLanguageUpdating(false);
    }

    // Network preload can take minutes for the full app catalog — never block
    // the language switch on it. Built-ins + cache apply immediately; the rest
    // fills in lazily via preload and on-demand translation batches.
    queueAppTranslationPreload(normalized);
  }, [queueAppTranslationPreload]);

  const value = useMemo(
    () => ({
      cacheVersion,
      isLanguageReady,
      isLanguageUpdating,
      language,
      preloadTranslations,
      setLanguage,
      translateString,
      queueTranslation,
    }),
    [
      cacheVersion,
      isLanguageReady,
      isLanguageUpdating,
      language,
      preloadTranslations,
      setLanguage,
      translateString,
      queueTranslation,
    ],
  );

  return (
    <LocalizationContext.Provider value={value}>
      {children}
    </LocalizationContext.Provider>
  );
}

export function useLocalization() {
  return useContext(LocalizationContext);
}
