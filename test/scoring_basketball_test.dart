import 'package:arenaflow/sports/commands.dart';
import 'package:arenaflow/sports/domain.dart';
import 'package:arenaflow/sports/repository.dart';
import 'package:arenaflow/sports/scoring/basketball_scoring.dart';
import 'package:cloud_firestore/cloud_firestore.dart' hide Settings;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _StoreFake extends Fake implements FirebaseFirestore {}

class _BasketballCommandFake implements CommandClient {
  Fields statePayload;
  final List<({String path, Fields body})> sent = [];
  _BasketballCommandFake(this.statePayload);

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
  String phase = 'playing',
  int period = 1,
  int homePoints = 20,
  int awayPoints = 18,
  List<String> homeFouledOut = const [],
}) => {
  'matchId': 'bb_v1_r1_m1',
  'sport': 'basketball',
  'tournamentId': 'bb',
  'status': 'inProgress',
  'version': 4,
  'eventSeq': 3,
  'isScorer': true,
  'isOrganizer': false,
  'config': {
    'side': 5,
    'quarterMinutes': 10,
    'overtimeMinutes': 5,
    'foulLimit': 5,
    'timeouts': 3,
  },
  'home': {
    'name': 'Falcons',
    'seed': 1,
    'players': [
      for (int i = 1; i <= 5; i++)
        {
          'playerId': 'h$i',
          'displayName': 'H$i',
          'jerseyNumber': i,
          'role': 'Guard',
        },
    ],
  },
  'away': {
    'name': 'Hawks',
    'seed': 2,
    'players': [
      for (int i = 1; i <= 5; i++)
        {
          'playerId': 'a$i',
          'displayName': 'A$i',
          'jerseyNumber': i,
          'role': 'Forward',
        },
    ],
  },
  'scoringState': {
    'phase': phase,
    'period': period,
    'secondsLeft': phase == 'playing' ? 420 : 0,
    'quarterMinutes': 10,
    'overtimeMinutes': 5,
    'foulLimit': 5,
    'timeoutsLimit': 3,
    'homePoints': homePoints,
    'awayPoints': awayPoints,
    'quarters': [
      {'home': homePoints, 'away': awayPoints},
    ],
    'overtimes': <Fields>[],
    'home': {
      'onCourt': ['h1', 'h2', 'h3', 'h4', 'h5'],
      'bench': <String>[],
      'periodFouls': homeFouledOut.isEmpty ? 2 : 5,
      'totalFouls': homeFouledOut.isEmpty ? 2 : 5,
      'timeoutsUsed': 1,
      'fouls': homeFouledOut.isEmpty ? <String, int>{} : {'h1': 5},
      'fouledOut': homeFouledOut,
    },
    'away': {
      'onCourt': ['a1', 'a2', 'a3', 'a4', 'a5'],
      'bench': <String>[],
      'periodFouls': 1,
      'totalFouls': 1,
      'timeoutsUsed': 0,
      'fouls': <String, int>{},
      'fouledOut': <String>[],
    },
  },
  'projection': {
    'periodLabel': phase == 'readyToFinalize'
        ? 'Ready to Finalize'
        : phase == 'awaitingOvertime'
        ? 'End of Q4 (Tied)'
        : 'Q$period',
    'scoreSummary': '$homePoints - $awayPoints',
    'readyToFinalize': phase == 'readyToFinalize',
  },
  'recentEvents': <Fields>[],
};

void main() {
  testWidgets(
    'BasketballLiveScorerPage renders dark 320px 1.5x with foul-out badge and dispatches +2 shot',
    (tester) async {
      tester.view.physicalSize = const Size(320, 1800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);

      final client = _BasketballCommandFake(
        _state(homeFouledOut: const ['h1']),
      );
      final repo = SportsRepository(
        _StoreFake(),
        'scorer',
        Sport.basketball,
        client,
      );
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData.dark(),
          home: MediaQuery(
            data: const MediaQueryData(textScaler: TextScaler.linear(1.5)),
            child: BasketballLiveScorerPage(repo: repo, matchId: 'bb_v1_r1_m1'),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('Fouled out'), findsOneWidget);
      expect(find.byIcon(Icons.block), findsOneWidget);

      await tester.tap(find.text('+2').first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('H2'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('None / unassisted'));
      await tester.pumpAndSettle();

      expect(client.sent.length, 1);
      expect(client.sent.first.body['action']['kind'], 'shot');
      expect(client.sent.first.body['action']['points'], 2);
      expect(client.sent.first.body['action']['playerId'], 'h2');

      final finFinder = find.widgetWithText(FilledButton, 'Finalize match');
      await tester.scrollUntilVisible(
        finFinder,
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      final finBtn = tester.widget<ButtonStyleButton>(finFinder);
      expect(finBtn.onPressed, isNull);
    },
  );

  testWidgets(
    'BasketballLiveScorerPage shows Start OT 1 when tied and enables Finalize when ready',
    (tester) async {
      final c1 = _BasketballCommandFake(
        _state(
          phase: 'awaitingOvertime',
          period: 4,
          homePoints: 50,
          awayPoints: 50,
        ),
      );
      await tester.pumpWidget(
        MaterialApp(
          home: BasketballLiveScorerPage(
            repo: SportsRepository(_StoreFake(), 'scorer', Sport.basketball, c1),
            matchId: 'bb_v1_r1_m1',
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Start OT 1'), findsOneWidget);

      final c2 = _BasketballCommandFake(
        _state(
          phase: 'readyToFinalize',
          period: 5,
          homePoints: 58,
          awayPoints: 54,
        ),
      );
      await tester.pumpWidget(
        MaterialApp(
          key: const ValueKey('done'),
          home: BasketballLiveScorerPage(
            repo: SportsRepository(_StoreFake(), 'scorer', Sport.basketball, c2),
            matchId: 'bb_v1_r1_m1',
          ),
        ),
      );
      await tester.pumpAndSettle();
      final finBtn = tester.widget<ButtonStyleButton>(
        find.widgetWithText(FilledButton, 'Finalize match'),
      );
      expect(finBtn.onPressed, isNotNull);
    },
  );
}
