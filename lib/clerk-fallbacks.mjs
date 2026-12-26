// Build-time only. Extract the common account flows without eagerly bundling
// five complete Clerk dictionaries in the browser.
import {enUS} from '@clerk/localizations/en-US';
import {esES} from '@clerk/localizations/es-ES';
import {deDE} from '@clerk/localizations/de-DE';
import {frFR} from '@clerk/localizations/fr-FR';
import {arSA} from '@clerk/localizations/ar-SA';
import overrides from './clerk-overrides.json' with {type:'json'};

const common = [
  "locale",
  "backButton",
  "dividerText",
  "formButtonPrimary",
  "formButtonPrimary__verify",
  "formFieldLabel__emailAddress",
  "formFieldLabel__emailAddress_username",
  "formFieldLabel__username",
  "socialButtonsBlockButton",
  "socialButtonsBlockButtonManyInView",
  "signIn.start.title",
  "signIn.start.subtitle",
  "signIn.start.actionText",
  "signIn.start.actionLink",
  "signIn.start.actionLink__use_email",
  "signIn.emailCode.title",
  "signIn.emailCode.formTitle",
  "signIn.emailCode.subtitle",
  "signIn.emailCode.resendButton",
  "signUp.start.title",
  "signUp.start.titleCombined",
  "signUp.start.subtitle",
  "signUp.start.actionText",
  "signUp.start.actionLink",
  "signUp.emailCode.title",
  "signUp.emailCode.formTitle",
  "signUp.emailCode.formSubtitle",
  "signUp.emailCode.subtitle",
  "signUp.emailCode.resendButton",
  "userButton.action__manageAccount",
  "userButton.action__signOut",
  "userButton.action__openUserMenu",
  "userButton.action__closeUserMenu",
  "userButton.label__accountActions"
];

function fallback(lang, pack) {
  const result = {};
  function add(path, translation) {
    const parts = path.split('.');
    const source = parts.reduce((obj,key)=>obj?.[key], pack);
    const text = translation ?? source;
    if (!text?.trim()) throw Error('Missing Clerk label '+lang+' '+path);
    let target = result;
    const last = parts.pop();
    for (const key of parts) target = target[key] ??= {};
    target[last] = text;
  }
  for (const path of common) add(path);
  for (const [path, translations] of Object.entries(overrides)) {
    if (path.startsWith('protectCheck.')) {
      add('signIn.'+path, translations[lang]);
      add('signUp.'+path, translations[lang]);
    } else {
      if (path==='unstable__errors.too_many_requests') add('unstable__errors.signup_rate_limit_exceeded', translations[lang]);
      add(path, translations[lang]);
    }
  }
  return result;
}

export const clerkFallbacks = Object.fromEntries(
  Object.entries({en:enUS,es:esES,de:deDE,fr:frFR,ar:arSA}).map(([lang,pack])=>[lang,fallback(lang,pack)])
);
