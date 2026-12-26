# Website languages

The website supports English, Spanish, German, French and Arabic. Settings → Language
offers those five languages by their native names, plus Automatic. Automatic
uses the browser's ordered language preferences, recognizes regional variants
such as `fr-CA`, and falls back to English if none match. Browser preferences
usually follow the computer settings but can be configured independently.

Startup, retry and offline screens use the last language selected on this
device, including Automatic. On shared devices this can be the previous
player's language until sign-in resolves. The startup hint contains only
a language code or `auto`. Older installations use the guest choice until
the hint is saved. If storage is unavailable, these screens follow the browser.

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
with separate lazy-loaded locale chunks. A small set of labels for sign-in,
Google, email codes, account actions and verification errors is bundled with
the app. The build selects them from Clerk and applies the corrections in
`lib/clerk-overrides.json`. These labels also apply after the full pack loads.
If a pack fails to load, the app retries once after two seconds and again on
reconnection while that language is active. Only the language file is retried.
Less common provider screens may use Clerk's defaults until the pack loads.

`npm run test:installed` exercises the language handoff with a simulated
provider and blocked downloads. It does not sign anyone in. Check real
provider dialogs separately. The website does not translate external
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

Arabic switches the document to `dir="rtl"`. Logical CSS spacing and alignment
mirror navigation, tables, panels and forms; league progress arrows also point
in reading order. The map's geometry and chronological timeline remain LTR,
including step buttons and range-key behavior. Success/attempt ratios and
coordinates retain their meaningful order. Email addresses and invite codes
are LTR; free-text inputs use automatic direction. Interpolated values are
isolated in Arabic messages to keep Latin names and punctuation together.
Switching back restores LTR without remounting or changing keyboard/focus behavior.

Bird lists default to name order instead of distance. Explicit sorting options
remain available, with selected-language collation and stable ID tie-breaking.
This changes presentation only, not scoring or ranking calculations.
