import '../../core/widgets/arena_ui.dart';
import '../../core/constants/app_colors.dart';
import 'package:flutter/material.dart';
import '../domain.dart';
import '../repository.dart';
import 'scoring_controller.dart';
import 'scoring_shell.dart';

class FootballLiveScorerPage extends StatefulWidget {
  final SportsRepository repo;
  final String matchId;
  const FootballLiveScorerPage({
    super.key,
    required this.repo,
    required this.matchId,
  });

  @override
  State<FootballLiveScorerPage> createState() => _FootballLiveScorerState();
}

class _FootballLiveScorerState extends State<FootballLiveScorerPage> {
  late final ScoringController controller = ScoringController(
    widget.repo,
    widget.matchId,
  );
  int minute = 1;
  int stoppage = 0;

  @override
  void initState() {
    super.initState();
    controller.addListener(_onUpdate);
    controller.load();
  }

  void _onUpdate() {
    if (!mounted) return;
    setState(() {});
    if (controller.permissionLost) exitRevokedScorer(context);
  }

  @override
  void dispose() {
    controller.removeListener(_onUpdate);
    controller.dispose();
    super.dispose();
  }

  List<Fields> _players(String side) =>
      (((side == 'home' ? controller.home : controller.away)['players']
                  as List?) ??
              const [])
          .cast<Fields>();

  Fields _teamState(String side) =>
      (controller.scoringState[side] as Fields?) ?? const {};

  String _playerName(String side, String id) {
    final p = _players(side).where((e) => e['playerId'] == id).firstOrNull;
    if (p == null) return id;
    return "#${p['jerseyNumber']} ${p['displayName']}";
  }

  Future<String?> _pickPlayer(
    String title,
    List<Fields> options, {
    bool optional = false,
  }) {
    return showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      builder: (c) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.all(16),
          children: [
            Text(title, style: Theme.of(c).textTheme.titleMedium),
            const SizedBox(height: 8),
            if (optional)
              ListTile(
                title: const Text('None'),
                onTap: () => Navigator.pop(c, ''),
              ),
            for (final p in options)
              ListTile(
                leading: CircleAvatar(child: Text('${p['jerseyNumber']}')),
                title: Text(p['displayName'] as String),
                subtitle: Text(p['role'] as String),
                onTap: () => Navigator.pop(c, p['playerId'] as String),
              ),
          ],
        ),
      ),
    );
  }

  Future<void> _recordGoal(String side, {bool ownGoal = false}) async {
    final ts = _teamState(side);
    final onPitch = ((ts['onPitch'] as List?) ?? const []).cast<String>();
    final sentOff = ((ts['sentOff'] as List?) ?? const []).cast<String>();
    final eligible = _players(side)
        .where(
          (p) =>
              onPitch.contains(p['playerId']) &&
              !sentOff.contains(p['playerId']),
        )
        .toList();
    final scorer = await _pickPlayer(
      ownGoal ? 'Own goal by player' : 'Goal scorer',
      eligible,
    );
    if (scorer == null || scorer.isEmpty || !mounted) return;
    String? assist;
    if (!ownGoal) {
      final others = eligible.where((p) => p['playerId'] != scorer).toList();
      final picked = await _pickPlayer(
        'Assist (optional)',
        others,
        optional: true,
      );
      if (picked == null) return;
      assist = picked.isEmpty ? null : picked;
    }
    await controller.sendEvent({
      'kind': 'goal',
      'side': side,
      'minute': minute,
      'stoppageMinute': stoppage,
      'scorerPlayerId': scorer,
      'assistPlayerId': assist,
      'ownGoal': ownGoal,
    }, label: ownGoal ? 'Own goal recorded.' : 'Goal recorded.');
  }

  Future<void> _recordCard(String side, String card) async {
    final ts = _teamState(side);
    final onPitch = ((ts['onPitch'] as List?) ?? const []).cast<String>();
    final bench = ((ts['bench'] as List?) ?? const []).cast<String>();
    final sentOff = ((ts['sentOff'] as List?) ?? const []).cast<String>();
    final eligible = _players(side)
        .where(
          (p) =>
              (onPitch.contains(p['playerId']) ||
                  bench.contains(p['playerId'])) &&
              !sentOff.contains(p['playerId']),
        )
        .toList();
    final player = await _pickPlayer(
      card == 'yellow' ? 'Yellow card player' : 'Red card player',
      eligible,
    );
    if (player == null || player.isEmpty || !mounted) return;
    await controller.sendEvent(
      {
        'kind': 'card',
        'side': side,
        'minute': minute,
        'stoppageMinute': stoppage,
        'playerId': player,
        'card': card,
      },
      label: card == 'yellow' ? 'Yellow card recorded.' : 'Red card recorded.',
    );
  }

  Future<void> _recordSub(String side) async {
    final ts = _teamState(side);
    final onPitch = ((ts['onPitch'] as List?) ?? const []).cast<String>();
    final bench = ((ts['bench'] as List?) ?? const []).cast<String>();
    final sentOff = ((ts['sentOff'] as List?) ?? const []).cast<String>();
    final subbedOff = ((ts['subbedOff'] as List?) ?? const []).cast<String>();
    final outs = _players(
      side,
    ).where((p) => onPitch.contains(p['playerId'])).toList();
    final ins = _players(side)
        .where(
          (p) =>
              bench.contains(p['playerId']) &&
              !sentOff.contains(p['playerId']) &&
              !subbedOff.contains(p['playerId']),
        )
        .toList();
    if (ins.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No eligible substitutes available.')),
      );
      return;
    }
    final outId = await _pickPlayer('Player going off', outs);
    if (outId == null || outId.isEmpty || !mounted) return;
    final inId = await _pickPlayer('Player coming on', ins);
    if (inId == null || inId.isEmpty || !mounted) return;
    await controller.sendEvent({
      'kind': 'substitution',
      'side': side,
      'minute': minute,
      'stoppageMinute': stoppage,
      'outPlayerId': outId,
      'inPlayerId': inId,
    }, label: 'Substitution recorded.');
  }

  Future<void> _recordPenalty(String side, bool scored) async {
    final ts = _teamState(side);
    final sentOff = ((ts['sentOff'] as List?) ?? const []).cast<String>();
    final eligible = _players(
      side,
    ).where((p) => !sentOff.contains(p['playerId'])).toList();
    final player = await _pickPlayer('Penalty taker', eligible);
    if (player == null || player.isEmpty || !mounted) return;
    await controller.sendEvent({
      'kind': 'penalty',
      'side': side,
      'playerId': player,
      'scored': scored,
    }, label: scored ? 'Penalty scored.' : 'Penalty missed.');
  }

  ({String transition, String label})? _nextPeriodAction(String phase) =>
      switch (phase) {
        'firstHalf' => (transition: 'endFirstHalf', label: 'End 1st half'),
        'halfTime' => (transition: 'startSecondHalf', label: 'Start 2nd half'),
        'secondHalf' => (transition: 'endRegulation', label: 'Full time'),
        'awaitingExtraTime' => (
          transition: 'startExtraFirst',
          label: 'Start extra time',
        ),
        'extraFirst' => (transition: 'endExtraFirst', label: 'ET half time'),
        'extraHalf' => (
          transition: 'startExtraSecond',
          label: 'Start ET 2nd half',
        ),
        'extraSecond' => (transition: 'endExtraTime', label: 'End extra time'),
        'awaitingShootout' => (
          transition: 'startShootout',
          label: 'Start penalty shootout',
        ),
        _ => null,
      };

  @override
  Widget build(BuildContext context) {
    final state = controller.state;
    final phase = (controller.scoringState['phase'] as String?) ?? 'firstHalf';
    final isPlaying = const {
      'firstHalf',
      'secondHalf',
      'extraFirst',
      'extraSecond',
    }.contains(phase);
    final canSub = isPlaying || phase == 'halfTime' || phase == 'extraHalf';
    final isShootout = phase == 'shootout';
    final kicks =
        ((controller.scoringState['shootoutKicks'] as List?) ?? const [])
            .cast<Fields>();
    final nextSide = kicks.length % 2 == 0 ? 'home' : 'away';
    final homeName = (controller.home['name'] as String?) ?? 'Home';
    final awayName = (controller.away['name'] as String?) ?? 'Away';
    final proj = controller.projection;
    final scoreSummary = (proj['scoreSummary'] as String?) ?? '0 - 0';
    final periodLabel = (proj['periodLabel'] as String?) ?? '1st Half';
    final nextPeriod = _nextPeriodAction(phase);
    final voidedSeqs = <int>{
      for (final e in controller.recentEvents)
        if (e['kind'] == 'void' && e['targetSeq'] is int) e['targetSeq'] as int,
    };

    return Scaffold(
      appBar: AppBar(
        title: const FittedBox(
          fit: BoxFit.scaleDown,
          child: Text('Football live scorer'),
        ),
        actions: [
          historyControl(context, controller),
          reviewControl(context, controller),
          IconButton(
            tooltip: controller.lastSync == null
                ? 'Refresh match state'
                : 'Refresh match state · Last sync ${TimeOfDay.fromDateTime(controller.lastSync!).format(context)}',
            onPressed:
                controller.busy ||
                    controller.permissionLost ||
                    controller.loading
                ? null
                : controller.load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: SafeArea(
        child: controller.loading && state == null
            ? const Center(child: CircularProgressIndicator())
            : state == null
            ? Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(controller.error ?? 'Unable to load match.'),
                    if (!controller.permissionLost)
                      TextButton(
                        onPressed: controller.load,
                        child: const Text('Retry'),
                      ),
                  ],
                ),
              )
            : AbsorbPointer(
                absorbing: controller.busy || controller.loading,
                child: ScoreWorkspace(
                  summary: '$scoreSummary  ·  $periodLabel',
                  accent: AppColors.footballColor,
                  children: [
                    ArenaScoreboard(
                      accent: AppColors.footballColor,
                      builder: (context) => Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          children: [
                            Text(
                              '$periodLabel • v${controller.version}',
                              style: Theme.of(context).textTheme.labelLarge,
                            ),
                            const SizedBox(height: 6),
                            Text(
                              '$homeName vs $awayName',
                              style: Theme.of(context).textTheme.titleMedium,
                              textAlign: TextAlign.center,
                            ),
                            const SizedBox(height: 8),
                            Text(
                              scoreSummary,
                              style: Theme.of(context).textTheme.headlineMedium,
                            ),
                          ],
                        ),
                      ),
                    ),
                    if (controller.busy) const LinearProgressIndicator(),
                    if (controller.permissionLost)
                      Card(
                        color: Theme.of(context).colorScheme.errorContainer,
                        child: const Padding(
                          padding: EdgeInsets.all(12),
                          child: Text(
                            'You are no longer the assigned scorer for this match.',
                          ),
                        ),
                      ),
                    pausedReviewBanner(context, controller),
                    if (controller.error != null)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 6),
                        child: Text(
                          controller.error!,
                          style: TextStyle(
                            color: Theme.of(context).colorScheme.error,
                          ),
                        ),
                      ),
                    if (controller.message != null)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 6),
                        child: Text(controller.message!),
                      ),
                    if (!controller.permissionLost &&
                        controller.matchStatus == 'inProgress') ...[
                      if (isPlaying || canSub) ...[
                        const ArenaHeading('Match actions'),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 12,
                          runSpacing: 4,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                const Text('Min: '),
                                IconButton(
                                  onPressed: minute > 0
                                      ? () => setState(() => minute--)
                                      : null,
                                  icon: const Icon(Icons.remove_circle_outline),
                                ),
                                Text('$minute'),
                                IconButton(
                                  onPressed: minute < 130
                                      ? () => setState(() => minute++)
                                      : null,
                                  icon: const Icon(Icons.add_circle_outline),
                                ),
                              ],
                            ),
                            Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                const Text('+'),
                                IconButton(
                                  onPressed: stoppage > 0
                                      ? () => setState(() => stoppage--)
                                      : null,
                                  icon: const Icon(Icons.remove_circle_outline),
                                ),
                                Text('$stoppage'),
                                IconButton(
                                  onPressed: stoppage < 20
                                      ? () => setState(() => stoppage++)
                                      : null,
                                  icon: const Icon(Icons.add_circle_outline),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ],
                      if (isPlaying) ...[
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            FilledButton.icon(
                              onPressed: () => _recordGoal('home'),
                              icon: const Icon(Icons.sports_soccer),
                              label: Text('Goal $homeName'),
                            ),
                            FilledButton.icon(
                              onPressed: () => _recordGoal('away'),
                              icon: const Icon(Icons.sports_soccer),
                              label: Text('Goal $awayName'),
                            ),
                            OutlinedButton(
                              onPressed: () =>
                                  _recordGoal('home', ownGoal: true),
                              child: Text('Own goal ($homeName)'),
                            ),
                            OutlinedButton(
                              onPressed: () =>
                                  _recordGoal('away', ownGoal: true),
                              child: Text('Own goal ($awayName)'),
                            ),
                            OutlinedButton.icon(
                              onPressed: () => _recordCard('home', 'yellow'),
                              icon: Icon(
                                Icons.style,
                                size: 17,
                                color: Colors.amber,
                              ),
                              label: Text('YC $homeName'),
                            ),
                            OutlinedButton.icon(
                              onPressed: () => _recordCard('away', 'yellow'),
                              icon: Icon(
                                Icons.style,
                                size: 17,
                                color: Colors.amber,
                              ),
                              label: Text('YC $awayName'),
                            ),
                            OutlinedButton.icon(
                              onPressed: () => _recordCard('home', 'red'),
                              icon: Icon(
                                Icons.style,
                                size: 17,
                                color: Colors.red,
                              ),
                              label: Text('RC $homeName'),
                            ),
                            OutlinedButton.icon(
                              onPressed: () => _recordCard('away', 'red'),
                              icon: Icon(
                                Icons.style,
                                size: 17,
                                color: Colors.red,
                              ),
                              label: Text('RC $awayName'),
                            ),
                          ],
                        ),
                      ],
                      if (canSub) ...[
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          children: [
                            TextButton.icon(
                              onPressed: () => _recordSub('home'),
                              icon: const Icon(Icons.swap_horiz),
                              label: Text('Sub $homeName'),
                            ),
                            TextButton.icon(
                              onPressed: () => _recordSub('away'),
                              icon: const Icon(Icons.swap_horiz),
                              label: Text('Sub $awayName'),
                            ),
                          ],
                        ),
                      ],
                      if (isShootout) ...[
                        const SizedBox(height: 12),
                        Text(
                          'Penalty shootout — next kick: ${nextSide == 'home' ? homeName : awayName}',
                          style: Theme.of(context).textTheme.titleMedium,
                        ),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          children: [
                            FilledButton.icon(
                              onPressed: () => _recordPenalty(nextSide, true),
                              icon: const Icon(Icons.check_circle_outline),
                              label: const Text('Penalty scored'),
                            ),
                            OutlinedButton.icon(
                              onPressed: () => _recordPenalty(nextSide, false),
                              icon: const Icon(Icons.cancel_outlined),
                              label: const Text('Penalty missed'),
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        for (final k in kicks)
                          Text(
                            "${k['side'] == 'home' ? homeName : awayName}: ${k['playerName']} — ${k['scored'] == true ? 'SCORED' : 'MISSED'}",
                          ),
                      ],
                      if (nextPeriod != null) ...[
                        const SizedBox(height: 12),
                        OutlinedButton(
                          onPressed: () => controller.sendEvent({
                            'kind': 'period',
                            'transition': nextPeriod.transition,
                          }, label: nextPeriod.label),
                          child: Text(nextPeriod.label),
                        ),
                      ],
                      const SizedBox(height: 12),
                      FilledButton.icon(
                        onPressed: controller.isReadyToFinalize
                            ? () async {
                                final ok = await showDialog<bool>(
                                  context: context,
                                  builder: (c) => AlertDialog(
                                    title: const Text(
                                      'Finalize official result?',
                                    ),
                                    content: Text(
                                      'Lock "$scoreSummary" as the official match result and advance the winner? Only the event organizer can correct a finalized result, and it locks permanently once the next match starts or the tournament completes.',
                                    ),
                                    actions: [
                                      TextButton(
                                        onPressed: () =>
                                            Navigator.pop(c, false),
                                        child: const Text('Cancel'),
                                      ),
                                      FilledButton(
                                        onPressed: () => Navigator.pop(c, true),
                                        child: const Text('Finalize'),
                                      ),
                                    ],
                                  ),
                                );
                                if (ok == true && mounted) {
                                  final nav = Navigator.of(this.context);
                                  final done = await controller.finalize();
                                  if (done && mounted) {
                                    nav.pop();
                                  }
                                }
                              }
                            : null,
                        icon: const Icon(Icons.verified_outlined),
                        label: const Text('Finalize match'),
                      ),
                    ],
                    const SizedBox(height: 16),
                    const ArenaHeading('Recent events'),
                    if (controller.recentEvents.isEmpty)
                      const ArenaNotice('No events recorded yet.'),
                    for (final e in controller.recentEvents.reversed)
                      Builder(
                        builder: (context) {
                          final seq = e['seq'] as int;
                          final isVoid = e['kind'] == 'void';
                          final isVoided = voidedSeqs.contains(seq);
                          final action = e['action'] as Fields?;
                          final desc = isVoid
                              ? "Voided #${e['targetSeq']}"
                              : action == null
                              ? 'Event'
                              : action['kind'] == 'period'
                              ? "Phase: ${action['transition']}"
                              : action['kind'] == 'goal'
                              ? "${action['ownGoal'] == true ? 'Own goal' : 'Goal'} • ${_playerName(action['side'] as String, action['scorerPlayerId'] as String)} (${action['minute']}')"
                              : action['kind'] == 'card'
                              ? "${action['card']} card • ${_playerName(action['side'] as String, action['playerId'] as String)} (${action['minute']}')"
                              : action['kind'] == 'substitution'
                              ? "Sub • ${_playerName(action['side'] as String, action['inPlayerId'] as String)} on for ${_playerName(action['side'] as String, action['outPlayerId'] as String)}"
                              : "Penalty ${action['scored'] == true ? 'SCORED' : 'MISSED'} • ${_playerName(action['side'] as String, action['playerId'] as String)}";
                          return Card(
                            child: ListTile(
                              title: Text(
                                '#$seq $desc',
                                style: TextStyle(
                                  decoration: isVoided
                                      ? TextDecoration.lineThrough
                                      : null,
                                ),
                              ),
                              trailing:
                                  !isVoid &&
                                      !isVoided &&
                                      !controller.permissionLost &&
                                      controller.matchStatus == 'inProgress'
                                  ? Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        IconButton(
                                          tooltip: 'Add note',
                                          icon: const Icon(
                                            Icons.comment_outlined,
                                          ),
                                          onPressed: () async {
                                            final note = await showReasonDialog(
                                              context,
                                              title: 'Add note to event #$seq',
                                              label: 'Commentary note',
                                              confirmLabel: 'Save note',
                                              maxLength: 240,
                                            );
                                            if (note != null) {
                                              await controller.addCommentary(
                                                seq,
                                                note,
                                              );
                                            }
                                          },
                                        ),
                                        IconButton(
                                          tooltip: 'Undo event #$seq',
                                          icon: const Icon(Icons.undo),
                                          onPressed: () async {
                                            final reason =
                                                await showReasonDialog(
                                                  context,
                                                  title: 'Undo event #$seq?',
                                                  label: 'Correction reason',
                                                  confirmLabel: 'Undo event',
                                                );
                                            if (reason != null) {
                                              await controller.voidEvent(
                                                seq,
                                                reason,
                                              );
                                            }
                                          },
                                        ),
                                      ],
                                    )
                                  : null,
                            ),
                          );
                        },
                      ),
                  ],
                ),
              ),
      ),
    );
  }
}
