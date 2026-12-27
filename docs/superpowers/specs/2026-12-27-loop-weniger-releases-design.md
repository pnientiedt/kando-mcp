# Loop: weniger Releases, Auslieferung in logischen Blöcken

**Datum:** 2026-12-27
**Status:** abgenommen von Phillip am 2026-12-27. Geschnitten am 2026-12-27 als KDO-219 (kando), KDO-220 (kando-mcp) und KSU-104 (kando-suite).
**Repos:** kando (Ticketauswahl), kando-mcp (Tool, Loop-Skill, Waiter), kando-suite (nur neuer Stoppgrund)
**Anlass:** Feedback aus FoodMate: 45 Releases zu je rund 21 Minuten in einem Monat bei 2.000 CI-Freiminuten. Als das Kontingent leer war, behandelte der Loop den nicht gestarteten Lauf als „rot“.

## Ziel

Der Loop liefert so selten wie sinnvoll aus. Das spart CI-Minuten und Wartezeit. Ein nicht gestarteter CI-Lauf gilt nicht als Codefehler.

## Von Phillip entschieden (2026-12-27)

- Grundsätzlich ein Release am Ende, es sei denn, Gründe sprechen dagegen. Phillip ist nicht überzeugt, dass es Einstellungsmöglichkeiten braucht.
- Sind die Storys eines Laufs mehreren Kando-Releases zugeordnet, wird das berücksichtigt. Ohne Kando-Releases gibt es ein Release am Ende.
- Gearbeitet und ausgeliefert wird in logischen Blöcken: Sind z. B. alle KDO-Storys abgearbeitet, wird KDO released, danach kommen die KSU-Storys.

Alles Weitere unten war Vorschlag und ist mit der Abnahme bestätigt, auch das Herausnehmen nur des schuldigen Tickets bei einem roten Release (Abschnitt 3).

## Heute

- Ausgeliefert wird nach jeder fertigen Container-Story, nach jedem „sinnvollen Paket“ und am Laufende (`SKILL.md`, Schritt 7).
- `nextTask` (`kando/infra/lambda/api/nextTask.ts`) kennt keine Kando-Releases. Bei mehreren Zielen sortiert es zuerst nach Stufe (angefangene Container, Einzelstorys, unberührte Container) und erst dann nach Board. Boards und Releases werden dadurch gemischt.
- `pending-ship` blockiert abhängige Tickets schon heute nicht. Spätes Ausliefern hält also keine Nachfolger auf.
- Ein Lauf endet nach höchstens 25 Tickets (`done` + `human-needed`).

## 1. Blöcke

Ein **Block** ist ein Board plus Kando-Release. Tickets ohne Kando-Release bilden je Board einen eigenen Block.

**Reihenfolge:**
1. Boards in der Reihenfolge, in der die Ziele genannt wurden.
2. Im Board die Kando-Releases nach Zieldatum. Releases ohne Datum folgen, natürlich nach Namen sortiert (v0.9 vor v0.10). Tickets ohne Release kommen zuletzt.
3. Im Block wie heute: Stufe, dann Rang.

**Regeln:**
- Der Loop bleibt im laufenden Block, solange dort etwas bearbeitbar ist. Ein neues Ticket in einem anderen Block unterbricht ihn nicht.
- Eine Container-Story gehört als Ganzes zum Block ihrer Story, auch wenn einzelne Subtasks ein anderes Release tragen.
- Hängt ein Ticket an einem Ticket aus einem späteren Block, wird es übersprungen. Der Loop kommt danach in den früheren Block zurück. Das kostet ein zusätzliches Release und ist gewollt.

**Änderungen:**
- kando: `nextTask` sortiert nach Block, nimmt den laufenden Block als optionalen Parameter entgegen und gibt den Release-Namen zurück. Beides ist additiv; alte Clients ohne den Parameter behalten die heutige Reihenfolge.
- kando-mcp: `next_task` reicht den Parameter durch und gibt den Release-Namen aus. Der Loop führt den laufenden Block im Run-Header.
- kando muss vor kando-mcp in Prod sein.

## 2. Wann ausgeliefert wird

1. **Blockende:** `next_task` liefert ein Ticket aus einem anderen Block.
2. **Laufende**, aus welchem Grund auch immer. Bei `--wait` vor dem Warten.
3. **Vorzeitig**, nur aus einem dieser Gründe:
   - Ein Ticket braucht den ausgelieferten Stand eines früheren, z. B. eine veröffentlichte kando-mcp-Version. Der Worker meldet das, der Loop liefert aus und lässt ihn weiterarbeiten.
   - Das Ticket verlangt ausdrücklich ein sofortiges Release, z. B. bei einem Produktionsfehler. Der Worker nennt das in seiner Rückmeldung.

Entfällt: Release nach jeder Container-Story und das Urteil „sinnvolles Paket“.

Bleibt:
- Mitten in einer Container-Story wird nicht vorzeitig ausgeliefert; ein vorzeitiges Release wartet, bis sie fertig ist.
- Ausgeliefert werden nur Repos mit Commits im Paket.
- Was „ausliefern“ heißt, legt der Abschnitt `## Kando loop — delivery` des Repos fest. kando-suite veröffentlicht also weiterhin nur, wenn alle Tickets des Kando-Releases fertig sind; sonst wird nur gemergt und geprüft.

Beispiele:

| Lauf | Auslieferungen |
|---|---|
| ein Board, keine Kando-Releases, 6 Storys | 1 am Ende |
| ein Board, v1.0 und v1.1 | 2: nach v1.0 und nach v1.1 |
| KDO und KSU, keine Kando-Releases | 2: erst KDO, dann KSU |

## 3. Release bleibt rot

Die Pakete werden größer, deshalb soll ein einzelnes Ticket nicht alles aufhalten. Nach zwei erfolglosen Korrekturversuchen:

1. Ist ein Ticket eindeutig schuld, werden seine Commits und die der Korrekturversuche auf dem Loop-Branch zurückgenommen. Bei einer Container-Story betrifft das die ganze Story. Tickets im Paket, die darauf aufbauen, gehen mit.
2. Der Rest wird genau einmal neu ausgeliefert.
3. Grün: Der Rest ist ausgeliefert. Die herausgenommenen Tickets verlieren `pending-ship` und bekommen `human-needed` mit einem Kommentar, der den roten Lauf und die Commits nennt. Der Loop arbeitet weiter.
4. Kein eindeutig Schuldiger, Konflikt beim Zurücknehmen oder wieder rot: wie heute alles zurücknehmen und stoppen.

## 4. CI nicht gestartet

Startet der Anbieter den Lauf wegen Kontingent, Ausgabenlimit oder Zahlung nicht, ist das ein eigener Zustand, weder grün noch rot.

- **Erkennung bei GitHub Actions:** Ein Job endet ohne einen einzigen Schritt, und seine Annotation beginnt mit „The job was not started because“. Das gilt auch, wenn frühere Jobs desselben Laufs grün waren. Ist irgendein Job wirklich fehlgeschlagen, bleibt es rot.
- **Waiter:** `kando-verify-wait.mjs` bekommt den Code `4` = nicht gestartet, für Probe und Ergebnis. Meldet `--watch` rot und die Probe `4`, gilt `4`.
- **Verhalten:** kein Korrekturversuch, kein Revert, kein weiteres Release. Die Tickets bleiben `pending-ship` und bekommen einen Kommentar mit Repo, Merge-Commit, Lauf-URL und Grund. Der Loop stoppt mit dem neuen Grund `ci-not-started` und nennt die nächsten Schritte.
- **kando-suite** muss `ci-not-started` als Stoppgrund annehmen und anzeigen.

**Nächster Lauf:** Er sucht zu Beginn nach `pending-ship`-Tickets mit einem solchen Kommentar.
- Ist die CI für den Merge-Commit oder einen Nachfolger auf dem Basis-Branch inzwischen grün, schließt er die Tickets ab.
- Sonst startet er den Lauf einmal neu und wartet auf das Ergebnis. Startet er wieder nicht, stoppt der Loop, bevor er neue Tickets beginnt.
- `pending-ship`-Tickets ohne diesen Kommentar, z. B. nach einem zurückgenommenen Release, meldet er nur. Er bearbeitet sie nicht, und ihr Branch bleibt stehen.

## Betrachtete Wege

- **Einstellung je Repo (`story`/`run`/`manual`), Dringend-Tag, Obergrenze**, wie im Feedback vorgeschlagen: mehr Varianten zu pflegen und zu testen. Die Blöcke decken den Bedarf ab, Sonderfälle regelt der Delivery-Abschnitt. Nicht vorgesehen.
- **Immer genau ein Release am Laufende:** am sparsamsten, mischt aber Boards und Kando-Releases. Durch Phillips Vorgabe ausgeschlossen.
- **Blöcke nur im Skill bilden, ohne Änderung an `nextTask`:** spart die Änderung in kando, der Loop müsste die Reihenfolge aber selbst aus Suchergebnissen ableiten. Das ist teurer und unzuverlässiger.
- **Blöcke in `nextTask`:** gewählt. Eine einzige Stelle entscheidet über die Reihenfolge.

## Akzeptanzkriterien

- Ein Lauf über ein Board ohne Kando-Releases mit mehreren fertigen Storys löst je berührtem Repo genau eine Auslieferung aus, wenn kein Grund für eine vorzeitige vorliegt.
- Bei zwei Boards werden erst alle bearbeitbaren Tickets des ersten erledigt und ausgeliefert, dann beginnt das zweite. Dasselbe gilt für zwei Kando-Releases eines Boards.
- Ein neues Ticket in einem anderen Block unterbricht den laufenden Block nicht.
- `nextTask` ohne den neuen Parameter liefert dieselbe Reihenfolge wie heute.
- Ein eindeutig schuldiges Ticket verhindert die Auslieferung der übrigen nicht.
- Ein nicht gestarteter Lauf führt weder zu einem Korrekturversuch noch zu einem Revert. Ein echter Testfehler gilt weiterhin als rot.
- Ein späterer Lauf schließt Tickets aus einem nicht gestarteten Lauf ab, sobald die CI grün ist.

## Mitzuziehen

- `SKILL.md` (höchstens 18 KB, per Test geprüft), `red-flush.md`, `finish.md`, `verify-commands.md`, `wait-mode.md`, `multi-repo.md`, `agents/kando-worker.md`, README und die Kopien unter `.claude/`.
- kando-mcp `CLAUDE.md`, Abschnitt „Kando loop — delivery“: Der Satz „do not batch changes up until a Kando release“ passt nicht mehr zu den Blöcken.

## Nicht Teil davon

- CI-Pipelines einzelner Projekte schneller machen.
- CI-Minuten messen oder vorhersagen.
