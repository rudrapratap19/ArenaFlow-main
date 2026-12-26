import '../../core/widgets/arena_ui.dart';
import '../../core/constants/app_colors.dart';
import 'package:flutter/material.dart';
import '../domain.dart';
import '../repository.dart';
import 'scoring_controller.dart';
import 'scoring_shell.dart';

class BasketballLiveScorerPage extends StatefulWidget {
  final SportsRepository repo;
  final String matchId;
  const BasketballLiveScorerPage({
    super.key,
    required this.repo,
    required this.matchId,
  });

  @override
  State<BasketballLiveScorerPage> createState() =>
      _BasketballLiveScorerPageState();
}

class _BasketballLiveScorerPageState extends State<BasketballLiveScorerPage> {
  late final ScoringController controller = ScoringController(
    widget.repo,
    widget.matchId,
  );
  int? _draftSeconds;
  int? _lastSyncedPeriod;

  @override
  void initState() {
    super.initState();
    controller.addListener(_onUpdate);
    controller.load();
  }

  void _onUpdate() {
    if (!mounted) return;
    final period = controller.scoringState['period'] as int?;
    if (period != null && period != _lastSyncedPeriod) {
      _lastSyncedPeriod = period;
      _draftSeconds = controller.scoringState['secondsLeft'] as int?;
    }
    setState(() {});
    if (controller.permissionLost) exitRevokedScorer(context);
  }

  @override
  void dispose() {
    controller.removeListener(_onUpdate);
    controller.dispose();
    super.dispose();
  }

  int _maxPeriodSeconds() {
    final ss = controller.scoringState;
    final period = (ss['period'] as int?) ?? 1;
    final qMin = (ss['quarterMinutes'] as int?) ?? 10;
    final otMin = (ss['overtimeMinutes'] as int?) ?? 5;
    return (period <= 4 ? qMin : otMin) * 60;
  }

  int _currentClock() {
    final fallback = (controller.scoringState['secondsLeft'] as int?) ?? 0;
    final maxSec = _maxPeriodSeconds();
    return (_draftSeconds ?? fallback).clamp(0, maxSec);
  }

  void _adjustClock(int delta) {
    final maxSec = _maxPeriodSeconds();
    setState(() {
      _draftSeconds = (_currentClock() + delta).clamp(0, maxSec);
    });
  }

  String _formatClock(int seconds) {
    final m = seconds ~/ 60;
    final s = seconds % 60;
    return '$m:${s.toString().padLeft(2, '0')}';
  }

  String _periodName(int period) =>
      period <= 4 ? 'Q$period' : 'OT ${period - 4}';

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
                title: const Text('None / unassisted'),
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

  List<Fields> _eligibleOnCourt(String side) {
    final ts = _teamState(side);
    final onCourt = ((ts['onCourt'] as List?) ?? const []).cast<String>();
    final fouledOut = ((ts['fouledOut'] as List?) ?? const []).cast<String>();
    return _players(side)
        .where(
          (p) =>
              onCourt.contains(p['playerId']) &&
              !fouledOut.contains(p['playerId']),
        )
        .toList();
  }

  Future<void> _recordShot(String side, int points) async {
    final eligible = _eligibleOnCourt(side);
    if (eligible.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Sub out fouled-out players before recording play.'),
        ),
      );
      return;
    }
    final teamName =
        ((side == 'home' ? controller.home : controller.away)['name']
            as String?) ??
        side;
    final shooterId = await _pickPlayer(
      '+$points ${points == 1 ? "FT" : "PT"} scorer ($teamName)',
      eligible,
    );
    if (shooterId == null || shooterId.isEmpty || !mounted) return;
    String? assistId;
    if (points > 1) {
      final assistOptions = eligible
          .where((p) => p['playerId'] != shooterId)
          .toList();
      if (assistOptions.isNotEmpty) {
        final picked = await _pickPlayer(
          'Assist by ($teamName)',
          assistOptions,
          optional: true,
        );
        if (picked == null) return;
        assistId = picked.isEmpty ? null : picked;
      }
    }
    await controller.sendEvent({
      'kind': 'shot',
      'side': side,
      'playerId': shooterId,
      'points': points,
      'secondsLeft': _currentClock(),
      'assistPlayerId': assistId,
    }, label: '+$points recorded.');
  }

  Future<void> _recordStat(String side, String kind) async {
    final eligible = _eligibleOnCourt(side);
    if (eligible.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Sub out fouled-out players before recording play.'),
        ),
      );
      return;
    }
    final title = kind == 'foul' ? 'Foul committed by' : 'Rebound by';
    final playerId = await _pickPlayer(title, eligible);
    if (playerId == null || playerId.isEmpty || !mounted) return;
    await controller.sendEvent({
      'kind': kind,
      'side': side,
      'playerId': playerId,
      'secondsLeft': _currentClock(),
    }, label: kind == 'foul' ? 'Foul recorded.' : 'Rebound recorded.');
  }

  Future<void> _recordSub(String side) async {
    final ts = _teamState(side);
    final onCourt = ((ts['onCourt'] as List?) ?? const []).cast<String>();
    final bench = ((ts['bench'] as List?) ?? const []).cast<String>();
    final fouledOut = ((ts['fouledOut'] as List?) ?? const []).cast<String>();
    final outs = _players(
      side,
    ).where((p) => onCourt.contains(p['playerId'])).toList();
    final ins = _players(side)
        .where(
          (p) =>
              bench.contains(p['playerId']) &&
              !fouledOut.contains(p['playerId']),
        )
        .toList();
    if (ins.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('No eligible substitutes available on bench.'),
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
      'secondsLeft': _currentClock(),
    }, label: 'Substitution recorded.');
  }

  @override
  Widget build(BuildContext context) {
    final state = controller.state;
    final ss = controller.scoringState;
    final phase = (ss['phase'] as String?) ?? 'playing';
    final period = (ss['period'] as int?) ?? 1;
    final foulLimit = (ss['foulLimit'] as int?) ?? 5;
    final timeoutsLimit = (ss['timeoutsLimit'] as int?) ?? 3;
    final homeName = (controller.home['name'] as String?) ?? 'Home';
    final awayName = (controller.away['name'] as String?) ?? 'Away';
    final homePts = (ss['homePoints'] as int?) ?? 0;
    final awayPts = (ss['awayPoints'] as int?) ?? 0;
    final homeTs = _teamState('home');
    final awayTs = _teamState('away');
    final homePeriodFouls = (homeTs['periodFouls'] as int?) ?? 0;
    final awayPeriodFouls = (awayTs['periodFouls'] as int?) ?? 0;
    final homeToLeft = timeoutsLimit - ((homeTs['timeoutsUsed'] as int?) ?? 0);
    final awayToLeft = timeoutsLimit - ((awayTs['timeoutsUsed'] as int?) ?? 0);
    final quarters = ((ss['quarters'] as List?) ?? const []).cast<Fields>();
    final overtimes = ((ss['overtimes'] as List?) ?? const []).cast<Fields>();
    final proj = controller.projection;
    final periodLabel = (proj['periodLabel'] as String?) ?? _periodName(period);
    final scoreSummary =
        (proj['scoreSummary'] as String?) ?? '$homePts - $awayPts';
    final clockText = _formatClock(_currentClock());
    final voidedSeqs = <int>{
      for (final e in controller.recentEvents)
        if (e['kind'] == 'void' && e['targetSeq'] is int) e['targetSeq'] as int,
    };

    Widget onCourtCard(String side, String teamName) {
      final ts = _teamState(side);
      final onCourt = ((ts['onCourt'] as List?) ?? const []).cast<String>();
      final fouledOut = ((ts['fouledOut'] as List?) ?? const []).cast<String>();
      final fouls = (ts['fouls'] as Map?)?.cast<String, dynamic>() ?? const {};
      return Card(
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                '$teamName on court',
                style: Theme.of(context).textTheme.titleSmall,
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final id in onCourt)
                    Chip(
                      avatar: fouledOut.contains(id)
                          ? const Icon(Icons.block, size: 16)
                          : null,
                      label: Text(
                        fouledOut.contains(id)
                            ? '${_playerName(side, id)} • Fouled out'
                            : '${_playerName(side, id)} (${fouls[id] ?? 0}/$foulLimit)',
                      ),
                    ),
                ],
              ),
            ],
          ),
        ),
      );
    }

    Widget teamControls(String side, String teamName, int toLeft) {
      return Card(
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(teamName, style: Theme.of(context).textTheme.titleSmall),
              const SizedBox(height: 6),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  SportAction('+1 FT', onPressed: () => _recordShot(side, 1)),
                  SportAction('+2', onPressed: () => _recordShot(side, 2)),
                  SportAction('+3', onPressed: () => _recordShot(side, 3)),
                  OutlinedButton(
                    onPressed: () => _recordStat(side, 'rebound'),
                    child: const Text('Rebound'),
                  ),
                  OutlinedButton(
                    onPressed: () => _recordStat(side, 'foul'),
                    child: const Text('Foul'),
                  ),
                  OutlinedButton(
                    onPressed: toLeft > 0
                        ? () => controller.sendEvent({
                            'kind': 'timeout',
                            'side': side,
                            'secondsLeft': _currentClock(),
                          }, label: 'Timeout $teamName')
                        : null,
                    child: Text('TO ($toLeft left)'),
                  ),
                  TextButton.icon(
                    onPressed: () => _recordSub(side),
                    icon: const Icon(Icons.swap_horiz),
                    label: const Text('Sub'),
                  ),
                ],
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
          child: Text('Basketball live scorer'),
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
                  accent: AppColors.basketballColor,
                  children: [
                    ArenaScoreboard(
                      accent: AppColors.basketballColor,
                      builder: (context) => Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          children: [
                            Text(
                              '$periodLabel • $clockText • v${controller.version}',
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
                              '$homePts - $awayPts',
                              style: Theme.of(context).textTheme.headlineLarge,
                            ),
                            const SizedBox(height: 6),
                            Wrap(
                              spacing: 8,
                              runSpacing: 4,
                              alignment: WrapAlignment.center,
                              children: [
                                Chip(
                                  label: Text(
                                    'Fouls: $homePeriodFouls-$awayPeriodFouls',
                                  ),
                                ),
                                Chip(
                                  label: Text(
                                    'TO left: $homeToLeft-$awayToLeft',
                                  ),
                                ),
                              ],
                            ),
                            if (quarters.isNotEmpty ||
                                overtimes.isNotEmpty) ...[
                              const SizedBox(height: 8),
                              Wrap(
                                spacing: 6,
                                runSpacing: 4,
                                alignment: WrapAlignment.center,
                                children: [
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
                      if (phase == 'playing') ...[
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          alignment: WrapAlignment.center,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            Text(
                              'Clock: $clockText',
                              style: Theme.of(context).textTheme.labelLarge,
                            ),
                            OutlinedButton(
                              onPressed: () => _adjustClock(-60),
                              child: const Text('-1m'),
                            ),
                            OutlinedButton(
                              onPressed: () => _adjustClock(-10),
                              child: const Text('-10s'),
                            ),
                            OutlinedButton(
                              onPressed: () => _adjustClock(10),
                              child: const Text('+10s'),
                            ),
                            OutlinedButton(
                              onPressed: () =>
                                  setState(() => _draftSeconds = 0),
                              child: const Text('0:00'),
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        LayoutBuilder(
                          builder: (_, box) {
                            final home = teamControls(
                                  'home',
                                  homeName,
                                  homeToLeft,
                                ),
                                away = teamControls(
                                  'away',
                                  awayName,
                                  awayToLeft,
                                );
                            return box.maxWidth >= 580
                                ? Row(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Expanded(child: home),
                                      const SizedBox(width: 10),
                                      Expanded(child: away),
                                    ],
                                  )
                                : Column(children: [home, away]);
                          },
                        ),
                        onCourtCard('home', homeName),
                        onCourtCard('away', awayName),
                        const SizedBox(height: 8),
                        OutlinedButton.icon(
                          onPressed: () => controller.sendEvent({
                            'kind': 'period',
                            'transition': 'endPeriod',
                          }, label: 'Ended ${_periodName(period)}'),
                          icon: const Icon(Icons.timer_off_outlined),
                          label: Text(
                            period == 2
                                ? 'End Q2 (Halftime)'
                                : 'End ${_periodName(period)}',
                          ),
                        ),
                      ],
                      if (phase == 'periodBreak' ||
                          phase == 'halfTime' ||
                          phase == 'awaitingOvertime') ...[
                        const SizedBox(height: 12),
                        if (phase == 'awaitingOvertime')
                          const Padding(
                            padding: EdgeInsets.only(bottom: 8),
                            child: Text(
                              'Game is tied. Start overtime to decide a winner.',
                              textAlign: TextAlign.center,
                            ),
                          ),
                        FilledButton.icon(
                          onPressed: () => controller.sendEvent({
                            'kind': 'period',
                            'transition': 'startNextPeriod',
                          }, label: 'Started ${_periodName(period + 1)}'),
                          icon: const Icon(Icons.play_arrow),
                          label: Text('Start ${_periodName(period + 1)}'),
                        ),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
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
                              : action['kind'] == 'shot'
                              ? "+${action['points']} ${action['side'] == 'home' ? homeName : awayName}"
                              : action['kind'] == 'foul'
                              ? "Foul • ${action['side'] == 'home' ? homeName : awayName}"
                              : action['kind'] == 'rebound'
                              ? "Rebound • ${action['side'] == 'home' ? homeName : awayName}"
                              : action['kind'] == 'timeout'
                              ? "Timeout • ${action['side'] == 'home' ? homeName : awayName}"
                              : action['kind'] == 'substitution'
                              ? "Sub • ${_playerName(action['side'] as String, action['inPlayerId'] as String)} in"
                              : "Period • ${action['transition']}";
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
