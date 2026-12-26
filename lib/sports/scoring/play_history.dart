import '../../core/widgets/arena_ui.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import '../commands.dart';
import '../domain.dart';
import '../repository.dart';
import 'action_editor.dart';
import 'scoring_controller.dart';
import 'scoring_shell.dart' show showReasonDialog, exitRevokedScorer;

class PlayHistory extends StatefulWidget {
  final SportsRepository repo;
  final String id;
  final ScoringController? live;
  const PlayHistory(this.repo, this.id, {this.live, super.key});
  @override
  State<PlayHistory> createState() => _PlayHistoryState();
}

class _PlayHistoryState extends State<PlayHistory> {
  Fields? state;
  List<Fields> rows = [];
  final edits = <int, Fields?>{};
  final append = <Fields>[];
  final reason = TextEditingController();
  final search = TextEditingController();
  StreamSubscription<dynamic>? session, access;
  int? cursor;
  String? error;
  bool busy = false, invalid = false, confirming = false, denied = false;
  String period = '';
  bool get organizer => widget.live == null;
  bool get editable {
    if (invalid || busy || state == null) return false;
    if (organizer) {
      return state!['locked'] == false && state!['status'] == 'finalized';
    }
    return widget.live!.matchStatus == 'inProgress' &&
        widget.live!.version == state!['version'];
  }

  @override
  void initState() {
    super.initState();
    final client = widget.repo.commands;
    if (client is LocalCommands) {
      session = client.auth.authStateChanges().listen((u) {
        if (u?.uid != widget.repo.uid) deny();
      });
    }
    widget.live?.addListener(changed);
    reload();
  }

  void changed() {
    final live = widget.live!;
    if (live.permissionLost) {
      deny();
      return;
    }
    if (mounted && state != null && live.version != state!['version']) {
      setState(() => invalid = true);
    }
  }

  void deny() {
    denied = true;
    if (!mounted) return;
    setState(() {
      state = null;
      rows.clear();
      edits.clear();
      append.clear();
      reason.clear();
      invalid = true;
    });
    exitRevokedScorer(context);
  }

  @override
  void dispose() {
    session?.cancel();
    access?.cancel();
    widget.live?.removeListener(changed);
    reason.dispose();
    search.dispose();
    super.dispose();
  }

  Future<void> run(Future<void> Function() fn) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await fn();
    } on CommandFailure catch (e) {
      if (e.denied) {
        deny();
        return;
      }
      if (mounted) {
        error = e.message;
        if (['stale', 'stale_preview', 'downstream_started'].contains(e.code)) {
          invalid = true;
        }
      }
    } catch (_) {
      if (mounted) {
        error =
            'Unable to confirm the request. Check your connection and try again.';
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> reload() => run(() async {
    final fresh = await widget.repo.getScoringState(widget.id);
    if (!mounted || denied) return;
    if (fresh[organizer ? 'isOrganizer' : 'isScorer'] != true) {
      deny();
      return;
    }
    if (organizer && widget.repo.commands is LocalCommands) {
      await access?.cancel();
      if (!mounted) return;
      access = widget.repo.db
          .doc(
            '${widget.repo.sport.root}/tournaments/${fresh["tournamentId"]}/fixtureSummaries/${widget.id}',
          )
          .snapshots()
          .listen((snap) {
            if (!snap.exists) {
              deny();
              return;
            }
            if (mounted &&
                state != null &&
                !snap.metadata.isFromCache &&
                snap.data()?['version'] != state!['version']) {
              setState(() => invalid = true);
            }
          }, onError: (Object _) => deny());
    }
    if (denied) return;
    search.clear();
    period = '';
    state = fresh;
    invalid = false;
    edits.clear();
    append.clear();
    reason.clear();
    rows = [];
    cursor = null;
    await page();
  });
  Future<void> page({int? before, bool more = false}) async {
    if (!more) rows = [];
    var start = before;
    while (mounted && state != null) {
      final data = await widget.repo.historyPage(
        widget.id,
        state!['version'],
        before: start,
      );
      if (!mounted || state == null) return;
      final chunk = (data['rows'] as List).cast<Fields>().where(
        (r) => r['periodLabel'].toString().toLowerCase().contains(period),
      );
      rows.addAll(chunk);
      cursor = data['nextBeforeSeq'];
      if (chunk.isNotEmpty || cursor == null) return;
      start = cursor;
    }
  }

  Future<void> filter() => run(() async {
    final q = search.text.trim().toLowerCase();
    final seq = int.tryParse(q);
    if (seq != null && (seq < 1 || seq > state!['eventSeq'])) {
      error = 'Enter an event number in this match.';
      return;
    }
    period = seq == null ? q : '';
    await page(before: seq == null ? null : seq + 1);
  });
  Future<void> edit(Fields row, bool remove) async {
    final seq = row['seq'] as int;
    final action = remove
        ? null
        : await editPlay(
            context,
            widget.repo.sport,
            state!,
            original: row['action'],
          );
    if (!mounted || !editable || (!remove && action == null)) return;
    if (organizer) {
      setState(() => edits[seq] = action);
      return;
    }
    final why = await showReasonDialog(
      context,
      title: remove ? 'Undo #$seq?' : 'Amend #$seq?',
      label: 'Reason',
      confirmLabel: 'Confirm',
    );
    if (!mounted || !editable || why == null) return;
    await run(() async {
      final live = widget.live!;
      final ok = remove
          ? await live.voidEvent(seq, why)
          : await live.amendEvent(seq, why, action!);
      if (!mounted) return;
      if (ok) {
        Navigator.pop(context);
        return;
      }
      error = live.error ?? 'Match changed. Refresh before editing.';
    });
  }

  Future<void> preview() => run(() async {
    final proposal = <String, dynamic>{
      'version': state!['version'],
      'resultRevision': state!['resultRevision'],
      'reason': reason.text.trim(),
      'correction': {
        'voidSeqs': [
          for (final e in edits.entries)
            if (e.value == null) e.key,
        ],
        'replacements': [
          for (final e in edits.entries)
            if (e.value != null) {'targetSeq': e.key, 'action': e.value},
        ],
        'appendActions': append,
      },
    };
    final result = await widget.repo.correction(widget.id, proposal);
    if (!mounted || invalid || state == null) return;
    final next = result['destination'];
    setState(() => confirming = true);
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        scrollable: true,
        title: const Text('Review corrected result'),
        content: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              "Original · ${result['previous']} · ${result['previousWinner']}",
            ),
            Text("Proposed · ${result['summary']} · ${result['winnerName']}"),
            if (next != null)
              Text("Next fixture · ${next['id']} (${next['side']})"),
            const Divider(),
            const Text('Updated player totals'),
            for (final p in result['stats'])
              Text(
                "${p['displayName']} · ${(p['totals'] as Map).entries.map((e) => '${actionTitle(e.key)} ${e.value}').join(', ')}",
              ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c),
            child: const Text('Keep editing'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(c, true),
            child: const Text('Confirm correction'),
          ),
        ],
      ),
    );
    if (mounted) setState(() => confirming = false);
    if (ok != true || !mounted || invalid || state == null) return;
    await widget.repo.correction(
      widget.id,
      proposal,
      confirmation: result['confirmation'],
    );
    if (mounted) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Result corrected.')));
      Navigator.pop(context);
    }
  });
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(organizer ? 'Result review' : 'Scoring history'),
      actions: [
        IconButton(
          tooltip: 'Refresh and reset draft',
          onPressed: busy ? null : reload,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (busy && !confirming) const LinearProgressIndicator(),
          if (error != null)
            Text(
              error!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          if (invalid) const Text('Match changed. Refresh before editing.'),
          if (state != null) ...[
            ArenaBanner(
              label: organizer ? 'Result review' : 'Scoring history',
              icon: Icons.history,
              title: "${state!['home']['name']} vs ${state!['away']['name']}",
            ),
            const SizedBox(height: 14),
            if (organizer) ...[
              if (state!['locked'] == true)
                const ArenaNotice(
                  'Result locked. The next match started or this competition ended.',
                ),
              for (final r in state!['revisions'] ?? [])
                Text(
                  "Revision ${r['revision']} · ${r['summary']} ${r['reason'] ?? ''}",
                ),
              if (state!['locked'] == false) ...[
                for (final e in edits.entries)
                  ListTile(
                    title: Text(
                      "#${e.key} · ${e.value == null ? 'Remove' : actionTitle(e.value!['kind'])}",
                    ),
                    trailing: IconButton(
                      tooltip: 'Discard edit',
                      icon: const Icon(Icons.close),
                      onPressed: editable
                          ? () => setState(() => edits.remove(e.key))
                          : null,
                    ),
                  ),
                for (final a in append)
                  ListTile(
                    title: Text("Add ${actionTitle(a['kind'])}"),
                    trailing: IconButton(
                      tooltip: 'Discard addition',
                      icon: const Icon(Icons.close),
                      onPressed: editable
                          ? () => setState(() => append.remove(a))
                          : null,
                    ),
                  ),
                OutlinedButton(
                  onPressed: !editable
                      ? null
                      : () async {
                          final a = await editPlay(
                            context,
                            widget.repo.sport,
                            state!,
                          );
                          if (mounted && editable && a != null) {
                            setState(() => append.add(a));
                          }
                        },
                  child: const Text('Append action'),
                ),
                TextField(
                  controller: reason,
                  enabled: editable,
                  maxLength: 300,
                  onChanged: (_) => setState(() {}),
                  decoration: const InputDecoration(
                    labelText: 'Correction reason',
                  ),
                ),
                FilledButton(
                  onPressed:
                      editable &&
                          reason.text.trim().length >= 2 &&
                          (edits.isNotEmpty || append.isNotEmpty)
                      ? preview
                      : null,
                  child: const Text('Preview correction'),
                ),
              ],
            ],
            TextField(
              controller: search,
              enabled: !busy,
              onSubmitted: (_) => filter(),
              decoration: InputDecoration(
                labelText: 'Event number or period',
                suffixIcon: IconButton(
                  tooltip: 'Find events',
                  onPressed: busy ? null : filter,
                  icon: const Icon(Icons.search),
                ),
              ),
            ),
            if (rows.isEmpty && !busy)
              const ArenaNotice('No matching plays.', icon: Icons.search_off),
            for (final row in rows)
              Card(
                child: Column(
                  children: [
                    ListTile(
                      title: Text("#${row['seq']} · ${row['label']}"),
                      subtitle: Text(
                        "${row['periodLabel']}${row['voided'] == true ? ' · Voided' : ''}",
                      ),
                    ),
                    if (editable &&
                        row['kind'] == 'action' &&
                        row['voided'] != true)
                      Wrap(
                        children: [
                          TextButton(
                            onPressed: () => edit(row, false),
                            child: const Text('Amend'),
                          ),
                          TextButton(
                            onPressed: () => edit(row, true),
                            child: Text(organizer ? 'Remove' : 'Undo'),
                          ),
                        ],
                      ),
                  ],
                ),
              ),
            if (cursor != null)
              TextButton(
                onPressed: busy
                    ? null
                    : () => run(() => page(before: cursor, more: true)),
                child: const Text('Load older events'),
              ),
          ],
        ],
      ),
    ),
  );
}
