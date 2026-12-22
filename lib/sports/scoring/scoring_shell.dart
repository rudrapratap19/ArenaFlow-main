import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import '../domain.dart';
import '../forms.dart';
import '../repository.dart';
import 'scoring_controller.dart';
import 'play_history.dart';

Widget historyControl(BuildContext context, ScoringController controller) =>
    IconButton(
      tooltip: 'Scoring history',
      icon: const Icon(Icons.history),
      onPressed:
          controller.busy || controller.loading || controller.state == null
          ? null
          : () => Navigator.push(
              context,
              MaterialPageRoute<void>(
                builder: (_) => PlayHistory(
                  controller.repo,
                  controller.matchId,
                  live: controller,
                ),
              ),
            ),
    );

// Close any open scoring dialogs before leaving the revoked scorer route.
void exitRevokedScorer(BuildContext context) {
  final route = ModalRoute.of(context);
  WidgetsBinding.instance.addPostFrameCallback((_) {
    if (!context.mounted || route == null || !route.isActive || route.isFirst) {
      return;
    }
    final navigator = Navigator.of(context);
    navigator.popUntil((r) => r == route || r.isFirst);
    if (route.isCurrent) navigator.pop();
  });
}

Widget pausedReviewBanner(BuildContext context, ScoringController controller) {
  if (controller.matchStatus != 'review') return const SizedBox.shrink();
  final scheme = Theme.of(context).colorScheme;
  return Card(
    color: scheme.secondaryContainer,
    child: Padding(
      padding: const EdgeInsets.all(12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            Icons.pause_circle_outline,
            color: scheme.onSecondaryContainer,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              'Match paused for review. Scoring is frozen — only the event organizer can resume this match.',
              style: TextStyle(color: scheme.onSecondaryContainer),
            ),
          ),
        ],
      ),
    ),
  );
}

Widget reviewControl(BuildContext context, ScoringController controller) {
  if (controller.state == null || controller.matchStatus != 'inProgress') {
    return const SizedBox.shrink();
  }
  return IconButton(
    tooltip: 'Pause for review',
    icon: const Icon(Icons.pause_circle_outline),
    onPressed: controller.busy || controller.loading
        ? null
        : () async {
            final reason = await showReasonDialog(
              context,
              title: 'Pause play for review?',
              message:
                  'Scoring will freeze immediately. Only the event organizer can resume this match.',
              label: 'Reason for interruption',
              confirmLabel: 'Pause match',
            );
            if (context.mounted && reason != null) {
              await controller.review(reason);
            }
          },
  );
}

Future<String?> showReasonDialog(
  BuildContext context, {
  required String title,
  String? message,
  required String label,
  required String confirmLabel,
  int maxLength = 200,
}) {
  var value = '';
  return showDialog<String>(
    context: context,
    builder: (c) => StatefulBuilder(
      builder: (c, refresh) => AlertDialog(
        scrollable: true,
        title: Text(title),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (message != null) ...[
              Text(message),
              const SizedBox(height: 12),
            ],
            TextField(
              maxLength: maxLength,
              decoration: InputDecoration(labelText: label),
              onChanged: (v) => refresh(() => value = v.trim()),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: value.length < 2 ? null : () => Navigator.pop(c, value),
            child: Text(confirmLabel),
          ),
        ],
      ),
    ),
  );
}

/// Bounded one-shot paginated timeline for spectators (never streams full event history).
class MatchTimelineTab extends StatefulWidget {
  final SportsRepository repo;
  final String matchId;
  final String tournamentId;
  final int bracketVersion;
  const MatchTimelineTab({
    super.key,
    required this.repo,
    required this.matchId,
    required this.tournamentId,
    required this.bracketVersion,
  });

  @override
  State<MatchTimelineTab> createState() => _MatchTimelineTabState();
}

class _MatchTimelineTabState extends State<MatchTimelineTab> {
  final List<SportRow> rows = [];
  bool loading = true;
  bool hasMore = false;
  String? error;

  @override
  void initState() {
    super.initState();
    fetch(reset: true);
  }

  Future<void> fetch({bool reset = false}) async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      var q = widget.repo
          .timelineQuery(
            widget.matchId,
            tournamentId: widget.tournamentId,
            bracketVersion: widget.bracketVersion,
          )
          .limit(21);
      if (!reset && rows.isNotEmpty) {
        q = q.startAfterDocument(rows.last);
      }
      final snap = await q.get();
      if (!mounted) return;
      setState(() {
        if (reset) rows.clear();
        rows.addAll(snap.docs.take(20));
        hasMore = snap.docs.length > 20;
      });
    } catch (_) {
      if (mounted) setState(() => error = 'Unable to load timeline.');
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(
              'Match timeline',
              style: Theme.of(context).textTheme.titleMedium,
            ),
            IconButton(
              tooltip: 'Refresh timeline',
              onPressed: loading ? null : () => fetch(reset: true),
              icon: const Icon(Icons.refresh),
            ),
          ],
        ),
        if (loading && rows.isEmpty) const LinearProgressIndicator(),
        if (error != null) Text(error!),
        if (!loading && rows.isEmpty && error == null)
          const Text('No events recorded yet.'),
        for (final doc in rows)
          Builder(
            builder: (context) {
              final d = doc.data();
              final isVoid = d['kind'] == 'void';
              return Card(
                child: ListTile(
                  leading: Icon(
                    isVoid ? Icons.undo : Icons.sports_score,
                    size: 20,
                  ),
                  title: Text(
                    !isVoid && d['voided'] == true
                        ? "Voided · ${d['label']}"
                        : d['label'] as String? ?? 'Event',
                  ),
                  subtitle: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text("#${d['seq']} • ${d['periodLabel'] ?? ''}"),
                      if (d['voided'] != true && d['commentary'] is String)
                        Text(d['commentary'] as String),
                    ],
                  ),
                ),
              );
            },
          ),
        if (hasMore)
          TextButton(
            onPressed: loading ? null : () => fetch(),
            child: const Text('Load earlier events'),
          ),
      ],
    );
  }
}

/// Bounded one-shot player box score tab for spectators.
class MatchStatsTab extends StatefulWidget {
  final SportsRepository repo;
  final String matchId;
  final String tournamentId;
  final int bracketVersion;
  const MatchStatsTab({
    super.key,
    required this.repo,
    required this.matchId,
    required this.tournamentId,
    required this.bracketVersion,
  });

  @override
  State<MatchStatsTab> createState() => _MatchStatsTabState();
}

class _MatchStatsTabState extends State<MatchStatsTab> {
  List<QueryDocumentSnapshot<Fields>> rows = const [];
  bool loading = true;
  String? error;

  @override
  void initState() {
    super.initState();
    fetch();
  }

  Future<void> fetch() async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final query = widget.repo
          .statsQuery(
            widget.matchId,
            tournamentId: widget.tournamentId,
            bracketVersion: widget.bracketVersion,
          )
          .limit(30);
      final first = await query.get();
      final results = first.docs.toList();
      // Two frozen squads can contain up to 60 players.
      if (results.length == 30) {
        results.addAll(
          (await query.startAfterDocument(results.last).get()).docs,
        );
      }
      if (mounted) setState(() => rows = results);
    } catch (_) {
      if (mounted) setState(() => error = 'Unable to load player stats.');
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(
              'Player stats',
              style: Theme.of(context).textTheme.titleMedium,
            ),
            IconButton(
              tooltip: 'Refresh stats',
              onPressed: loading ? null : fetch,
              icon: const Icon(Icons.refresh),
            ),
          ],
        ),
        if (loading) const LinearProgressIndicator(),
        if (error != null) Text(error!),
        if (!loading && rows.isEmpty && error == null)
          const Text('No player stats recorded yet.'),
        if (widget.repo.sport == Sport.cricket && rows.isNotEmpty) ...[
          Text('Batting', style: Theme.of(context).textTheme.titleSmall),
          const SizedBox(height: 4),
          for (final doc in rows)
            Builder(
              builder: (context) {
                final d = doc.data();
                final t = (d['totals'] as Map?)?.cast<String, dynamic>() ?? {};
                final runs = (t['runs'] as int?) ?? 0;
                final balls = (t['balls'] as int?) ?? 0;
                final fours = (t['fours'] as int?) ?? 0;
                final sixes = (t['sixes'] as int?) ?? 0;
                final out = ((t['out'] as int?) ?? 0) > 0;
                if (balls == 0 && runs == 0 && !out) {
                  return const SizedBox.shrink();
                }
                final sr = balls > 0
                    ? ((runs * 100) / balls).toStringAsFixed(1)
                    : '0.0';
                return Card(
                  child: ListTile(
                    leading: CircleAvatar(
                      child: Text('${d['jerseyNumber'] ?? ''}'),
                    ),
                    title: Text(
                      "${d['displayName']} (${d['teamName']})${out ? ' • Out' : '*'}",
                    ),
                    subtitle: Text(
                      '$runs ($balls) • 4s: $fours • 6s: $sixes • SR $sr',
                    ),
                  ),
                );
              },
            ),
          const SizedBox(height: 12),
          Text('Bowling', style: Theme.of(context).textTheme.titleSmall),
          const SizedBox(height: 4),
          for (final doc in rows)
            Builder(
              builder: (context) {
                final d = doc.data();
                final t = (d['totals'] as Map?)?.cast<String, dynamic>() ?? {};
                final lb = (t['legalBallsBowled'] as int?) ?? 0;
                final rc = (t['runsConceded'] as int?) ?? 0;
                final wk = (t['wickets'] as int?) ?? 0;
                final wd = (t['wides'] as int?) ?? 0;
                final nb = (t['noBalls'] as int?) ?? 0;
                if (lb + rc + wk + wd + nb == 0) {
                  return const SizedBox.shrink();
                }
                final ov = '${lb ~/ 6}.${lb % 6}';
                final econ = lb > 0
                    ? ((rc * 6) / lb).toStringAsFixed(2)
                    : '0.00';
                return Card(
                  child: ListTile(
                    leading: CircleAvatar(
                      child: Text('${d['jerseyNumber'] ?? ''}'),
                    ),
                    title: Text("${d['displayName']} (${d['teamName']})"),
                    subtitle: Text(
                      '$ov ov • $rc R • $wk W • Econ $econ • Wd $wd Nb $nb',
                    ),
                  ),
                );
              },
            ),
        ] else
          for (final doc in rows)
            Builder(
              builder: (context) {
                final d = doc.data();
                final totals =
                    (d['totals'] as Map?)?.cast<String, dynamic>() ?? {};
                final summary = totals.entries
                    .where((e) => (e.value as int? ?? 0) > 0)
                    .map((e) => '${caption(e.key)} ${e.value}')
                    .join(' • ');
                return Card(
                  child: ListTile(
                    leading: CircleAvatar(
                      child: Text('${d['jerseyNumber'] ?? ''}'),
                    ),
                    title: Text("${d['displayName']} (${d['teamName']})"),
                    subtitle: Text(summary),
                  ),
                );
              },
            ),
      ],
    );
  }
}
