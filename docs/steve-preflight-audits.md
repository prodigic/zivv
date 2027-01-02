# Audited source preparation

Preflight preserves every physical source line and refuses unknown event text.
Known metadata wraps include closed annotations, clock ranges, explicit markers,
and a known catalog city followed by age/time metadata. A parenthetical numeric
cross-reference cannot start another bill. Only the exact legend or club heading
starts the footer; dated rows after that boundary still refuse.

Correction rules can optionally carry an audit with sourceSha256, reason and an
HTTPS evidenceUrl. Such a rule must match the complete collapsed original row and
its exact source digest. A nonEvent rule must leave that row's text unchanged; it
is explicitly retained with disposition non-event, its correction index and all
source line numbers, and counted separately. It is not a programming event.
A continuationLines audit can resolve only enumerated unclassified-continuation
errors belonging to that exact row. Date, venue, parsing and other errors remain.
These rules are reviewed source-specific dispositions, not automatic exclusions.

All normal full-batch and normalization-loss guards still apply. Original mail,
raw source and receipt hashes stay immutable. Weekday token grammar does not
replace independent calendar/organizer QA. Edition correction rules and source
review remain separate from permission to load or publish production.
