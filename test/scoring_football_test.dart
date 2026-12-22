import 'package:arenaflow/sports/commands.dart';
import 'package:arenaflow/sports/domain.dart';
import 'package:arenaflow/sports/repository.dart';
import 'package:arenaflow/sports/scoring/football_scoring.dart';
import 'package:cloud_firestore/cloud_firestore.dart' hide Settings;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _StoreFake extends Fake implements FirebaseFirestore {}

class _ScoringCommandFake implements CommandClient {
  Fields statePayload;
  final List<({String path, Fields body})> sent = [];
  _ScoringCommandFake(this.statePayload);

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

Fields _footballState({String phase = 'firstHalf', int homeGoals = 0, int awayGoals = 0}) => {
  'matchId': 'cup_v1_r1_m1',
  'sport': 'football',
  'tournamentId': 'cup',
  'status': 'inProgress',
  'version': 2,
  'eventSeq': 0,
  'isScorer': true,
  'isOrganizer': false,
  'config': {'side': 5, 'squad': 12, 'halfMinutes': 15, 'tieBreak': 'Penalties'},
  'home': {
    'name': 'Rovers',
    'seed': 1,
    'players': [
      {'playerId': 'h1', 'displayName': 'Keeper', 'jerseyNumber': 1, 'role': 'Goalkeeper'},
      {'playerId': 'h2', 'displayName': 'Striker', 'jerseyNumber': 9, 'role': 'Forward'},
    ],
  },
  'away': {
    'name': 'United',
    'seed': 2,
    'players': [
      {'playerId': 'a1', 'displayName': 'Goalie', 'jerseyNumber': 1, 'role': 'Goalkeeper'},
      {'playerId': 'a2', 'displayName': 'Winger', 'jerseyNumber': 7, 'role': 'Forward'},
    ],
  },
  'scoringState': {
    'phase': phase,
    'regulationHome': homeGoals,
    'regulationAway': awayGoals,
    'extraTimeHome': 0,
    'extraTimeAway': 0,
    'homePenalties': 0,
    'awayPenalties': 0,
    'shootoutKicks': <Fields>[],
    'home': {
      'onPitch': ['h1', 'h2'],
      'bench': <String>[],
      'subbedOff': <String>[],
      'sentOff': <String>[],
    },
    'away': {
      'onPitch': ['a1', 'a2'],
      'bench': <String>[],
      'subbedOff': <String>[],
      'sentOff': <String>[],
    },
  },
  'projection': {
    'periodLabel': phase == 'readyToFinalize' ? 'Ready to Finalize' : '1st Half',
    'scoreSummary': '$homeGoals - $awayGoals',
    'readyToFinalize': phase == 'readyToFinalize',
  },
  'recentEvents': <Fields>[],
};

void main() {
  test('Stage 5 command error messages are user-friendly', () {
    expect(commandMessage('scoring_not_started'), contains('Start this match'));
    expect(commandMessage('player_not_eligible'), contains('not eligible'));
    expect(commandMessage('period_closed'), contains('match phase'));
    expect(commandMessage('invalid_correction'), contains('later event'));
    expect(commandMessage('match_not_complete'), contains('Finish the match'));
  });

  testWidgets('FootballLiveScorerPage renders dark small screen and disables Finalize until ready', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final client = _ScoringCommandFake(_footballState());
    final repo = SportsRepository(_StoreFake(), 'scorer', Sport.football, client);

    await tester.pumpWidget(
      MaterialApp(
        theme: ThemeData.dark(),
        home: MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(1.5)),
          child: FootballLiveScorerPage(repo: repo, matchId: 'cup_v1_r1_m1'),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Goal Rovers'), findsOneWidget);
    expect(find.text('End 1st half'), findsOneWidget);
    final finalizeBtn = tester.widget<ButtonStyleButton>(
      find.widgetWithText(FilledButton, 'Finalize match'),
    );
    expect(finalizeBtn.onPressed, isNull);
  });

  testWidgets('FootballLiveScorerPage records goal and enables Finalize when readyToFinalize', (
    tester,
  ) async {
    final client = _ScoringCommandFake(_footballState());
    final repo = SportsRepository(_StoreFake(), 'scorer', Sport.football, client);

    await tester.pumpWidget(
      MaterialApp(
        home: FootballLiveScorerPage(repo: repo, matchId: 'cup_v1_r1_m1'),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Goal Rovers'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Striker'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('None'));
    await tester.pumpAndSettle();

    expect(client.sent.length, 1);
    expect(client.sent.first.body['action']['kind'], 'goal');
    expect(client.sent.first.body['action']['scorerPlayerId'], 'h2');

    // Now test readyToFinalize enables the Finalize button.
    final client2 = _ScoringCommandFake(
      _footballState(phase: 'readyToFinalize', homeGoals: 2, awayGoals: 1),
    );
    final repo2 = SportsRepository(_StoreFake(), 'scorer', Sport.football, client2);
    await tester.pumpWidget(
      MaterialApp(
        key: const ValueKey('ready'),
        home: FootballLiveScorerPage(repo: repo2, matchId: 'cup_v1_r1_m1'),
      ),
    );
    await tester.pumpAndSettle();

    final btn = tester.widget<ButtonStyleButton>(
      find.widgetWithText(FilledButton, 'Finalize match'),
    );
    expect(btn.onPressed, isNotNull);
  });
}
