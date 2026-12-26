import '../../core/widgets/arena_ui.dart';
import '../../core/constants/app_colors.dart';
import 'package:flutter/material.dart';
import '../domain.dart';
import '../repository.dart';
import 'scoring_controller.dart';
import 'scoring_shell.dart';

String cricketEventLabel(Fields action) {
  if (action['kind'] != 'delivery') {
    return switch (action['kind']) {
      'startMatch' => 'Match started',
      'startInnings2' => 'Second innings started',
      'startSuperOver' => 'Super over started',
      'selectBowler' => 'Bowler selected',
      'retire' => 'Retired hurt',
      _ => 'Match event',
    };
  }
  final extra = switch (action['extra']) {
    'noBall' => 'No ball',
    'wide' => 'Wide',
    'bye' => 'Bye',
    'legBye' => 'Leg bye',
    _ => 'Ball',
  };
  final runs = action['runs'];
  final result = runs == 1 ? '1 run' : '$runs runs';
  final penalty = action['extra'] == 'noBall' || action['extra'] == 'wide';
  return [
    extra,
    if (!penalty || runs != 0) penalty ? '+$result' : result,
    if (action['wicket'] != null) 'Wicket',
  ].join(' · ');
}

class CricketLiveScorerPage extends StatefulWidget {
  final SportsRepository repo;
  final String matchId;
  const CricketLiveScorerPage({
    super.key,
    required this.repo,
    required this.matchId,
  });

  @override
  State<CricketLiveScorerPage> createState() => _CricketLiveScorerPageState();
}

class _CricketLiveScorerPageState extends State<CricketLiveScorerPage> {
  late final ScoringController controller = ScoringController(
    widget.repo,
    widget.matchId,
  );
  String tossWinner = 'home';
  String tossDecision = 'bat';
  String? selectedStriker;
  String? selectedNonStriker;
  String? selectedBowler;

  static const _quickCommentary = [
    'Cracking drive!',
    'Huge six!',
    'Clean bowled!',
    'Tidy over!',
    'Quick single!',
  ];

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

  Fields _sideDoc(String side) =>
      side == 'home' ? controller.home : controller.away;

  List<Fields> _players(String side) =>
      ((_sideDoc(side)['players'] as List?) ?? const []).cast<Fields>();

  List<String> _bowlerIds(String side) {
    final extras = _sideDoc(side)['extras'] as Fields?;
    final raw = extras?['bowlers'] as List?;
    if (raw != null) return raw.cast<String>();
    return _players(side)
        .where((p) => p['role'] == 'Bowler' || p['role'] == 'All-rounder')
        .map((p) => p['playerId'] as String)
        .toList();
  }

  String _playerName(String side, String? id) {
    if (id == null) return '—';
    final p = _players(side).where((e) => e['playerId'] == id).firstOrNull;
    if (p == null) return id;
    return "#${p['jerseyNumber']} ${p['displayName']}";
  }

  String _overs(int legalBalls) => '${legalBalls ~/ 6}.${legalBalls % 6}';

  Fields? _activeInnings() {
    final ss = controller.scoringState;
    final phase = ss['phase'] as String?;
    return switch (phase) {
      'innings1' => ss['innings1'] as Fields?,
      'innings2' => ss['innings2'] as Fields?,
      'superOver1' => ss['superOver1'] as Fields?,
      'superOver2' => ss['superOver2'] as Fields?,
      _ => null,
    };
  }

  Future<String?> _pickPlayer(
    String title,
    List<Fields> options, {
    String? blockedId,
    String? blockedNote,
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
            for (final p in options)
              ListTile(
                enabled: p['playerId'] != blockedId,
                leading: CircleAvatar(child: Text('${p['jerseyNumber']}')),
                title: Text(p['displayName'] as String),
                subtitle: Text(
                  p['playerId'] == blockedId && blockedNote != null
                      ? blockedNote
                      : (p['role'] as String),
                ),
                onTap: p['playerId'] == blockedId
                    ? null
                    : () => Navigator.pop(c, p['playerId'] as String),
              ),
          ],
        ),
      ),
    );
  }

  Future<int?> _pickExtraRuns(String extraLabel) {
    return showDialog<int>(
      context: context,
      builder: (c) => SimpleDialog(
        title: Text('$extraLabel runs completed'),
        children: [
          for (final r in [0, 1, 2, 3, 4])
            SimpleDialogOption(
              onPressed: () => Navigator.pop(c, r),
              child: Text(
                extraLabel == 'Wide' || extraLabel == 'No ball'
                    ? '+$r running (total +${1 + r})'
                    : '$r run${r == 1 ? '' : 's'}',
              ),
            ),
        ],
      ),
    );
  }

  Future<void> _sendDelivery({
    required String extra,
    required int runs,
    Fields? wicket,
    String? label,
  }) => controller.sendEvent({
    'kind': 'delivery',
    'extra': extra,
    'runs': runs,
    'wicket': wicket,
  }, label: label ?? 'Ball recorded.');

  Future<void> _recordExtra(String extra, String label) async {
    final runs = await _pickExtraRuns(label);
    if (runs == null || !mounted) return;
    await _sendDelivery(extra: extra, runs: runs, label: '$label recorded.');
  }

  Future<void> _recordWicket(Fields inn) async {
    final phase = (controller.scoringState['phase'] as String?) ?? 'innings1';
    final isSuper = phase == 'superOver1' || phase == 'superOver2';
    final maxWickets = isSuper
        ? 2
        : ((controller.scoringState['side'] as int?) ?? 11) - 1;
    final willBeAllOut = ((inn['wickets'] as int?) ?? 0) + 1 >= maxWickets;
    final batSide = inn['battingSide'] as String;
    final strikerId = inn['strikerId'] as String;
    final nonStrikerId = inn['nonStrikerId'] as String;
    final freeHit = inn['freeHitNext'] == true;
    final battingOrder = ((inn['battingOrder'] as List?) ?? const [])
        .cast<String>();
    final outIds = ((inn['outPlayerIds'] as List?) ?? const []).cast<String>();
    final retiredIds = ((inn['retiredHurtIds'] as List?) ?? const [])
        .cast<String>();
    final nextBatOptions = _players(batSide)
        .where(
          (p) =>
              p['playerId'] != strikerId &&
              p['playerId'] != nonStrikerId &&
              !outIds.contains(p['playerId']) &&
              (!battingOrder.contains(p['playerId']) ||
                  retiredIds.contains(p['playerId'])),
        )
        .toList();

    final kinds = freeHit
        ? ['runOut']
        : ['bowled', 'caught', 'lbw', 'runOut', 'stumped', 'hitWicket'];
    var wKind = kinds.first;
    var outId = strikerId;
    var crossed = false;
    var runs = 0;
    String? nextBat = willBeAllOut
        ? null
        : (nextBatOptions.firstOrNull?['playerId'] as String?);

    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, refresh) => AlertDialog(
          scrollable: true,
          title: Text(freeHit ? 'Free Hit — Run out only' : 'Record wicket'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              DropdownButtonFormField<String>(
                initialValue: wKind,
                decoration: const InputDecoration(labelText: 'Dismissal'),
                items: [
                  for (final k in kinds)
                    DropdownMenuItem(value: k, child: Text(k)),
                ],
                onChanged: (v) => refresh(() {
                  wKind = v ?? wKind;
                  if (wKind != 'runOut') outId = strikerId;
                }),
              ),
              if (wKind == 'runOut')
                DropdownButtonFormField<String>(
                  initialValue: outId,
                  decoration: const InputDecoration(labelText: 'Out batter'),
                  items: [
                    DropdownMenuItem(
                      value: strikerId,
                      child: Text(_playerName(batSide, strikerId)),
                    ),
                    DropdownMenuItem(
                      value: nonStrikerId,
                      child: Text(_playerName(batSide, nonStrikerId)),
                    ),
                  ],
                  onChanged: (v) => refresh(() => outId = v ?? strikerId),
                ),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Batters crossed'),
                value: crossed,
                onChanged: (v) => refresh(() => crossed = v == true),
              ),
              DropdownButtonFormField<int>(
                initialValue: runs,
                decoration: const InputDecoration(labelText: 'Runs completed'),
                items: [
                  for (final r in [0, 1, 2, 3])
                    DropdownMenuItem(value: r, child: Text('$r')),
                ],
                onChanged: (v) => refresh(() => runs = v ?? 0),
              ),
              if (!willBeAllOut && nextBatOptions.isNotEmpty)
                DropdownButtonFormField<String>(
                  initialValue: nextBat,
                  decoration: const InputDecoration(labelText: 'Next batter'),
                  items: [
                    for (final p in nextBatOptions)
                      DropdownMenuItem(
                        value: p['playerId'] as String,
                        child: Text(
                          "#${p['jerseyNumber']} ${p['displayName']}",
                        ),
                      ),
                  ],
                  onChanged: (v) => refresh(() => nextBat = v),
                ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: (willBeAllOut || nextBat != null)
                  ? () => Navigator.pop(c, true)
                  : null,
              child: const Text('Record wicket'),
            ),
          ],
        ),
      ),
    );
    if (ok == true && mounted) {
      await _sendDelivery(
        extra: 'none',
        runs: runs,
        wicket: {
          'kind': wKind,
          'outPlayerId': outId,
          'crossed': crossed,
          'nextBatterId': willBeAllOut ? null : nextBat,
        },
        label: 'Wicket recorded.',
      );
    }
  }

  // D4: Retired Hurt without incrementing wickets.
  Future<void> _recordRetire(Fields inn) async {
    final batSide = inn['battingSide'] as String;
    final strikerId = inn['strikerId'] as String;
    final nonStrikerId = inn['nonStrikerId'] as String;
    final battingOrder = ((inn['battingOrder'] as List?) ?? const [])
        .cast<String>();
    final outIds = ((inn['outPlayerIds'] as List?) ?? const []).cast<String>();
    final retiredIds = ((inn['retiredHurtIds'] as List?) ?? const [])
        .cast<String>();
    final replacements = _players(batSide)
        .where(
          (p) =>
              p['playerId'] != strikerId &&
              p['playerId'] != nonStrikerId &&
              !outIds.contains(p['playerId']) &&
              (!battingOrder.contains(p['playerId']) ||
                  retiredIds.contains(p['playerId'])),
        )
        .toList();
    if (replacements.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No available replacement batter.')),
      );
      return;
    }
    final leaving = await _pickPlayer('Batter retiring hurt', [
      ..._players(batSide).where(
        (p) => p['playerId'] == strikerId || p['playerId'] == nonStrikerId,
      ),
    ]);
    if (leaving == null || !mounted) return;
    final incoming = await _pickPlayer('Replacement batter', replacements);
    if (incoming == null || !mounted) return;
    await controller.sendEvent({
      'kind': 'retire',
      'batterId': leaving,
      'nextBatterId': incoming,
    }, label: 'Retired hurt recorded.');
  }

  Future<void> _selectNextBowler(Fields inn) async {
    final bowlSide = inn['bowlingSide'] as String;
    final lastBowler = inn['lastOverBowlerId'] as String?;
    final phase = (controller.scoringState['phase'] as String?) ?? 'innings1';
    final isSuper = phase == 'superOver1' || phase == 'superOver2';
    final maxOv = isSuper
        ? 1
        : ((controller.scoringState['bowlerOvers'] as int?) ?? 2);
    final bowledMap =
        (inn['bowlerLegalBalls'] as Map?)?.cast<String, dynamic>() ?? const {};
    final eligible = _players(bowlSide)
        .where(
          (p) =>
              _bowlerIds(bowlSide).contains(p['playerId']) &&
              (((bowledMap[p['playerId']] as int?) ?? 0) ~/ 6) < maxOv,
        )
        .toList();
    final picked = await _pickPlayer(
      'Select bowler for next over',
      eligible,
      blockedId: lastBowler,
      blockedNote: 'Just bowled previous over',
    );
    if (picked == null || !mounted) return;
    await controller.sendEvent({
      'kind': 'selectBowler',
      'bowlerId': picked,
    }, label: 'Bowler selected.');
  }

  Future<void> _amendDelivery(int seq, Fields original) async {
    var extra = (original['extra'] as String?) ?? 'none';
    var runs = (original['runs'] as int?) ?? 0;
    var reason = '';
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, refresh) => AlertDialog(
          scrollable: true,
          title: Text('Amend delivery #$seq'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              DropdownButtonFormField<String>(
                initialValue: extra,
                decoration: const InputDecoration(labelText: 'Extra'),
                items: const [
                  DropdownMenuItem(value: 'none', child: Text('Legal ball')),
                  DropdownMenuItem(value: 'wide', child: Text('Wide')),
                  DropdownMenuItem(value: 'noBall', child: Text('No ball')),
                  DropdownMenuItem(value: 'bye', child: Text('Bye')),
                  DropdownMenuItem(value: 'legBye', child: Text('Leg bye')),
                ],
                onChanged: (v) => refresh(() => extra = v ?? extra),
              ),
              DropdownButtonFormField<int>(
                initialValue: runs,
                decoration: const InputDecoration(labelText: 'Runs'),
                items: [
                  for (final r in [0, 1, 2, 3, 4, 5, 6])
                    DropdownMenuItem(value: r, child: Text('$r')),
                ],
                onChanged: (v) => refresh(() => runs = v ?? runs),
              ),
              TextField(
                maxLength: 200,
                decoration: const InputDecoration(
                  labelText: 'Correction reason',
                ),
                onChanged: (v) => refresh(() => reason = v.trim()),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: reason.length < 2
                  ? null
                  : () => Navigator.pop(c, true),
              child: const Text('Save amendment'),
            ),
          ],
        ),
      ),
    );
    if (ok == true && mounted) {
      await controller.amendEvent(seq, reason, {
        'kind': 'delivery',
        'extra': extra,
        'runs': runs,
        'wicket': null,
      });
    }
  }

  Future<void> _undoLatest() async {
    final lastActive = controller.recentEvents.reversed
        .where(
          (e) =>
              e['kind'] == 'action' &&
              !controller.recentEvents.any(
                (v) => v['kind'] == 'void' && v['targetSeq'] == e['seq'],
              ),
        )
        .firstOrNull;
    if (lastActive == null) return;
    final seq = lastActive['seq'] as int;
    final reason = await showReasonDialog(
      context,
      title: 'Undo event #$seq?',
      label: 'Correction reason',
      confirmLabel: 'Undo event',
    );
    if (reason != null) {
      await controller.voidEvent(seq, reason);
    }
  }

  Widget _openerWizard({
    required String title,
    required String battingSide,
    required String bowlingSide,
    required String submitLabel,
    required bool showToss,
    required Future<void> Function(
      String striker,
      String nonStriker,
      String bowler,
    )
    onSubmit,
  }) {
    final batters = _players(battingSide);
    final bowlers = _players(
      bowlingSide,
    ).where((p) => _bowlerIds(bowlingSide).contains(p['playerId'])).toList();
    final sId = batters.any((p) => p['playerId'] == selectedStriker)
        ? selectedStriker
        : (batters.firstOrNull?['playerId'] as String?);
    final nsId =
        batters.any(
          (p) => p['playerId'] == selectedNonStriker && p['playerId'] != sId,
        )
        ? selectedNonStriker
        : (batters.where((p) => p['playerId'] != sId).firstOrNull?['playerId']
              as String?);
    final bId = bowlers.any((p) => p['playerId'] == selectedBowler)
        ? selectedBowler
        : (bowlers.firstOrNull?['playerId'] as String?);
    final homeName = (controller.home['name'] as String?) ?? 'Home';
    final awayName = (controller.away['name'] as String?) ?? 'Away';

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(title, style: Theme.of(context).textTheme.titleMedium),
            if (showToss) ...[
              const SizedBox(height: 8),
              SegmentedButton<String>(
                segments: [
                  ButtonSegment(value: 'home', label: Text(homeName)),
                  ButtonSegment(value: 'away', label: Text(awayName)),
                ],
                selected: {tossWinner},
                onSelectionChanged: (s) => setState(() {
                  tossWinner = s.first;
                  selectedStriker = null;
                  selectedNonStriker = null;
                  selectedBowler = null;
                }),
              ),
              const SizedBox(height: 8),
              SegmentedButton<String>(
                segments: const [
                  ButtonSegment(value: 'bat', label: Text('Bat first')),
                  ButtonSegment(value: 'bowl', label: Text('Bowl first')),
                ],
                selected: {tossDecision},
                onSelectionChanged: (s) => setState(() {
                  tossDecision = s.first;
                  selectedStriker = null;
                  selectedNonStriker = null;
                  selectedBowler = null;
                }),
              ),
            ],
            const SizedBox(height: 8),
            if (batters.isNotEmpty)
              DropdownButtonFormField<String>(
                initialValue: sId,
                decoration: const InputDecoration(labelText: 'Striker'),
                items: [
                  for (final p in batters)
                    DropdownMenuItem(
                      value: p['playerId'] as String,
                      child: Text("#${p['jerseyNumber']} ${p['displayName']}"),
                    ),
                ],
                onChanged: (v) => setState(() => selectedStriker = v),
              ),
            if (batters.length > 1)
              DropdownButtonFormField<String>(
                initialValue: nsId,
                decoration: const InputDecoration(labelText: 'Non-striker'),
                items: [
                  for (final p in batters.where((p) => p['playerId'] != sId))
                    DropdownMenuItem(
                      value: p['playerId'] as String,
                      child: Text("#${p['jerseyNumber']} ${p['displayName']}"),
                    ),
                ],
                onChanged: (v) => setState(() => selectedNonStriker = v),
              ),
            if (bowlers.isNotEmpty)
              DropdownButtonFormField<String>(
                initialValue: bId,
                decoration: const InputDecoration(labelText: 'Opening bowler'),
                items: [
                  for (final p in bowlers)
                    DropdownMenuItem(
                      value: p['playerId'] as String,
                      child: Text("#${p['jerseyNumber']} ${p['displayName']}"),
                    ),
                ],
                onChanged: (v) => setState(() => selectedBowler = v),
              ),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: sId != null && nsId != null && bId != null
                  ? () => onSubmit(sId, nsId, bId)
                  : null,
              child: Text(submitLabel),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final state = controller.state;
    final ss = controller.scoringState;
    final phase = (ss['phase'] as String?) ?? 'awaitingToss';
    final homeName = (controller.home['name'] as String?) ?? 'Home';
    final awayName = (controller.away['name'] as String?) ?? 'Away';
    final proj = controller.projection;
    final periodLabel = (proj['periodLabel'] as String?) ?? 'Cricket';
    final scoreSummary = (proj['scoreSummary'] as String?) ?? 'Toss pending';
    final inn = _activeInnings();
    final voidedSeqs = <int>{
      for (final e in controller.recentEvents)
        if (e['kind'] == 'void' && e['targetSeq'] is int) e['targetSeq'] as int,
    };
    final lastActive = controller.recentEvents.reversed
        .where((e) => e['kind'] == 'action' && !voidedSeqs.contains(e['seq']))
        .firstOrNull;
    final i1 = ss['innings1'] as Fields?;
    final tossBatSide = tossDecision == 'bat'
        ? tossWinner
        : (tossWinner == 'home' ? 'away' : 'home');
    final tossBowlSide = tossBatSide == 'home' ? 'away' : 'home';

    return Scaffold(
      appBar: AppBar(
        title: const FittedBox(
          fit: BoxFit.scaleDown,
          child: Text('Cricket live scorer'),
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
                  accent: AppColors.cricketColor,
                  children: [
                    ArenaScoreboard(
                      accent: AppColors.cricketColor,
                      builder: (context) => Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          children: [
                            Text(
                              '$periodLabel • v${controller.version}',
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
                            if (inn != null) ...[
                              Text(
                                "${inn['runs']}/${inn['wickets']} (${_overs((inn['legalBalls'] as int?) ?? 0)} ov)",
                                style: Theme.of(
                                  context,
                                ).textTheme.headlineMedium,
                              ),
                              if (inn['freeHitNext'] == true) ...[
                                const SizedBox(height: 6),
                                Chip(
                                  color: const WidgetStatePropertyAll(
                                    Color(0xff8a351b),
                                  ),
                                  avatar: const Icon(
                                    Icons.bolt,
                                    color: Colors.white,
                                    size: 16,
                                  ),
                                  label: const Text('FREE HIT'),
                                ),
                              ],
                              const SizedBox(height: 6),
                              Wrap(
                                spacing: 6,
                                runSpacing: 4,
                                alignment: WrapAlignment.center,
                                children: [
                                  for (final b
                                      in ((inn['thisOver'] as List?) ??
                                          const []))
                                    DecoratedBox(
                                      decoration: BoxDecoration(
                                        color: ['4', '6'].contains('$b')
                                            ? const Color(0xfff6c18e)
                                            : Colors.white12,
                                        borderRadius: BorderRadius.circular(8),
                                      ),
                                      child: Padding(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 12,
                                          vertical: 7,
                                        ),
                                        child: Text(
                                          '$b',
                                          style: TextStyle(
                                            fontWeight: FontWeight.w800,
                                            color: ['4', '6'].contains('$b')
                                                ? Colors.black
                                                : Colors.white,
                                          ),
                                        ),
                                      ),
                                    ),
                                ],
                              ),
                            ] else
                              Text(
                                scoreSummary,
                                style: Theme.of(context).textTheme.titleLarge,
                                textAlign: TextAlign.center,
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
                      if (phase == 'awaitingToss')
                        _openerWizard(
                          title: 'Toss & opening players',
                          battingSide: tossBatSide,
                          bowlingSide: tossBowlSide,
                          submitLabel: 'Start match',
                          showToss: true,
                          onSubmit: (st, ns, bw) => controller.sendEvent({
                            'kind': 'startMatch',
                            'tossWinnerSide': tossWinner,
                            'decision': tossDecision,
                            'strikerId': st,
                            'nonStrikerId': ns,
                            'bowlerId': bw,
                          }, label: 'Match started.'),
                        ),
                      if (phase == 'inningsBreak' && i1 != null)
                        _openerWizard(
                          title: 'Start 2nd Innings',
                          battingSide: i1['bowlingSide'] as String,
                          bowlingSide: i1['battingSide'] as String,
                          submitLabel: 'Start 2nd Innings',
                          showToss: false,
                          onSubmit: (st, ns, bw) => controller.sendEvent({
                            'kind': 'startInnings2',
                            'strikerId': st,
                            'nonStrikerId': ns,
                            'bowlerId': bw,
                          }, label: '2nd Innings started.'),
                        ),
                      if (phase == 'awaitingSuperOver')
                        _openerWizard(
                          title: 'Super Over — Choose batting first',
                          battingSide: tossBatSide,
                          bowlingSide: tossBowlSide,
                          submitLabel: 'Start Super Over',
                          showToss: false,
                          onSubmit: (st, ns, bw) => controller.sendEvent({
                            'kind': 'startSuperOver',
                            'firstSide': tossBatSide,
                            'strikerId': st,
                            'nonStrikerId': ns,
                            'bowlerId': bw,
                          }, label: 'Super Over started.'),
                        ),
                      if (phase == 'superOverBreak' &&
                          ss['superOver1'] is Fields)
                        _openerWizard(
                          title: 'Super Over Chase',
                          battingSide:
                              (ss['superOver1'] as Fields)['bowlingSide']
                                  as String,
                          bowlingSide:
                              (ss['superOver1'] as Fields)['battingSide']
                                  as String,
                          submitLabel: 'Start Super Over chase',
                          showToss: false,
                          onSubmit: (st, ns, bw) => controller.sendEvent({
                            'kind': 'startSuperOver',
                            'strikerId': st,
                            'nonStrikerId': ns,
                            'bowlerId': bw,
                          }, label: 'Super Over chase started.'),
                        ),
                      if (inn != null) ...[
                        Card(
                          child: Padding(
                            padding: const EdgeInsets.all(12),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 4,
                                  children: [
                                    Chip(
                                      avatar: const Icon(
                                        Icons.sports_cricket,
                                        size: 16,
                                      ),
                                      label: Text(
                                        "* (Strike) ${_playerName(inn['battingSide'] as String, inn['strikerId'] as String?)}",
                                      ),
                                    ),
                                    Chip(
                                      label: Text(
                                        _playerName(
                                          inn['battingSide'] as String,
                                          inn['nonStrikerId'] as String?,
                                        ),
                                      ),
                                    ),
                                    Chip(
                                      label: Text(
                                        "Bowler: ${_playerName(inn['bowlingSide'] as String, inn['bowlerId'] as String?)}",
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                        ),
                        if (inn['bowlerId'] == null) ...[
                          const SizedBox(height: 8),
                          FilledButton.icon(
                            onPressed: () => _selectNextBowler(inn),
                            icon: const Icon(Icons.sports_baseball),
                            label: const Text('Select next bowler'),
                          ),
                        ] else ...[
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            children: [
                              for (final r in [0, 1, 2, 3, 4, 6])
                                SportAction(
                                  '$r',
                                  onPressed: () => _sendDelivery(
                                    extra: 'none',
                                    runs: r,
                                    label: '$r run${r == 1 ? '' : 's'}',
                                  ),
                                ),
                              OutlinedButton(
                                onPressed: () => _recordExtra('wide', 'Wide'),
                                child: const Text('Wd'),
                              ),
                              OutlinedButton(
                                onPressed: () =>
                                    _recordExtra('noBall', 'No ball'),
                                child: const Text('Nb'),
                              ),
                              OutlinedButton(
                                onPressed: () => _recordExtra('bye', 'Bye'),
                                child: const Text('B'),
                              ),
                              OutlinedButton(
                                onPressed: () =>
                                    _recordExtra('legBye', 'Leg bye'),
                                child: const Text('Lb'),
                              ),
                              FilledButton.tonal(
                                onPressed: () => _recordWicket(inn),
                                child: const Text('Wicket'),
                              ),
                              TextButton(
                                onPressed: () => _recordRetire(inn),
                                child: const Text('Retired hurt'),
                              ),
                              if (lastActive != null)
                                OutlinedButton.icon(
                                  onPressed: _undoLatest,
                                  icon: const Icon(Icons.undo, size: 16),
                                  label: Text('Undo #${lastActive['seq']}'),
                                ),
                            ],
                          ),
                          if (lastActive != null) ...[
                            const SizedBox(height: 8),
                            Wrap(
                              spacing: 6,
                              runSpacing: 4,
                              children: [
                                for (final tpl in _quickCommentary)
                                  ActionChip(
                                    label: Text(tpl),
                                    onPressed: () => controller.addCommentary(
                                      lastActive['seq'] as int,
                                      tpl,
                                    ),
                                  ),
                              ],
                            ),
                          ],
                        ],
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
                              : cricketEventLabel(action);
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
                                        if (action?['kind'] == 'delivery' &&
                                            action?['wicket'] == null)
                                          IconButton(
                                            tooltip: 'Amend event #$seq',
                                            visualDensity:
                                                VisualDensity.compact,
                                            icon: const Icon(
                                              Icons.edit_outlined,
                                            ),
                                            onPressed: () =>
                                                _amendDelivery(seq, action!),
                                          ),
                                        IconButton(
                                          tooltip: 'Add note',
                                          visualDensity: VisualDensity.compact,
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
                                          visualDensity: VisualDensity.compact,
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
