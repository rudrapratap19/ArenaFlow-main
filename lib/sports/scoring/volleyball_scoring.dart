import '../../core/widgets/arena_ui.dart';
import '../../core/constants/app_colors.dart';
import 'package:flutter/material.dart';
import '../domain.dart';
import '../repository.dart';
import 'scoring_controller.dart';
import 'scoring_shell.dart';

class VolleyballLiveScorerPage extends StatefulWidget {
  final SportsRepository repo;
  final String matchId;
  const VolleyballLiveScorerPage({
    super.key,
    required this.repo,
    required this.matchId,
  });

  @override
  State<VolleyballLiveScorerPage> createState() => _VolleyballLiveScorerState();
}

class _VolleyballLiveScorerState extends State<VolleyballLiveScorerPage> {
  late final ScoringController controller = ScoringController(
    widget.repo,
    widget.matchId,
  );
  String rallyType = 'point';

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
                title: const Text('Unattributed'),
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

  Future<void> _recordRally(String winnerSide) async {
    final servingSide =
        (controller.scoringState['servingSide'] as String?) ?? 'home';
    final loserSide = winnerSide == 'home' ? 'away' : 'home';
    String effectiveType = rallyType;
    if (effectiveType == 'ace' && winnerSide != servingSide) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Only the serving team can score an ace.'),
        ),
      );
      return;
    }

    String? playerId;
    if (effectiveType == 'ace') {
      final rot = ((_teamState(servingSide)['rotation'] as List?) ?? const [])
          .cast<String>();
      final serverId = rot.firstOrNull;
      final liberoId = _teamState(servingSide)['liberoId'] as String?;
      if (serverId != null && serverId != liberoId) {
        final serverPlayer = _players(
          servingSide,
        ).where((p) => p['playerId'] == serverId).toList();
        final picked = await _pickPlayer(
          'Ace server',
          serverPlayer,
          optional: true,
        );
        if (picked == null) return;
        playerId = picked.isEmpty ? null : picked;
      }
    } else if (effectiveType == 'kill' || effectiveType == 'block') {
      final rot = ((_teamState(winnerSide)['rotation'] as List?) ?? const [])
          .cast<String>();
      final eligible = _players(
        winnerSide,
      ).where((p) => rot.contains(p['playerId'])).toList();
      final picked = await _pickPlayer(
        effectiveType == 'kill' ? 'Kill by player' : 'Block by player',
        eligible,
        optional: true,
      );
      if (picked == null) return;
      playerId = picked.isEmpty ? null : picked;
    } else if (effectiveType == 'error') {
      final rot = ((_teamState(loserSide)['rotation'] as List?) ?? const [])
          .cast<String>();
      final eligible = _players(
        loserSide,
      ).where((p) => rot.contains(p['playerId'])).toList();
      final picked = await _pickPlayer(
        'Error by player',
        eligible,
        optional: true,
      );
      if (picked == null) return;
      playerId = picked.isEmpty ? null : picked;
    }

    await controller.sendEvent({
      'kind': 'rally',
      'winnerSide': winnerSide,
      'rallyType': effectiveType,
      'playerId': playerId,
    }, label: 'Rally recorded.');
    if (mounted && rallyType != 'point') {
      setState(() => rallyType = 'point');
    }
  }

  Future<void> _recordSub(String side) async {
    final ts = _teamState(side);
    final rot = ((ts['rotation'] as List?) ?? const []).cast<String>();
    final bench = ((ts['bench'] as List?) ?? const []).cast<String>();
    final liberoId = ts['liberoId'] as String?;
    final outs = _players(
      side,
    ).where((p) => rot.contains(p['playerId'])).toList();
    final ins = _players(side)
        .where(
          (p) => bench.contains(p['playerId']) && p['playerId'] != liberoId,
        )
        .toList();
    if (ins.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('No eligible non-libero substitutes available.'),
        ),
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
      'outPlayerId': outId,
      'inPlayerId': inId,
    }, label: 'Substitution recorded.');
  }

  Future<void> _startNextSet(int nextSet, String currentServer) async {
    final defaultSide = currentServer == 'home' ? 'away' : 'home';
    var chosen = defaultSide;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, refresh) => AlertDialog(
          title: Text('Start Set $nextSet'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('Select the team serving first in this set:'),
              const SizedBox(height: 8),
              SegmentedButton<String>(
                segments: [
                  ButtonSegment(
                    value: 'home',
                    label: Text((controller.home['name'] as String?) ?? 'Home'),
                  ),
                  ButtonSegment(
                    value: 'away',
                    label: Text((controller.away['name'] as String?) ?? 'Away'),
                  ),
                ],
                selected: {chosen},
                onSelectionChanged: (s) => refresh(() => chosen = s.first),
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
              child: Text('Start Set $nextSet'),
            ),
          ],
        ),
      ),
    );
    if (ok == true && mounted) {
      await controller.sendEvent({
        'kind': 'startNextSet',
        'firstServingSide': chosen,
      }, label: 'Set $nextSet started.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = controller.state;
    final ss = controller.scoringState;
    final phase = (ss['phase'] as String?) ?? 'awaitingFirstServe';
    final homeName = (controller.home['name'] as String?) ?? 'Home';
    final awayName = (controller.away['name'] as String?) ?? 'Away';
    final servingSide = (ss['servingSide'] as String?) ?? 'home';
    final homeSets = (ss['homeSets'] as int?) ?? 0;
    final awaySets = (ss['awaySets'] as int?) ?? 0;
    final homePts = (ss['homePoints'] as int?) ?? 0;
    final awayPts = (ss['awayPoints'] as int?) ?? 0;
    final currentSet = (ss['currentSet'] as int?) ?? 1;
    final bestOf = (ss['bestOf'] as int?) ?? 3;
    final target = currentSet == bestOf
        ? ((ss['decider'] as int?) ?? 15)
        : ((ss['setTarget'] as int?) ?? 25);
    final margin = (ss['margin'] as int?) ?? 2;
    final completedSets = ((ss['completedSets'] as List?) ?? const [])
        .cast<Fields>();
    final homeToLeft =
        2 - (((_teamState('home')['timeoutsUsed']) as int?) ?? 0);
    final awayToLeft =
        2 - (((_teamState('away')['timeoutsUsed']) as int?) ?? 0);
    final proj = controller.projection;
    final periodLabel = (proj['periodLabel'] as String?) ?? 'Volleyball';
    final scoreSummary = (proj['scoreSummary'] as String?) ?? 'Sets 0-0';
    final voidedSeqs = <int>{
      for (final e in controller.recentEvents)
        if (e['kind'] == 'void' && e['targetSeq'] is int) e['targetSeq'] as int,
    };

    Widget rotationCard(String side, String teamName) {
      final rot = ((_teamState(side)['rotation'] as List?) ?? const [])
          .cast<String>();
      final isServing = servingSide == side && phase == 'setInProgress';
      final liberoId = _teamState(side)['liberoId'] as String?;
      return Card(
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  if (isServing) ...[
                    const Icon(Icons.sports_volleyball, size: 18),
                    const SizedBox(width: 6),
                  ],
                  Expanded(
                    child: Text(
                      isServing ? '$teamName (Serving)' : teamName,
                      style: Theme.of(context).textTheme.titleSmall,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                runSpacing: 4,
                children: [
                  for (int i = 0; i < rot.length; i++)
                    Chip(
                      label: Text(
                        'P${i + 1}${i == 0 && isServing ? '*' : ''}: ${_playerName(side, rot[i])}',
                      ),
                    ),
                ],
              ),
              if (liberoId != null)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    'Libero: ${_playerName(side, liberoId)}',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ),
            ],
          ),
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(
        title: const FittedBox(
          fit: BoxFit.scaleDown,
          child: Text('Volleyball live scorer'),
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
                  accent: AppColors.volleyballColor,
                  children: [
                    ArenaScoreboard(
                      accent: AppColors.volleyballColor,
                      builder: (context) => Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          children: [
                            Text(
                              '$periodLabel • target $target (margin $margin) • v${controller.version}',
                              style: Theme.of(context).textTheme.labelLarge,
                              textAlign: TextAlign.center,
                            ),
                            const SizedBox(height: 6),
                            Text(
                              '$homeName vs $awayName',
                              style: Theme.of(context).textTheme.titleMedium,
                              textAlign: TextAlign.center,
                            ),
                            const SizedBox(height: 8),
                            Text(
                              'Sets $homeSets - $awaySets',
                              style: Theme.of(context).textTheme.titleLarge,
                            ),
                            Text(
                              '$homePts - $awayPts',
                              style: Theme.of(context).textTheme.headlineLarge,
                            ),
                            if (phase == 'setInProgress')
                              Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  const Icon(Icons.sports_volleyball, size: 16),
                                  const SizedBox(width: 6),
                                  Flexible(
                                    child: Text(
                                      'Serving: ${servingSide == 'home' ? homeName : awayName}',
                                      textAlign: TextAlign.center,
                                    ),
                                  ),
                                ],
                              ),
                            if (completedSets.isNotEmpty) ...[
                              const SizedBox(height: 8),
                              Wrap(
                                spacing: 8,
                                runSpacing: 4,
                                alignment: WrapAlignment.center,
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
                      if (phase == 'awaitingFirstServe') ...[
                        const SizedBox(height: 8),
                        const Text('Choose who serves first in Set 1:'),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            FilledButton.icon(
                              onPressed: () => controller.sendEvent({
                                'kind': 'startMatchServe',
                                'firstServingSide': 'home',
                              }, label: '$homeName serves first'),
                              icon: const Icon(Icons.sports_volleyball),
                              label: Text('$homeName serves first'),
                            ),
                            FilledButton.icon(
                              onPressed: () => controller.sendEvent({
                                'kind': 'startMatchServe',
                                'firstServingSide': 'away',
                              }, label: '$awayName serves first'),
                              icon: const Icon(Icons.sports_volleyball),
                              label: Text('$awayName serves first'),
                            ),
                          ],
                        ),
                      ],
                      if (phase == 'setInProgress') ...[
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 6,
                          runSpacing: 4,
                          children: [
                            for (final type in [
                              'point',
                              'ace',
                              'kill',
                              'block',
                              'error',
                            ])
                              ChoiceChip(
                                label: Text(
                                  type[0].toUpperCase() + type.substring(1),
                                ),
                                selected: rallyType == type,
                                onSelected: (_) =>
                                    setState(() => rallyType = type),
                              ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            SportAction(
                              '+1 $homeName',
                              onPressed: () => _recordRally('home'),
                            ),
                            SportAction(
                              '+1 $awayName',
                              onPressed: () => _recordRally('away'),
                            ),
                            OutlinedButton(
                              onPressed: homeToLeft > 0
                                  ? () => controller.sendEvent({
                                      'kind': 'timeout',
                                      'side': 'home',
                                    }, label: 'Timeout $homeName')
                                  : null,
                              child: Text('TO $homeName ($homeToLeft left)'),
                            ),
                            OutlinedButton(
                              onPressed: awayToLeft > 0
                                  ? () => controller.sendEvent({
                                      'kind': 'timeout',
                                      'side': 'away',
                                    }, label: 'Timeout $awayName')
                                  : null,
                              child: Text('TO $awayName ($awayToLeft left)'),
                            ),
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
                        const SizedBox(height: 8),
                        rotationCard('home', homeName),
                        rotationCard('away', awayName),
                      ],
                      if (phase == 'betweenSets') ...[
                        const SizedBox(height: 12),
                        FilledButton.icon(
                          onPressed: () =>
                              _startNextSet(currentSet + 1, servingSide),
                          icon: const Icon(Icons.play_arrow),
                          label: Text('Start Set ${currentSet + 1}'),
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
                              : action['kind'] == 'rally'
                              ? "+1 ${action['winnerSide'] == 'home' ? homeName : awayName} (${action['rallyType']})"
                              : action['kind'] == 'timeout'
                              ? "Timeout • ${action['side'] == 'home' ? homeName : awayName}"
                              : action['kind'] == 'substitution'
                              ? "Sub • ${_playerName(action['side'] as String, action['inPlayerId'] as String)} in"
                              : action['kind'] == 'startNextSet'
                              ? "Next set started (${action['firstServingSide']} serving)"
                              : "Match serve (${action['firstServingSide']} serving)";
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
