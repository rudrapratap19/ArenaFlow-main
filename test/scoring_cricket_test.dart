import 'dart:convert';
import 'dart:io';

import 'package:arenaflow/sports/commands.dart';
import 'package:arenaflow/sports/domain.dart';
import 'package:arenaflow/sports/repository.dart';
import 'package:arenaflow/sports/scoring/cricket_scoring.dart';
import 'package:cloud_firestore/cloud_firestore.dart' hide Settings;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _StoreFake extends Fake implements FirebaseFirestore {}

class _CricketCommandFake implements CommandClient {
  Fields statePayload;
  final List<({String path, Fields body})> sent = [];
  _CricketCommandFake(this.statePayload);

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
  String phase = 'innings1',
  bool freeHitNext = false,
  String? bowlerId = 'a4',
}) => {
  'matchId': 'cr_v1_r1_m1',
  'sport': 'cricket',
  'tournamentId': 'cr',
  'status': 'inProgress',
  'version': 5,
  'eventSeq': 2,
  'isScorer': true,
  'isOrganizer': false,
  'config': {'side': 6, 'overs': 5, 'bowlerOvers': 2, 'tieBreak': 'Super Over'},
  'home': {
    'name': 'Kings',
    'seed': 1,
    'players': [
      {'playerId': 'h1', 'displayName': 'Keeper', 'jerseyNumber': 1, 'role': 'Wicketkeeper'},
      {'playerId': 'h2', 'displayName': 'Bat2', 'jerseyNumber': 2, 'role': 'Batter'},
      {'playerId': 'h3', 'displayName': 'Bat3', 'jerseyNumber': 3, 'role': 'Batter'},
      {'playerId': 'h4', 'displayName': 'Bowl1', 'jerseyNumber': 4, 'role': 'Bowler'},
      {'playerId': 'h5', 'displayName': 'Bowl2', 'jerseyNumber': 5, 'role': 'Bowler'},
      {'playerId': 'h6', 'displayName': 'AR6', 'jerseyNumber': 6, 'role': 'All-rounder'},
    ],
    'extras': {
      'captain': 'h1',
      'keeper': 'h1',
      'bowlers': ['h4', 'h5', 'h6'],
    },
  },
  'away': {
    'name': 'Titans',
    'seed': 2,
    'players': [
      {'playerId': 'a1', 'displayName': 'Keeper', 'jerseyNumber': 1, 'role': 'Wicketkeeper'},
      {'playerId': 'a2', 'displayName': 'Bat2', 'jerseyNumber': 2, 'role': 'Batter'},
      {'playerId': 'a3', 'displayName': 'Bat3', 'jerseyNumber': 3, 'role': 'Batter'},
      {'playerId': 'a4', 'displayName': 'Bowl1', 'jerseyNumber': 4, 'role': 'Bowler'},
      {'playerId': 'a5', 'displayName': 'Bowl2', 'jerseyNumber': 5, 'role': 'Bowler'},
      {'playerId': 'a6', 'displayName': 'AR6', 'jerseyNumber': 6, 'role': 'All-rounder'},
    ],
    'extras': {
      'captain': 'a1',
      'keeper': 'a1',
      'bowlers': ['a4', 'a5', 'a6'],
    },
  },
  'scoringState': {
    'phase': phase,
    'overs': 5,
    'bowlerOvers': 2,
    'side': 6,
    'innings1': phase == 'awaitingToss'
        ? null
        : {
            'battingSide': 'home',
            'bowlingSide': 'away',
            'runs': 10,
            'wickets': 0,
            'legalBalls': 2,
            'thisOver': ['4', 'Nb', '6'],
            'overRuns': [11],
            'freeHitNext': freeHitNext,
            'fallOfWickets': <Fields>[],
            'strikerId': 'h1',
            'nonStrikerId': 'h2',
            'bowlerId': bowlerId,
            'lastOverBowlerId': null,
            'battingOrder': ['h1', 'h2'],
            'outPlayerIds': <String>[],
            'retiredHurtIds': <String>[],
            'bowlerLegalBalls': <String, int>{},
          },
    'innings2': null,
    'superOver1': null,
    'superOver2': null,
  },
  'projection': {
    'periodLabel': phase == 'readyToFinalize'
        ? 'Ready to Finalize'
        : phase == 'awaitingToss'
        ? 'Awaiting Toss'
        : '1st Innings',
    'scoreSummary': '10/0 (0.2)',
    'readyToFinalize': phase == 'readyToFinalize',
  },
  'recentEvents': [
    {
      'seq': 2,
      'kind': 'action',
      'action': {'kind': 'delivery', 'extra': 'none', 'runs': 4, 'wicket': null},
    },
  ],
};

void main() {
  test('O3: Dart CricketScore.parse matches shared cricket.json golden trace', () {
    final raw = jsonDecode(
      File('backend/test/scoring-traces/cricket.json').readAsStringSync(),
    ) as Map<String, dynamic>;
    final parsed = CricketScore.parse(
      (raw['expectedScore'] as Map).cast<String, dynamic>(),
    );
    expect(parsed.innings, 1);
    expect(parsed.runs, 7);
    expect(parsed.wickets, 0);
    expect(parsed.legalBalls, 1);
    expect(parsed.target, 0);
  });

  testWidgets(
    'CricketLiveScorerPage renders dark 320px 1.5x with striker badge, FREE HIT, quick undo, dispatches 4',
    (tester) async {
      tester.view.physicalSize = const Size(320, 2200);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);

      final client = _CricketCommandFake(_state(freeHitNext: true));
      final repo = SportsRepository(_StoreFake(), 'scorer', Sport.cricket, client);
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData.dark(),
          home: MediaQuery(
            data: const MediaQueryData(textScaler: TextScaler.linear(1.5)),
            child: CricketLiveScorerPage(repo: repo, matchId: 'cr_v1_r1_m1'),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('FREE HIT'), findsOneWidget);
      expect(find.textContaining('* (Strike)'), findsOneWidget);
      expect(find.byIcon(Icons.sports_cricket), findsOneWidget);
      expect(find.text('Undo #2'), findsOneWidget);

      await tester.tap(find.widgetWithText(FilledButton, '4'));
      await tester.pumpAndSettle();
      expect(client.sent.length, 1);
      expect(client.sent.first.body['action']['kind'], 'delivery');
      expect(client.sent.first.body['action']['runs'], 4);
      expect(client.sent.first.body['action']['extra'], 'none');

      final finFinder = find.widgetWithText(FilledButton, 'Finalize match');
      await tester.scrollUntilVisible(
        finFinder,
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      expect(tester.widget<ButtonStyleButton>(finFinder).onPressed, isNull);
    },
  );

  testWidgets(
    'CricketLiveScorerPage shows bowler prompt when bowlerId null and enables Finalize when ready',
    (tester) async {
      final c1 = _CricketCommandFake(_state(bowlerId: null));
      await tester.pumpWidget(
        MaterialApp(
          home: CricketLiveScorerPage(
            repo: SportsRepository(_StoreFake(), 'scorer', Sport.cricket, c1),
            matchId: 'cr_v1_r1_m1',
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Select next bowler'), findsOneWidget);

      final c2 = _CricketCommandFake(_state(phase: 'readyToFinalize'));
      await tester.pumpWidget(
        MaterialApp(
          key: const ValueKey('ready'),
          home: CricketLiveScorerPage(
            repo: SportsRepository(_StoreFake(), 'scorer', Sport.cricket, c2),
            matchId: 'cr_v1_r1_m1',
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
