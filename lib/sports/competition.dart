part of 'home.dart';

String matchStatusLabel(String status) => switch (status) {
  'waiting' => 'Awaiting opponent',
  'ready' => 'Ready',
  'inProgress' => 'In progress',
  'finalized' => 'Final',
  'review' => 'Under review',
  _ => status,
};

String formatEventTime(DateTime utcInstant, String zone) =>
    clock(wall(utcInstant, zone));

Widget championBanner(BuildContext context, Fields event) {
  final champion = event['championName'];
  if (event['competitionStatus'] != 'completed' || champion is! String) {
    return const SizedBox.shrink();
  }
  final runnerUp = event['runnerUpName'];
  final scheme = Theme.of(context).colorScheme;
  return Card(
    color: scheme.primaryContainer,
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Row(
        children: [
          Icon(Icons.emoji_events, size: 32, color: scheme.onPrimaryContainer),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Champion',
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                    color: scheme.onPrimaryContainer,
                  ),
                ),
                Text(
                  champion,
                  style: Theme.of(context).textTheme.titleLarge?.copyWith(
                    color: scheme.onPrimaryContainer,
                  ),
                ),
                if (runnerUp is String)
                  Text(
                    'Runner-up: $runnerUp',
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: scheme.onPrimaryContainer,
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    ),
  );
}

class LiveBracketLoader extends StatelessWidget {
  final SportsRepository repo;
  final String tournamentId;
  final Fields event;
  final bool scheduleTab;
  const LiveBracketLoader({
    super.key,
    required this.repo,
    required this.tournamentId,
    required this.event,
    this.scheduleTab = false,
  });

  @override
  Widget build(BuildContext context) {
    final published = event['bracketPublished'] == true;
    final version = event['bracketVersion'] as int?;
    final expected = event['publishedFixtureCount'] as int?;
    if (!published || version == null || version < 1) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 24),
        child: Text(
          scheduleTab
              ? 'No published schedule yet.'
              : 'Bracket has not been published yet.',
        ),
      );
    }
    return StreamBuilder<QuerySnapshot<Fields>>(
      stream: repo
          .publicFixtures(tournamentId, version)
          .limit(30)
          .snapshots(includeMetadataChanges: true),
      builder: (context, snap) {
        if (snap.hasError) {
          return const Text('Unable to load bracket. Check your connection.');
        }
        if (!snap.hasData) return const LinearProgressIndicator();
        final docs = snap.requireData.docs;
        if (expected != null && docs.length < expected) {
          return const LinearProgressIndicator();
        }
        final rows = docs.map((d) => d.data()).toList();
        try {
          final bracket = LiveBracket.parse(
            repo.sport,
            tournamentId,
            version,
            rows,
            expectedCount: expected,
          );
          final zone = (event['timeZone'] as String?) ?? 'Asia/Kolkata';
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (snap.requireData.metadata.isFromCache)
                const Text('Cached bracket • Waiting for server'),
              if (scheduleTab)
                ScheduleView(bracket: bracket, zone: zone)
              else
                BracketView(bracket: bracket, zone: zone),
            ],
          );
        } catch (_) {
          return const Text('Bracket data is inconsistent. Try refreshing.');
        }
      },
    );
  }
}

class BracketView extends StatefulWidget {
  final LiveBracket bracket;
  final String zone;
  final Widget Function(LiveFixture)? trailingBuilder;
  final void Function(LiveFixture)? onTap;
  const BracketView({
    super.key,
    required this.bracket,
    required this.zone,
    this.trailingBuilder,
    this.onTap,
  });

  @override
  State<BracketView> createState() => _BracketViewState();
}

class _BracketViewState extends State<BracketView> {
  bool horizontal = false;

  Widget matchCard(BuildContext context, LiveFixture f) {
    final bracket = widget.bracket;
    final homeText = f.slotLabel(true, bracket.byId, bracket.totalRounds);
    final awayText = f.slotLabel(false, bracket.byId, bracket.totalRounds);
    final roundName = roundLabel(f.round, bracket.totalRounds);
    final statusText = f.resultRevision > 1
        ? 'Corrected · revision ${f.resultRevision}'
        : matchStatusLabel(f.status);
    final scoreText = f.scoreSummary ?? f.score?.summary;
    final homeWon = f.winnerSide == 'home';
    final awayWon = f.winnerSide == 'away';
    final next = f.next == null ? null : bracket.byId[f.next!.matchId];
    final timeLine = f.isScheduled
        ? '${formatEventTime(f.scheduledTime!, widget.zone)} • ${f.venue ?? 'TBD'}'
        : 'Unscheduled';

    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: widget.onTap != null
            ? () => widget.onTap!(f)
            : () => Navigator.pushNamed(
                context,
                '/${bracket.sport.root}/publicFixtures/${f.id}',
              ),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                '$roundName ${f.position} • $statusText',
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: Theme.of(context).colorScheme.primary,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 6),
              Row(
                children: [
                  Expanded(
                    child: Text(
                      homeWon ? '$homeText (Winner)' : homeText,
                      style: TextStyle(
                        fontWeight: homeWon
                            ? FontWeight.bold
                            : FontWeight.normal,
                      ),
                    ),
                  ),
                ],
              ),
              const Divider(height: 18),
              Row(
                children: [
                  Expanded(
                    child: Text(
                      awayWon ? '$awayText (Winner)' : awayText,
                      style: TextStyle(
                        fontWeight: awayWon
                            ? FontWeight.bold
                            : FontWeight.normal,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Text(timeLine, style: Theme.of(context).textTheme.bodySmall),
              if (scoreText != null) ...[
                const SizedBox(height: 4),
                Text(scoreText, style: Theme.of(context).textTheme.titleSmall),
              ] else if (f.status == 'waiting' || f.status == 'ready') ...[
                const SizedBox(height: 4),
                const Text('Score pending'),
              ],
              if (f.outcome != null) Text(f.outcome!),
              if (next != null)
                Padding(
                  padding: const EdgeInsets.only(top: 10),
                  child: Row(
                    children: [
                      Icon(
                        Icons.subdirectory_arrow_right,
                        size: 18,
                        color: Theme.of(context).colorScheme.primary,
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          'Winner to ${roundLabel(next.round, bracket.totalRounds)} ${next.position}',
                          style: Theme.of(context).textTheme.labelMedium,
                        ),
                      ),
                    ],
                  ),
                ),
              if (widget.trailingBuilder != null) widget.trailingBuilder!(f),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bracket = widget.bracket;
    final byes = bracket.byeNotes;
    return LayoutBuilder(
      builder: (context, constraints) {
        final wide = constraints.maxWidth >= 270;
        final useHorizontal = wide && horizontal;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (wide)
              Align(
                alignment: Alignment.centerRight,
                child: SegmentedButton<bool>(
                  segments: const [
                    ButtonSegment(value: false, label: Text('Rounds')),
                    ButtonSegment(value: true, label: Text('Bracket')),
                  ],
                  selected: {horizontal},
                  onSelectionChanged: (s) =>
                      setState(() => horizontal = s.first),
                ),
              ),
            if (byes.isNotEmpty) ...[
              const SizedBox(height: 8),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'First-round byes',
                        style: Theme.of(context).textTheme.titleSmall,
                      ),
                      for (final note in byes) Text(note),
                    ],
                  ),
                ),
              ),
            ],
            if (useHorizontal)
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    for (int r = 1; r <= bracket.totalRounds; r++)
                      if (bracket.roundFixtures(r).isNotEmpty)
                        SizedBox(
                          width: 280,
                          child: Padding(
                            padding: const EdgeInsets.only(right: 12),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Semantics(
                                  header: true,
                                  child: heading(
                                    context,
                                    roundLabel(r, bracket.totalRounds),
                                  ),
                                ),
                                for (final f in bracket.roundFixtures(r))
                                  matchCard(context, f),
                              ],
                            ),
                          ),
                        ),
                  ],
                ),
              )
            else
              for (int r = 1; r <= bracket.totalRounds; r++)
                if (bracket.roundFixtures(r).isNotEmpty) ...[
                  Semantics(
                    header: true,
                    child: heading(context, roundLabel(r, bracket.totalRounds)),
                  ),
                  for (final f in bracket.roundFixtures(r))
                    matchCard(context, f),
                ],
          ],
        );
      },
    );
  }
}

class ScheduleView extends StatelessWidget {
  final LiveBracket bracket;
  final String zone;
  const ScheduleView({super.key, required this.bracket, required this.zone});

  Widget row(BuildContext context, LiveFixture f) {
    final home = f.slotLabel(true, bracket.byId, bracket.totalRounds);
    final away = f.slotLabel(false, bracket.byId, bracket.totalRounds);
    final roundName = roundLabel(f.round, bracket.totalRounds);
    final time = f.isScheduled
        ? '${formatEventTime(f.scheduledTime!, zone)} • ${f.venue ?? 'TBD'} ($zone)'
        : 'Time and playing area not assigned yet';
    return Card(
      child: ListTile(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('$home vs $away'),
            if (f.scoreSummary != null)
              Text(
                f.scoreSummary!,
                style: TextStyle(
                  color: Theme.of(context).colorScheme.primary,
                  fontWeight: FontWeight.bold,
                ),
              ),
          ],
        ),
        subtitle: Text(
          '$roundName ${f.position} • ${matchStatusLabel(f.status)}\n$time',
        ),
        trailing: const Icon(Icons.chevron_right_rounded),
        onTap: () => Navigator.pushNamed(
          context,
          '/${bracket.sport.root}/publicFixtures/${f.id}',
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final scheduled = bracket.scheduledFixtures;
    final unscheduled = bracket.unscheduledFixtures;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(header: true, child: heading(context, 'Scheduled')),
        if (scheduled.isEmpty) const Text('No matches scheduled yet.'),
        for (final f in scheduled) row(context, f),
        if (unscheduled.isNotEmpty) ...[
          Semantics(header: true, child: heading(context, 'Unscheduled')),
          for (final f in unscheduled) row(context, f),
        ],
      ],
    );
  }
}

class OrganizerBracketPage extends StatefulWidget {
  final SportsRepository repo;
  final String tournamentId;
  const OrganizerBracketPage({
    super.key,
    required this.repo,
    required this.tournamentId,
  });

  @override
  State<OrganizerBracketPage> createState() => _OrganizerBracketState();
}

class _OrganizerBracketState extends State<OrganizerBracketPage> {
  bool busy = false;
  String? message;
  String? error;

  SportsRepository get repo => widget.repo;
  DocumentReference<Fields> get eventRef =>
      repo.db.doc('${repo.sport.root}/tournaments/${widget.tournamentId}');

  Future<void> run(Future<String?> Function() action) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
      message = null;
    });
    try {
      final result = await action();
      if (mounted && result != null) setState(() => message = result);
    } on FormatException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) {
        setState(
          () => error = 'Could not confirm this change. Refresh and retry.',
        );
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> confirmGenerateDraw(Fields event) => run(() async {
    final count = event['confirmedCount'] as int;
    final size = 1 << (count - 1).bitLength;
    final byes = size - count;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Generate draw?'),
        content: Text(
          'This creates one immutable single-elimination draw using a server shuffle.\n\n'
          'Teams: $count\n'
          'Playable matches: ${count - 1}\n'
          'First-round byes: $byes\n\n'
          'You cannot reroll or regenerate the draw afterward.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c, false),
            child: const Text('Go back'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(c, true),
            child: const Text('Generate once'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return null;
    final res = await repo.generateDraw(widget.tournamentId);
    return "Draw created (${res['matchCount']} matches). Review before publishing.";
  });

  Future<void> confirmPublish(Fields event) => run(() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Publish bracket?'),
        content: const Text(
          'All fixtures will become publicly visible in the event bracket. '
          'Private roster snapshots and organizer IDs stay hidden.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c, false),
            child: const Text('Go back'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(c, true),
            child: const Text('Publish bracket'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return null;
    final res = await repo.publishBracket(
      widget.tournamentId,
      event['revision'] as int,
      event['bracketVersion'] as int,
    );
    return "Published ${res['publishedFixtureCount']} fixtures.";
  });

  Future<void> editSchedule(
    LiveFixture f,
    Fields event,
    LiveBracket bracket,
  ) => run(() async {
    final zone = (event['timeZone'] as String?) ?? 'Asia/Kolkata';
    final eventStart = (event['startsAt'] as Timestamp).toDate();
    final predNotes = <String>[];
    for (final slot in [f.home, f.away]) {
      if (slot is PublicWinnerSlot) {
        final src = bracket.byId[slot.matchId];
        if (src != null) {
          predNotes.add(
            src.isScheduled
                ? 'After ${roundLabel(src.round, bracket.totalRounds)} ${src.position} (ends ${formatEventTime(src.endsAt!, zone)})'
                : 'After ${roundLabel(src.round, bracket.totalRounds)} ${src.position} (unscheduled)',
          );
        }
      }
    }
    String? succNote;
    if (f.next != null) {
      final dst = bracket.byId[f.next!.matchId];
      if (dst != null && dst.isScheduled) {
        succNote =
            'Before ${roundLabel(dst.round, bracket.totalRounds)} ${dst.position} (starts ${formatEventTime(dst.scheduledTime!, zone)})';
      }
    }
    DateTime startWall = wall(f.scheduledTime ?? eventStart, zone);
    DateTime endWall = wall(
      f.endsAt ?? (f.scheduledTime ?? eventStart).add(const Duration(hours: 1)),
      zone,
    );
    final areaController = TextEditingController(text: f.venue ?? '');
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, refresh) {
          Future<void> pick(bool isEnd) async {
            final current = isEnd ? endWall : startWall;
            final now = wall(DateTime.now(), zone);
            final first = DateTime(now.year - 1, 1, 1);
            final last = DateTime(now.year + 10, 12, 31);
            final date = await showDatePicker(
              context: c,
              initialDate: DateTime(current.year, current.month, current.day),
              firstDate: first,
              lastDate: last,
            );
            if (date == null || !c.mounted) return;
            final time = await showTimePicker(
              context: c,
              initialTime: TimeOfDay.fromDateTime(current),
            );
            if (time == null || !c.mounted) return;
            final picked = DateTime.utc(
              date.year,
              date.month,
              date.day,
              time.hour,
              time.minute,
            );
            refresh(() {
              if (isEnd) {
                endWall = picked;
              } else {
                startWall = picked;
              }
            });
          }

          return AlertDialog(
            scrollable: true,
            title: Text('Schedule match • $zone'),
            content: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (predNotes.isNotEmpty || succNote != null) ...[
                  for (final note in predNotes)
                    Text(note, style: Theme.of(c).textTheme.bodySmall),
                  if (succNote != null)
                    Text(succNote, style: Theme.of(c).textTheme.bodySmall),
                  const SizedBox(height: 8),
                ],
                TextField(
                  controller: areaController,
                  decoration: const InputDecoration(
                    labelText: 'Playing area / court / pitch',
                  ),
                ),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Start time'),
                  subtitle: Text(clock(startWall)),
                  onTap: () => pick(false),
                ),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('End time'),
                  subtitle: Text(clock(endWall)),
                  onTap: () => pick(true),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(c, false),
                child: const Text('Cancel'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(c, true),
                child: const Text('Save schedule'),
              ),
            ],
          );
        },
      ),
    );
    final area = areaController.text.trim();
    areaController.dispose();
    if (ok != true || !mounted) return null;
    if (area.length < 2) {
      throw const FormatException('Enter a playing area name.');
    }
    if (!endWall.isAfter(startWall)) {
      throw const FormatException('End time must be after start time.');
    }
    await repo.scheduleMatch(
      f.id,
      version: f.version,
      bracketVersion: f.bracketVersion,
      startsAt: instant(startWall, zone),
      endsAt: instant(endWall, zone),
      playingArea: area,
    );
    return 'Schedule saved.';
  });

  Future<void> pauseForReview(LiveFixture f) => run(() async {
    final reason = await showReasonDialog(
      context,
      title: 'Pause play for review?',
      message:
          'Scoring will freeze immediately for the assigned scorer until you resume this match.',
      label: 'Reason for interruption',
      confirmLabel: 'Pause match',
    );
    if (reason == null || !mounted) return null;
    await repo.markReview(f.id, version: f.version, reason: reason);
    return 'Scoring paused. Resume the match once the issue is resolved.';
  });

  Future<void> resolveReview(LiveFixture f) => run(() async {
    var reason = '';
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, refresh) => AlertDialog(
          scrollable: true,
          title: const Text('Resume play with the current score?'),
          content: TextField(
            maxLength: 300,
            decoration: const InputDecoration(labelText: 'Resolution reason'),
            onChanged: (v) => refresh(() => reason = v.trim()),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: reason.length < 2
                  ? null
                  : () => Navigator.pop(c, true),
              child: const Text('Resume match'),
            ),
          ],
        ),
      ),
    );
    if (ok != true || !mounted) return null;
    await repo.commands.send(
      '${repo.sport.root}/matches/${f.id}/resolveReview',
      {'version': f.version, 'reason': reason},
    );
    return 'Play resumed with the existing score and lineup.';
  });

  Future<void> manageScorer(LiveFixture f) => run(() async {
    final choice = await showDialog<({String uid, bool assign})>(
      context: context,
      builder: (c) => AlertDialog(
        scrollable: true,
        title: const Text('Match scorer'),
        content: SizedBox(
          width: 340,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (f.scorerUid != null)
                ListTile(
                  title: const Text('Revoke current scorer'),
                  onTap: () =>
                      Navigator.pop(c, (uid: f.scorerUid!, assign: false)),
                ),
              ListTile(
                title: const Text('Assign myself'),
                onTap: () => Navigator.pop(c, (uid: repo.uid, assign: true)),
              ),
              const Text(
                'Other verified users can volunteer from a published match. Selecting a new scorer replaces the current one.',
              ),
              Pages(
                eventRef.collection('scorerCandidates'),
                (row) => ListTile(
                  title: Text(row['displayName']),
                  subtitle: Text(
                    'Volunteer • ${row.id.substring(0, row.id.length.clamp(0, 6))}',
                  ),
                  onTap: () => Navigator.pop(c, (uid: row.id, assign: true)),
                ),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c),
            child: const Text('Cancel'),
          ),
        ],
      ),
    );
    if (choice == null || !mounted) return null;
    final (:uid, :assign) = choice;
    final scorerUid = uid;
    if (f.scorerUid != null && (!assign || scorerUid != f.scorerUid)) {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: Text(
            assign ? 'Replace current scorer?' : 'Revoke current scorer?',
          ),
          content: Text(
            assign
                ? 'The current scorer will lose live scoring access immediately.'
                : 'The current scorer will lose live scoring access immediately until a scorer is assigned again.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(c, true),
              child: Text(assign ? 'Replace scorer' : 'Revoke scorer'),
            ),
          ],
        ),
      );
      if (confirmed != true || !mounted) return null;
    }
    await repo.setScorer(
      f.id,
      version: f.version,
      scorerUid: scorerUid,
      assign: assign,
    );
    return assign ? 'Scorer assigned.' : 'Scorer revoked.';
  });

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Manage bracket')),
      body: SafeArea(
        child: StreamBuilder<DocumentSnapshot<Fields>>(
          stream: eventRef.snapshots(includeMetadataChanges: true),
          builder: (context, snap) {
            if (snap.hasError) {
              return const Center(child: Text('Unable to load tournament.'));
            }
            if (!snap.hasData) {
              return const Center(child: CircularProgressIndicator());
            }
            final event = snap.requireData.data();
            if (event == null) {
              return const Center(child: Text('Tournament not found.'));
            }
            final count = event['confirmedCount'] as int? ?? 0;
            final drawn = event['drawStatus'] == 'committed';
            final published = event['bracketPublished'] == true;
            final version = event['bracketVersion'] as int? ?? 1;
            final zone = (event['timeZone'] as String?) ?? 'Asia/Kolkata';

            return ListView(
              padding: const EdgeInsets.all(16),
              children: [
                ArenaBanner(
                  label: 'Tournament management',
                  icon: Icons.account_tree_outlined,
                  title: event['name'] as String,
                  detail:
                      '$count confirmed • '
                      '${drawn ? (published ? 'Bracket published' : 'Draw ready (private)') : 'No draw yet'}',
                ),
                const SizedBox(height: 8),
                const Text(
                  'Publish the bracket and assign a scorer before starting a scheduled match.',
                ),
                if (busy) const LinearProgressIndicator(),
                if (message != null)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Text(message!),
                  ),
                if (error != null)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Text(
                      error!,
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                  ),
                const SizedBox(height: 12),
                championBanner(context, event),
                if (!drawn) ...[
                  if (count < 2)
                    const Card(
                      child: Padding(
                        padding: EdgeInsets.all(14),
                        child: Text(
                          'Draw unavailable. At least two confirmed teams are required. '
                          'With zero teams you can cancel the event. With one team, operator review is required.',
                        ),
                      ),
                    )
                  else if (commandsEnabled)
                    FilledButton.icon(
                      onPressed: busy ? null : () => confirmGenerateDraw(event),
                      icon: const Icon(Icons.account_tree),
                      label: const Text('Generate draw'),
                    ),
                ] else ...[
                  if (!published && commandsEnabled)
                    FilledButton.icon(
                      onPressed: busy ? null : () => confirmPublish(event),
                      icon: const Icon(Icons.publish),
                      label: const Text('Publish bracket'),
                    ),
                  const SizedBox(height: 12),
                  StreamBuilder<QuerySnapshot<Fields>>(
                    stream: repo
                        .fixtureSummaries(widget.tournamentId)
                        .limit(30)
                        .snapshots(includeMetadataChanges: true),
                    builder: (context, fSnap) {
                      if (fSnap.hasError) {
                        return const Text(
                          'Unable to load private bracket preview.',
                        );
                      }
                      if (!fSnap.hasData) {
                        return const LinearProgressIndicator();
                      }
                      final rows = fSnap.requireData.docs
                          .map((d) => d.data())
                          .toList();
                      try {
                        final bracket = LiveBracket.parse(
                          repo.sport,
                          widget.tournamentId,
                          version,
                          rows,
                        );
                        return BracketView(
                          bracket: bracket,
                          zone: zone,
                          onTap: (_) {},
                          trailingBuilder: (f) => Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                f.hasScorer
                                    ? 'Scorer assigned'
                                    : 'No scorer assigned',
                                style: Theme.of(context).textTheme.bodySmall,
                              ),
                              if (commandsEnabled && f.status == 'finalized')
                                TextButton(
                                  onPressed: busy
                                      ? null
                                      : () => Navigator.push(
                                          context,
                                          MaterialPageRoute<void>(
                                            builder: (_) =>
                                                PlayHistory(repo, f.id),
                                          ),
                                        ),
                                  child: Text(
                                    event['competitionStatus'] == 'completed'
                                        ? 'Result history'
                                        : 'Review or correct result',
                                  ),
                                ),
                              for (final summary in rows.where(
                                (r) =>
                                    r['id'] == f.id &&
                                    (r['reviewReason'] != null ||
                                        ((r['reviewHistory'] as List?)
                                                ?.isNotEmpty ??
                                            false)),
                              )) ...[
                                if (summary['reviewReason'] != null) ...[
                                  Text(
                                    "Review ${summary['reviewCount']} · ${summary['reviewReason']}",
                                  ),
                                  if (summary['reviewedAt'] is Timestamp)
                                    Text(
                                      (summary['reviewedAt'] as Timestamp)
                                          .toDate()
                                          .toLocal()
                                          .toString(),
                                    ),
                                ],
                                for (final past
                                    in summary['reviewHistory'] ?? [])
                                  Text(
                                    "Previous review · ${past['reason']} → ${past['resolution']}",
                                  ),
                              ],
                              if (commandsEnabled && f.status != 'finalized')
                                Wrap(
                                  spacing: 8,
                                  children: [
                                    if (f.status == 'inProgress')
                                      TextButton(
                                        onPressed: busy
                                            ? null
                                            : () => pauseForReview(f),
                                        child: const Text('Pause for review'),
                                      ),
                                    if (f.status == 'review')
                                      TextButton(
                                        onPressed: busy
                                            ? null
                                            : () => resolveReview(f),
                                        child: const Text('Resume match'),
                                      ),
                                    if (!f.scheduleLocked)
                                      TextButton(
                                        onPressed: busy
                                            ? null
                                            : () => editSchedule(
                                                f,
                                                event,
                                                bracket,
                                              ),
                                        child: Text(
                                          f.isScheduled
                                              ? 'Reschedule'
                                              : 'Schedule',
                                        ),
                                      ),
                                    TextButton(
                                      onPressed: busy
                                          ? null
                                          : () => manageScorer(f),
                                      child: const Text('Scorer'),
                                    ),
                                  ],
                                ),
                            ],
                          ),
                        );
                      } catch (_) {
                        return const Text('Unable to parse bracket summary.');
                      }
                    },
                  ),
                ],
              ],
            );
          },
        ),
      ),
    );
  }
}

class PublicFixturePage extends StatefulWidget {
  final Sport sport;
  final String id;
  const PublicFixturePage(this.sport, this.id, {super.key});

  @override
  State<PublicFixturePage> createState() => _PublicFixtureState();
}

class _PublicFixtureState extends State<PublicFixturePage> {
  bool busy = false;
  String? error;
  int tab = 0;

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AuthBloc>().state;
    final db = context.read<FirebaseService>().firestore;
    final auth = context.read<FirebaseService>().auth;
    final uid = user is AuthAuthenticated ? user.user.uid : null;
    final repo = uid != null
        ? SportsRepository(db, uid, widget.sport, LocalCommands(auth, uid))
        : null;

    return Scaffold(
      appBar: AppBar(title: Text('${widget.sport.label} match')),
      body: SafeArea(
        child: StreamBuilder<DocumentSnapshot<Fields>>(
          stream: db
              .doc('${widget.sport.root}/publicFixtures/${widget.id}')
              .snapshots(includeMetadataChanges: true),
          builder: (context, snapshot) {
            if (snapshot.hasError) {
              return const Center(child: Text('Match unavailable.'));
            }
            if (!snapshot.hasData) {
              return const Center(child: CircularProgressIndicator());
            }
            final data = snapshot.requireData.data();
            if (data == null) {
              return const Center(child: Text('Match unavailable.'));
            }
            try {
              final f = LiveFixture.parse(widget.sport, data);
              final zone = data['timeZone'] as String?;
              final homeText = f.homeName != null
                  ? '${f.homeSeed != null ? '#${f.homeSeed} ' : ''}${f.homeName}'
                  : 'TBD';
              final awayText = f.awayName != null
                  ? '${f.awaySeed != null ? '#${f.awaySeed} ' : ''}${f.awayName}'
                  : 'TBD';
              final scoreText = f.scoreSummary ?? f.score?.summary;
              const hasLiveScoring = true;
              final isVolleyball = widget.sport == Sport.volleyball;
              final isBasketball = widget.sport == Sport.basketball;
              final isCricket = widget.sport == Sport.cricket;
              final cricketMeta = isCricket ? f.liveMeta : null;
              final thisOver = ((cricketMeta?['thisOver'] as List?) ?? const [])
                  .cast<String>();
              final firstInn = cricketMeta?['firstInnings'] as Fields?;
              final secondInn = cricketMeta?['secondInnings'] as Fields?;
              final overRuns =
                  (((secondInn ?? firstInn)?['overRuns'] as List?) ?? const [])
                      .cast<int>();
              final fow =
                  (((secondInn ?? firstInn)?['fallOfWickets'] as List?) ??
                          const [])
                      .cast<Fields>();
              final superOvers =
                  ((cricketMeta?['superOvers'] as List?) ?? const [])
                      .cast<Fields>();
              final completedSets =
                  ((f.liveMeta?['completedSets'] as List?) ?? const [])
                      .cast<Fields>();
              final quarters = ((f.liveMeta?['quarters'] as List?) ?? const [])
                  .cast<Fields>();
              final overtimes =
                  ((f.liveMeta?['overtimes'] as List?) ?? const [])
                      .cast<Fields>();
              final homeTotalFouls = f.liveMeta?['homeTotalFouls'] as int?;
              final awayTotalFouls = f.liveMeta?['awayTotalFouls'] as int?;
              final homeToLeft = f.liveMeta?['homeTimeoutsLeft'] as int?;
              final awayToLeft = f.liveMeta?['awayTimeoutsLeft'] as int?;
              final servingSide = f.liveMeta?['servingSide'] as String?;
              final kicks =
                  ((f.liveMeta?['shootoutKicks'] as List?) ?? const [])
                      .cast<Fields>();
              return ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  if (snapshot.requireData.metadata.isFromCache)
                    const ArenaNotice('Cached match • Waiting for server'),
                  ArenaScoreboard(
                    accent: widget.sport.accent,
                    builder: (context) => Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          if (f.status == 'inProgress' &&
                              !snapshot.requireData.metadata.isFromCache)
                            const Align(
                              alignment: Alignment.centerLeft,
                              child: Chip(label: Text('●  LIVE')),
                            ),
                          Text(
                            f.periodLabel != null
                                ? '${matchStatusLabel(f.status)} • ${f.periodLabel}'
                                : matchStatusLabel(f.status),
                          ),
                          if (f.status == 'finalized' &&
                              f.resultRevision > 1) ...[
                            const SizedBox(height: 6),
                            Chip(
                              avatar: const Icon(Icons.history_edu, size: 16),
                              label: Text(
                                'Corrected • Rev ${f.resultRevision}',
                              ),
                            ),
                          ],
                          const SizedBox(height: 8),
                          Text(
                            '$homeText vs $awayText',
                            style: Theme.of(context).textTheme.titleLarge,
                          ),
                          const SizedBox(height: 8),
                          Text(
                            f.isScheduled
                                ? zone != null && zones.containsKey(zone)
                                      ? '${formatEventTime(f.scheduledTime!, zone)} $zone • ${f.venue ?? "TBD"}'
                                      : 'Tournament time zone unavailable'
                                : 'Unscheduled',
                          ),
                          const SizedBox(height: 12),
                          if (scoreText != null)
                            Text(
                              scoreText,
                              style: Theme.of(context).textTheme.headlineMedium,
                            )
                          else
                            const Text('Score pending'),
                          if (f.outcome != null) ...[
                            const SizedBox(height: 8),
                            Text(f.outcome!),
                          ],
                          if (f.winnerName != null) ...[
                            const SizedBox(height: 8),
                            Text('Winner: ${f.winnerName}'),
                          ],
                          if (isVolleyball &&
                              f.status == 'inProgress' &&
                              servingSide != null) ...[
                            const SizedBox(height: 6),
                            Row(
                              children: [
                                const Icon(Icons.sports_volleyball, size: 16),
                                const SizedBox(width: 6),
                                Flexible(
                                  child: Text(
                                    'Serving: ${servingSide == 'home' ? homeText : awayText}',
                                  ),
                                ),
                              ],
                            ),
                          ],
                          if (isVolleyball && completedSets.isNotEmpty) ...[
                            const SizedBox(height: 8),
                            Wrap(
                              spacing: 8,
                              runSpacing: 4,
                              children: [
                                for (int i = 0; i < completedSets.length; i++)
                                  Chip(
                                    label: Text(
                                      "S${i + 1}: ${completedSets[i]['home']}-${completedSets[i]['away']}",
                                    ),
                                  ),
                              ],
                            ),
                          ],
                          if (isBasketball &&
                              (homeTotalFouls != null ||
                                  quarters.isNotEmpty ||
                                  overtimes.isNotEmpty)) ...[
                            const SizedBox(height: 8),
                            Wrap(
                              spacing: 8,
                              runSpacing: 4,
                              children: [
                                if (homeTotalFouls != null &&
                                    awayTotalFouls != null)
                                  Chip(
                                    label: Text(
                                      'Fouls: $homeTotalFouls-$awayTotalFouls',
                                    ),
                                  ),
                                if (homeToLeft != null && awayToLeft != null)
                                  Chip(
                                    label: Text(
                                      'TO left: $homeToLeft-$awayToLeft',
                                    ),
                                  ),
                                for (int i = 0; i < quarters.length; i++)
                                  Chip(
                                    label: Text(
                                      "Q${i + 1}: ${quarters[i]['home']}-${quarters[i]['away']}",
                                    ),
                                  ),
                                for (int i = 0; i < overtimes.length; i++)
                                  Chip(
                                    label: Text(
                                      "OT${i + 1}: ${overtimes[i]['home']}-${overtimes[i]['away']}",
                                    ),
                                  ),
                              ],
                            ),
                          ],
                          if (isCricket && cricketMeta != null) ...[
                            const SizedBox(height: 8),
                            if (cricketMeta['freeHitNext'] == true)
                              const Padding(
                                padding: EdgeInsets.only(bottom: 6),
                                child: Chip(
                                  avatar: Icon(Icons.bolt, size: 16),
                                  label: Text('FREE HIT'),
                                ),
                              ),
                            Wrap(
                              spacing: 6,
                              runSpacing: 4,
                              children: [
                                if (cricketMeta['requiredRuns'] != null &&
                                    cricketMeta['ballsRemaining'] != null)
                                  Chip(
                                    label: Text(
                                      "Need ${cricketMeta['requiredRuns']} off ${cricketMeta['ballsRemaining']}b • RRR ${cricketMeta['requiredRate'] ?? '0.00'}",
                                    ),
                                  ),
                                if (cricketMeta['runRate'] is String)
                                  Chip(
                                    label: Text("RR ${cricketMeta['runRate']}"),
                                  ),
                                for (final b in thisOver) Chip(label: Text(b)),
                              ],
                            ),
                            if (overRuns.isNotEmpty) ...[
                              const SizedBox(height: 8),
                              Text(
                                'Over runs',
                                style: Theme.of(context).textTheme.labelLarge,
                              ),
                              Wrap(
                                spacing: 4,
                                runSpacing: 4,
                                crossAxisAlignment: WrapCrossAlignment.end,
                                children: [
                                  for (int i = 0; i < overRuns.length; i++)
                                    Column(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Container(
                                          width: 14,
                                          height: (overRuns[i] * 2.5 + 4).clamp(
                                            4,
                                            48,
                                          ),
                                          color: Theme.of(
                                            context,
                                          ).colorScheme.primary,
                                        ),
                                        Text(
                                          '${i + 1}',
                                          style: Theme.of(
                                            context,
                                          ).textTheme.labelSmall,
                                        ),
                                      ],
                                    ),
                                ],
                              ),
                            ],
                            if (fow.isNotEmpty) ...[
                              const SizedBox(height: 6),
                              Text(
                                "FoW: ${fow.map((x) => "${x['wicket']}-${x['runs']} (${(x['legalBalls'] as int) ~/ 6}.${(x['legalBalls'] as int) % 6})").join(', ')}",
                                style: Theme.of(context).textTheme.bodySmall,
                              ),
                            ],
                            if (superOvers.isNotEmpty) ...[
                              const SizedBox(height: 6),
                              for (final so in superOvers)
                                Text(
                                  "Super Over ${so['round']}: ${so['firstRuns']}/${so['firstWickets']} vs ${so['secondRuns']}/${so['secondWickets']}",
                                  style: Theme.of(context).textTheme.bodySmall,
                                ),
                            ],
                          ],
                          if (kicks.isNotEmpty) ...[
                            const SizedBox(height: 8),
                            Text(
                              'Penalties',
                              style: Theme.of(context).textTheme.labelLarge,
                            ),
                            for (final k in kicks)
                              Text(
                                "${k['side'] == 'home' ? homeText : awayText}: ${k['playerName']} — ${k['scored'] == true ? 'SCORED' : 'MISSED'}",
                              ),
                          ],
                        ],
                      ),
                    ),
                  ),
                  if (hasLiveScoring &&
                      (f.eventSeq > 0 || f.status == 'finalized')) ...[
                    const SizedBox(height: 8),
                    SegmentedButton<int>(
                      showSelectedIcon: false,
                      segments: const [
                        ButtonSegment(value: 0, label: Text('Summary')),
                        ButtonSegment(value: 1, label: Text('Timeline')),
                        ButtonSegment(value: 2, label: Text('Stats')),
                      ],
                      selected: {tab},
                      onSelectionChanged: (s) => setState(() => tab = s.first),
                    ),
                    const SizedBox(height: 12),
                  ],
                  if (tab == 1 && hasLiveScoring && repo != null)
                    MatchTimelineTab(
                      key: ValueKey((f.id, f.version)),
                      repo: repo,
                      matchId: f.id,
                      tournamentId: f.tournamentId,
                      bracketVersion: f.bracketVersion,
                    )
                  else if (tab == 2 && hasLiveScoring && repo != null)
                    MatchStatsTab(
                      key: ValueKey((f.id, f.version)),
                      repo: repo,
                      matchId: f.id,
                      tournamentId: f.tournamentId,
                      bracketVersion: f.bracketVersion,
                    )
                  else ...[
                    if (error != null)
                      Text(
                        error!,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.error,
                        ),
                      ),
                    if (busy) const LinearProgressIndicator(),
                    if (repo != null &&
                        commandsEnabled &&
                        (f.status == 'ready' || f.status == 'inProgress'))
                      StreamBuilder<Fields?>(
                        stream: repo.myAssignment(f.id),
                        builder: (context, assignSnap) {
                          final assigned = assignSnap.data?['active'] == true;
                          if (!assigned) return const SizedBox.shrink();
                          return Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              const SizedBox(height: 12),
                              if (f.status == 'ready')
                                FilledButton(
                                  onPressed:
                                      busy ||
                                          !f.isScheduled ||
                                          snapshot
                                              .requireData
                                              .metadata
                                              .isFromCache
                                      ? null
                                      : () async {
                                          setState(() {
                                            busy = true;
                                            error = null;
                                          });
                                          try {
                                            await repo.startMatch(
                                              f.id,
                                              version: f.version,
                                            );
                                          } on FormatException catch (e) {
                                            if (mounted) {
                                              setState(() => error = e.message);
                                            }
                                          } catch (_) {
                                            if (mounted) {
                                              setState(
                                                () => error =
                                                    "Unable to confirm the start. Refresh and retry.",
                                              );
                                            }
                                          } finally {
                                            if (mounted) {
                                              setState(() => busy = false);
                                            }
                                          }
                                        },
                                  child: const Text('Start match'),
                                ),
                              if (f.status == 'review')
                                const Padding(
                                  padding: EdgeInsets.symmetric(vertical: 8),
                                  child: Text(
                                    'Match is paused for review. Only the event organizer can resume scoring.',
                                  ),
                                ),
                              if (f.status == 'inProgress' && hasLiveScoring)
                                FilledButton.icon(
                                  onPressed: () =>
                                      open(context, switch (widget.sport) {
                                        Sport.volleyball =>
                                          VolleyballLiveScorerPage(
                                            repo: repo,
                                            matchId: f.id,
                                          ),
                                        Sport.basketball =>
                                          BasketballLiveScorerPage(
                                            repo: repo,
                                            matchId: f.id,
                                          ),
                                        Sport.cricket => CricketLiveScorerPage(
                                          repo: repo,
                                          matchId: f.id,
                                        ),
                                        _ => FootballLiveScorerPage(
                                          repo: repo,
                                          matchId: f.id,
                                        ),
                                      }),
                                  icon: Icon(widget.sport.icon),
                                  label: const Text('Open live scorer'),
                                ),
                            ],
                          );
                        },
                      ),
                    if (repo != null &&
                        commandsEnabled &&
                        user is AuthAuthenticated &&
                        f.status != 'finalized')
                      StreamBuilder<DocumentSnapshot<Fields>>(
                        stream: repo.db
                            .doc(
                              '${repo.sport.root}/tournaments/${f.tournamentId}/scorerCandidates/${repo.uid}',
                            )
                            .snapshots(),
                        builder: (context, snap) {
                          final doc = snap.data;
                          if (doc == null || snap.hasError) {
                            return const SizedBox.shrink();
                          }
                          return Column(
                            children: [
                              const SizedBox(height: 8),
                              const Text(
                                'Volunteering shares your profile name with this event’s organizer. Leaving the list does not revoke existing assignments.',
                              ),
                              OutlinedButton(
                                onPressed: busy || doc.metadata.isFromCache
                                    ? null
                                    : () async {
                                        setState(() {
                                          busy = true;
                                          error = null;
                                        });
                                        try {
                                          if (doc.exists) {
                                            await doc.reference.delete();
                                          } else {
                                            await doc.reference.set({
                                              'uid': repo.uid,
                                              'displayName': user.user.name,
                                            });
                                          }
                                        } catch (_) {
                                          if (mounted) {
                                            setState(
                                              () => error =
                                                  'Could not update scorer availability.',
                                            );
                                          }
                                        } finally {
                                          if (mounted) {
                                            setState(() => busy = false);
                                          }
                                        }
                                      },
                                child: Text(
                                  doc.exists
                                      ? 'Leave volunteer list'
                                      : 'Volunteer to score',
                                ),
                              ),
                            ],
                          );
                        },
                      ),
                  ],
                ],
              );
            } catch (_) {
              return const Center(child: Text('Unsupported match record.'));
            }
          },
        ),
      ),
    );
  }
}
