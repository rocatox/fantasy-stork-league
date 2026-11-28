# Website languages

The website supports English, Spanish, German and French. Settings → Language
offers those four languages by their native names, plus Automatic. Automatic
uses the browser's ordered language preferences, recognizes regional variants
such as `fr-CA`, and falls back to English if none match. Browser preferences
usually follow the computer settings but can be configured independently.

The choice uses the existing per-account/device preference storage and account
sync. An explicit saved account preference wins; a new account without a language
preference inherits the device's guest choice. Changing language does not remount
the app or reset selections, league state, open disclosures or text being edited.
The document language updates for assistive technology. Dates and displayed
numbers follow the selected locale; race deadlines remain America/New_York and
historical observation dates retain their existing UTC semantics.

`app/translations.json` contains application-authored text. `tr()` translates a
literal message with optional numbered placeholders. Every language must retain
the same placeholders. `storedMessage()` is restricted to application-authored
status/notification messages and profile-age labels; never use it on player
names, league/list names, report inputs or source citations. Unknown messages
fall back to their original text. Study-owner attributions remain verbatim.

The embedded Clerk components use the official `@clerk/localizations` package,
with separate lazy-loaded locale chunks. This does not translate external
provider pages, emails, third-party websites or the externally hosted Clerk
Account Portal. Website language selection does not change notification channels
or email delivery behavior. No translation service receives player data.

Validation: `tests/localization.test.mjs` covers locale selection, regional
fallbacks, complete catalogs, placeholders and preserved names. The required
new-player browser journey checks language switching, automatic detection,
settings persistence, private user text, and unchanged membership/picks in
desktop and narrow/mobile layouts in both themes. Existing scoring, privacy,
notification, map and keyboard/focus regression checks remain required.

Translation wording can be refined with native-speaker feedback. Do not change
scientific thresholds, deadlines, scoring rules or study citations to fit a
translation. No database migration is needed.
