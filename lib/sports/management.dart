part of 'home.dart';

class ManagedEvents extends StatefulWidget {
  final SportsRepository repo;
  const ManagedEvents(this.repo, {super.key});
  @override
  State<ManagedEvents> createState() => _ManagedState();
}

class _ManagedState extends State<ManagedEvents> {
  String status = 'draft';
  @override
  Widget build(BuildContext c) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      const SizedBox(height: 14),
      heading(c, 'My tournaments'),
      Wrap(
        spacing: 6,
        children: [
          for (final s in ['draft', 'published', 'open', 'closed', 'cancelled'])
            ChoiceChip(
              showCheckmark: false,
              label: Text(caption(s)),
              selected: s == status,
              onSelected: (_) => setState(() => status = s),
            ),
        ],
      ),
      Pages(
        widget.repo.managed(status),
        (r) => EventControls(widget.repo, r, key: ValueKey(r.id)),
        key: ValueKey(status),
      ),
    ],
  );
}

class EventControls extends StatefulWidget {
  final SportsRepository repo;
  final SportRow row;
  const EventControls(this.repo, this.row, {super.key});
  @override
  State<EventControls> createState() => _EventControlsState();
}

class _EventControlsState extends State<EventControls> {
  bool busy = false;
  String? error;
  Future<void> confirm(String action, String label) async {
    final row = widget.row;
    String reason = '';
    final cancel = action == 'cancel';
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, refresh) => AlertDialog(
          scrollable: true,
          title: Text('$label?'),
          content: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(row['name']),
              const SizedBox(height: 8),
              if (cancel) ...[
                const Text(
                  'Cancelling this tournament is permanent. It will be removed from public discovery and cannot be reopened.',
                ),
                const SizedBox(height: 12),
                TextField(
                  maxLength: 300,
                  decoration: const InputDecoration(
                    labelText: 'Cancellation reason',
                  ),
                  onChanged: (v) => refresh(() => reason = v.trim()),
                ),
              ] else if (action == 'publish')
                const Text(
                  'The tournament will appear in discovery. Dates, venue and rules will be locked.',
                )
              else
                Text(
                  action == 'close'
                      ? 'Lock all confirmed squads permanently. At least two teams are required for a draw.'
                      : 'Verified team owners can register until the deadline.',
                ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c, false),
              child: const Text('Go back'),
            ),
            FilledButton(
              onPressed: cancel && reason.length < 2
                  ? null
                  : () => Navigator.pop(c, true),
              child: Text(label),
            ),
          ],
        ),
      ),
    );
    if (ok != true || !mounted) return;
    setState(() {
      busy = true;
      error = null;
    });
    final messenger = ScaffoldMessenger.of(context);
    try {
      await widget.repo.transition(row, action, reason: cancel ? reason : null);
      if (messenger.mounted) {
        messenger.showSnackBar(
          SnackBar(
            content: Text("${row['name']} updated"),
            duration: const Duration(seconds: 2),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        setState(
          () => error = e is FormatException
              ? e.message
              : 'Unable to confirm. Retry with the same details.',
        );
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext c) {
    final r = widget.row;
    final d = r.data();
    final status = d['status'];
    final next = switch (status) {
      'draft' => ('publish', 'Publish'),
      'published' => ('open', 'Open registration'),
      'open' => ('close', 'Close registration'),
      _ => null,
    };
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                ArenaBadge(widget.repo.sport.icon),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    d['name'],
                    style: Theme.of(c).textTheme.titleLarge,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            DeadlineView(d, (_) => EventFacts(d)),
            if (status == 'open' || status == 'closed') ...[
              if (status == 'closed' && d['confirmedCount'] < 2)
                const Text('Draw unavailable. Fewer than two teams confirmed.'),
              ExpansionTile(
                title: const Text('Entries'),
                children: [
                  Pages(
                    widget.repo.entries(r.id),
                    (e) => ListTile(
                      title: Text(e['teamName']),
                      subtitle: Text(
                        "${e['selectedCount']} players · ${e['locked'] ? 'Locked' : e['status']}",
                      ),
                    ),
                  ),
                ],
              ),
            ],
            if (busy) const LinearProgressIndicator(),
            if (error != null)
              Text(
                error!,
                style: TextStyle(color: Theme.of(c).colorScheme.error),
              ),
            if (!busy)
              Wrap(
                spacing: 6,
                children: [
                  if (status == 'draft' && commandsEnabled)
                    TextButton(
                      onPressed: () => open(
                        c,
                        EntryPage(
                          widget.repo,
                          EntryKind.draft,
                          record: EditRecord.fromRow(r),
                        ),
                      ),
                      child: const Text('Edit draft'),
                    ),
                  if (status != 'cancelled')
                    TextButton(
                      onPressed: () => open(
                        c,
                        EventPage(
                          widget.repo,
                          r.id,
                          preview: status == 'draft' ? d : null,
                        ),
                      ),
                      child: Text(status == 'draft' ? 'Preview' : 'View event'),
                    ),
                  if (status == 'closed')
                    OutlinedButton(
                      onPressed: () => open(
                        c,
                        OrganizerBracketPage(
                          repo: widget.repo,
                          tournamentId: r.id,
                        ),
                      ),
                      child: const Text('Manage bracket'),
                    ),
                  if (next != null && commandsEnabled)
                    FilledButton(
                      onPressed: () => confirm(next.$1, next.$2),
                      child: Text(next.$2),
                    ),
                  if (commandsEnabled &&
                      status != 'cancelled' &&
                      d['confirmedCount'] == 0 &&
                      d['reservedCount'] == 0 &&
                      d['drawStatus'] == 'ungenerated')
                    TextButton(
                      onPressed: () => confirm('cancel', 'Cancel event'),
                      child: const Text('Cancel event'),
                    ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

class PlayerList extends StatefulWidget {
  final SportsRepository repo;
  final String team;
  const PlayerList(this.repo, this.team, {super.key});
  @override
  State<PlayerList> createState() => _PlayerListState();
}

class _PlayerListState extends State<PlayerList> {
  bool archived = false;
  bool busy = false;
  String? error;
  Future<void> archive(SportRow r) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Archive player?'),
        content: Text(
          "${r['displayName']} will leave the active roster. Jersey ${r['jerseyNumber']} will become available. Past tournament records are preserved.",
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c, false),
            child: const Text('Go back'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(c, true),
            child: const Text('Archive player'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.repo.archive(widget.team, EditRecord.fromRow(r));
    } catch (e) {
      if (mounted) {
        setState(
          () => error = e is FormatException
              ? e.message
              : 'Unable to confirm. Retry.',
        );
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext c) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Wrap(
        spacing: 8,
        children: [
          for (final flag in [false, true])
            ChoiceChip(
              label: Text(flag ? 'Archived' : 'Active players'),
              selected: flag == archived,
              onSelected: busy ? null : (_) => setState(() => archived = flag),
            ),
        ],
      ),
      if (error != null) Text(error!),
      if (busy) const LinearProgressIndicator(),
      Pages(
        widget.repo.roster(widget.team, archived ? 'archived' : 'active'),
        (r) {
          final player = Player(
            widget.repo.sport,
            r['displayName'],
            r['role'],
            r['jerseyNumber'],
          );
          if (r['sport'] != widget.repo.sport.name || r['revision'] is! int) {
            throw const FormatException();
          }
          return Card(
            child: ListTile(
              leading: ArenaBadge(Icons.person_outline, number: player.jersey),
              title: Text(player.name),
              subtitle: Text(player.role),
              onTap: archived || busy || !commandsEnabled
                  ? null
                  : () => open(
                      c,
                      EntryPage(
                        widget.repo,
                        EntryKind.player,
                        team: widget.team,
                        record: EditRecord.fromRow(r),
                      ),
                    ),
              trailing: archived || !commandsEnabled
                  ? null
                  : IconButton(
                      tooltip: 'Archive ${player.name}',
                      onPressed: busy ? null : () => archive(r),
                      icon: const Icon(Icons.archive_outlined),
                    ),
            ),
          );
        },
        key: ValueKey(archived),
      ),
    ],
  );
}
