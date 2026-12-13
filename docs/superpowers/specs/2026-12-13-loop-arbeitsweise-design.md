# Loop-Arbeitsweise: unabhängig arbeiten und releasen, am Ende zusammenführen

**Datum:** 2026-12-13
**Status:** Sammeln – noch kein Ticket (Tickets nur auf Phillips Anweisung)
**Gegenstück in kando-suite:** V-151 in `kando-suite/docs/superpowers/specs/2026-12-13-kando-suite-stufe-2f-verbesserungen.md`

## Entscheidung (Phillip, 2026-12-13)

> „der loop soll maximal unabhängig laufen, und maximal unabhängig releasen. aber am ende zusammenführen, wenn der lokale stand da nicht gegen spricht. so kann ich im hauptprojekt fragen stellen, tickets planen etc. und der loop arbeitet es ab, released es und führt es am ende zusammen. Diese arbeitsweise sollte die DNA von mcp und suite werden, und der einrichtungsagent sollte das repo aufsetzen dass es genau so funktioniert.“

## Anlass

Lauf vom 2026-12-13 (KSU-61, KSU-62, Release kando-suite v0.13.0):

- Der Loop legt seinen Branch im Hauptcheckout an (`skills/kando-autonomous-loop/multi-repo.md:31`) und arbeitet damit im selben Ordner wie Phillip.
- Er ändert das lokale `<base>` nie (`SKILL.md:38`, `SKILL.md:125`, `multi-repo.md:39`). Am Ende lässt `retire-branch.md` das Repo auf `origin/<base>` ohne Branch stehen.
- Folge: Das lokale master von kando-suite stand nach dem Lauf auf `fae23c7`, origin auf `0045945` (4 Commits dahinter). Für das Release musste der Loop einen eigenen Klon im Scratchpad anlegen, weil das Release-Skript ein ausgechecktes master verlangt.
- kando-mcp hat keinen Abschnitt `## Kando loop — delivery`; der Loop hat die Auslieferung aus „Releasing“ abgeleitet.

## Vorschlag (mit Phillip abgestimmt)

1. **Eigene Arbeitskopie je Lauf und Repo:** Der Loop arbeitet in eigenen git-Worktrees (z. B. `.kando-loop/<run-id>/<repo>`), nie im Hauptcheckout. Phillip kann parallel im Hauptprojekt Fragen stellen und Tickets planen.
2. **Release/Deploy aus der Arbeitskopie des Loops**, ohne Klon und ohne ausgechecktes `<base>`.
3. **Übergabe am Ende, je berührtem Repo:**
   - lokales `<base>` nur vorspulen (`--ff-only`): nicht ausgecheckt → `git fetch origin <base>:<base>`; ausgecheckt und sauber → `git merge --ff-only origin/<base>`;
   - abweichende Stände oder ungespeicherte Änderungen → nichts anfassen, melden;
   - Arbeitskopien und Loop-Branches entfernen;
   - Übergabeblock im Abschlussbericht, je Repo eine Zeile (vorher → nachher, Release, Stand des Checkouts oder Grund, warum nicht nachgezogen).
4. **`kando-mcp init` richtet Repos so ein**, dass dieser Ablauf ohne Nacharbeit funktioniert (u. a. Delivery-Abschnitt je Repo als Vorlage; prüfen, warum kando-mcp selbst keinen bekommen hat).

## Offen

- Text des Delivery-Abschnitts für kando-mcp: legt Phillip fest.
- Abstimmung mit dem Einrichtungsassistenten der Suite (V-151), damit beide dasselbe einrichten.
