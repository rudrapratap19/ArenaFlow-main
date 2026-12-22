import 'package:arenaflow/sports/commands.dart';
import 'package:arenaflow/sports/domain.dart';
import 'package:arenaflow/sports/repository.dart';
import 'package:arenaflow/sports/scoring/volleyball_scoring.dart';
import 'package:cloud_firestore/cloud_firestore.dart' hide Settings;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _StoreFake extends Fake implements FirebaseFirestore {}

class _VolleyballCommandFake implements CommandClient {
  Fields statePayload;
  final List<({String path, Fields body})> sent = [];
  _VolleyballCommandFake(this.statePayload);

  @override
  Future<Fields> get(String path) async => statePayload;

  @override
  Future<Fields> send(
    String path,
    Fields body, {
    bool patch = false,
    bool put = false,
    bool emptyBody = false,
  }) async {
    sent.add((path: path, body: body));
    return {'version': (statePayload['version'] as int) + 1};
  }

  @override
  Future<Fields?> lookupOperation(Sport sport, String key) async => null;
}

Fields _state({
  String phase = 'setInProgress',
  int homeSets = 0,
  int awaySets = 0,
  int homePoints = 12,
  int awayPoints = 11,
  int currentSet = 1,
}) => {
  'matchId': 'vb_v1_r1_m1',
  'sport': 'volleyball',
  'tournamentId': 'vb',
  'status': 'inProgress',
  'version': 3,
  'eventSeq': 2,
  'isScorer': true,
  'isOrganizer': false,
  'config': {'side': 6, 'bestOf': 3, 'setTarget': 25, 'decider': 15, 'margin': 2},
  'home': {
    'name': 'Spikers',
    'seed': 1,
    'players': [
      for (int i = 1; i <= 6; i++)
        {'playerId': 'h$i', 'displayName': 'H$i', 'jerseyNumber': i, 'role': 'Setter'},
    ],
  },
  'away': {
    'name': 'Blockers',
    'seed': 2,
    'players': [
      for (int i = 1; i <= 6; i++)
        {'playerId': 'a$i', 'displayName': 'A$i', 'jerseyNumber': i, 'role': 'Setter'},
    ],
  },
  'scoringState': {
    'phase': phase,
    'currentSet': currentSet,
    'bestOf': 3,
    'setTarget': 25,
    'decider': 15,
    'margin': 2,
    'homeSets': homeSets,
    'awaySets': awaySets,
    'homePoints': homePoints,
    'awayPoints': awayPoints,
    'servingSide': 'home',
    'completedSets': homeSets > 0
        ? [
            {'home': 25, 'away': 22},
          ]
        : <Fields>[],
    'home': {
      'rotation': ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
      'bench': <String>[],
      'liberoId': null,
      'timeoutsUsed': 0,
    },
    'away': {
      'rotation': ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'],
      'bench': <String>[],
      'liberoId': null,
      'timeoutsUsed': 0,
    },
  },
  'projection': {
    'periodLabel': phase == 'readyToFinalize' ? 'Ready to Finalize' : 'Set $currentSet',
    'scoreSummary': 'Sets $homeSets-$awaySets | Points $homePoints-$awayPoints',
    'readyToFinalize': phase == 'readyToFinalize',
  },
  'recentEvents': <Fields>[],
};

void main() {
  testWidgets('VolleyballLiveScorerPage renders dark 320px 1.5x with serving indicator and dispatches +1 rally', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 1800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final client = _VolleyballCommandFake(_state());
    final repo = SportsRepository(_StoreFake(), 'scorer', Sport.volleyball, client);
    await tester.pumpWidget(
      MaterialApp(
        theme: ThemeData.dark(),
        home: MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(1.5)),
          child: VolleyballLiveScorerPage(repo: repo, matchId: 'vb_v1_r1_m1'),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Serving: Spikers'), findsOneWidget);
    await tester.tap(find.text('+1 Spikers'));
    await tester.pumpAndSettle();
    expect(client.sent.length, 1);
    expect(client.sent.first.body['action']['kind'], 'rally');
    expect(client.sent.first.body['action']['winnerSide'], 'home');

    final finFinder = find.widgetWithText(FilledButton, 'Finalize match');
    await tester.scrollUntilVisible(
      finFinder,
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    final finBtn = tester.widget<ButtonStyleButton>(finFinder);
    expect(finBtn.onPressed, isNull);
  });

  testWidgets('VolleyballLiveScorerPage shows Start Set 2 in betweenSets and enables Finalize when clinched', (
    tester,
  ) async {
    final c1 = _VolleyballCommandFake(_state(phase: 'betweenSets', homeSets: 1, homePoints: 0, awayPoints: 0));
    await tester.pumpWidget(
      MaterialApp(
        home: VolleyballLiveScorerPage(
          repo: SportsRepository(_StoreFake(), 'scorer', Sport.volleyball, c1),
          matchId: 'vb_v1_r1_m1',
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Start Set 2'), findsOneWidget);

    final c2 = _VolleyballCommandFake(_state(phase: 'readyToFinalize', homeSets: 2, awaySets: 0));
    await tester.pumpWidget(
      MaterialApp(
        key: const ValueKey('done'),
        home: VolleyballLiveScorerPage(
          repo: SportsRepository(_StoreFake(), 'scorer', Sport.volleyball, c2),
          matchId: 'vb_v1_r1_m1',
        ),
      ),
    );
    await tester.pumpAndSettle();
    final finBtn = tester.widget<ButtonStyleButton>(
      find.widgetWithText(FilledButton, 'Finalize match'),
    );
    expect(finBtn.onPressed, isNotNull);
  });
}
