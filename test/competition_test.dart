import 'dart:convert';
import 'dart:io';
import 'package:arenaflow/sports/bracket.dart';
import 'package:arenaflow/sports/commands.dart';
import 'package:arenaflow/sports/domain.dart';
import 'package:arenaflow/sports/home.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final traces =
      jsonDecode(File('backend/test/traces.json').readAsStringSync()) as List;

  for (final trace in traces) {
    final sport = Sport.values.byName(trace['sport'] as String);
    final tournamentId = trace['tournamentId'] as String;
    final count = trace['count'] as int;
    final version = trace['bracketVersion'] as int;

    test('$sport ($count teams) decodes every shared 4E trace stage', () {
      for (final stage in ['initial', 'scheduled', 'afterFirst', 'completed']) {
        final data = trace[stage] as Fields;
        final rows = (data['fixtures'] as List).cast<Fields>();
        final bracket = LiveBracket.parse(
          sport,
          tournamentId,
          version,
          rows,
          expectedCount: count - 1,
        );
        expect(bracket.fixtures.length, count - 1);
        expect(bracket.fixtures.last.isFinal, isTrue);
        if (stage == 'initial') {
          expect(bracket.scheduledFixtures, isEmpty);
          expect(bracket.unscheduledFixtures.length, count - 1);
        } else if (stage == 'scheduled') {
          expect(bracket.scheduledFixtures.length, count - 1);
          expect(bracket.unscheduledFixtures, isEmpty);
        } else if (stage == 'completed') {
          expect(
            bracket.fixtures.every((f) => f.status == 'finalized'),
            isTrue,
          );
          expect(bracket.fixtures.last.winnerName, data['championName']);
        }
      }
      if (trace['afterSemis'] != null) {
        final semis = trace['afterSemis'] as Fields;
        final bracket = LiveBracket.parse(
          sport,
          tournamentId,
          version,
          (semis['fixtures'] as List).cast<Fields>(),
          expectedCount: count - 1,
        );
        expect(bracket.fixtures.last.status, 'ready');
        expect(bracket.fixtures.last.homeName, isNotNull);
        expect(bracket.fixtures.last.awayName, isNotNull);
      }
    });

    test('$sport ($count teams) rejects wrong count, broken link and version mismatch', () {
      final rows = ((trace['initial'] as Fields)['fixtures'] as List)
          .cast<Fields>();
      expect(
        () => LiveBracket.parse(
          sport,
          tournamentId,
          version,
          rows,
          expectedCount: count,
        ),
        throwsFormatException,
      );
      expect(
        () => LiveBracket.parse(sport, tournamentId, 2, rows),
        throwsFormatException,
      );
      if (rows.length > 1) {
        expect(
          () => LiveBracket.parse(
            sport,
            tournamentId,
            version,
            rows.skip(1).toList(),
          ),
          throwsFormatException,
        );
      }
    });
  }

  test('roundLabel names final, semifinal, quarterfinal and round of 16', () {
    expect(roundLabel(4, 4), 'Final');
    expect(roundLabel(3, 4), 'Semifinal');
    expect(roundLabel(2, 4), 'Quarterfinal');
    expect(roundLabel(1, 4), 'Round of 16');
  });

  test('4E command error messages are user-friendly', () {
    expect(commandMessage('scoring_unavailable'), contains('Official scoring'));
    expect(commandMessage('schedule_conflict'), contains('overlaps'));
    expect(commandMessage('dependency_conflict'), contains('predecessor'));
    expect(commandMessage('scorer_required'), contains('assigned scorer'));
    expect(commandMessage('downstream_started'), contains('next match'));
  });

  testWidgets('BracketView renders byes, pending opponents and champion in dark small screen', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final football = traceBySport(traces, 'football');
    final initial = LiveBracket.parse(
      Sport.football,
      football['tournamentId'] as String,
      1,
      ((football['initial'] as Fields)['fixtures'] as List).cast<Fields>(),
    );
    final completed = football['completed'] as Fields;

    await tester.pumpWidget(
      MaterialApp(
        theme: ThemeData.dark(),
        home: MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(1.5)),
          child: Scaffold(
            body: Builder(
              builder: (context) => ListView(
                children: [
                  championBanner(context, {
                    'competitionStatus': 'completed',
                    'championName': completed['championName'],
                    'runnerUpName': completed['runnerUpName'],
                  }),
                  BracketView(bracket: initial, zone: 'Asia/Kolkata'),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    expect(find.text('First-round byes'), findsOneWidget);
    expect(find.textContaining('Bye to Final'), findsOneWidget);
    expect(find.textContaining('Winner of Semifinal 2'), findsOneWidget);
    expect(find.text('Unscheduled'), findsWidgets);
    expect(find.text('Score pending'), findsWidgets);
  });

  testWidgets('ScheduleView separates scheduled and unscheduled fixtures', (
    tester,
  ) async {
    final cricket = traceBySport(traces, 'cricket');
    final rows = ((cricket['initial'] as Fields)['fixtures'] as List)
        .cast<Fields>()
        .map((r) => Map<String, dynamic>.from(r))
        .toList();
    rows[0]['scheduledTime'] = '2027-01-10T10:00:00.000Z';
    rows[0]['endsAt'] = '2027-01-10T11:30:00.000Z';
    rows[0]['venue'] = 'Pitch 1';
    final bracket = LiveBracket.parse(
      Sport.cricket,
      cricket['tournamentId'] as String,
      1,
      rows,
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ListView(
            children: [ScheduleView(bracket: bracket, zone: 'Asia/Kolkata')],
          ),
        ),
      ),
    );
    expect(find.text('Scheduled'), findsOneWidget);
    expect(find.text('Unscheduled'), findsOneWidget);
    expect(find.textContaining('Pitch 1'), findsOneWidget);
  });

  testWidgets('BracketView shows horizontal toggle on wide screens', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final basketball = traceBySport(traces, 'basketball');
    final bracket = LiveBracket.parse(
      Sport.basketball,
      basketball['tournamentId'] as String,
      1,
      ((basketball['completed'] as Fields)['fixtures'] as List).cast<Fields>(),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ListView(
            children: [BracketView(bracket: bracket, zone: 'UTC')],
          ),
        ),
      ),
    );
    expect(find.text('Rounds'), findsOneWidget);
    expect(find.text('Bracket'), findsOneWidget);
    await tester.tap(find.text('Bracket'));
    await tester.pumpAndSettle();
    expect(find.text('Quarterfinal'), findsOneWidget);
    expect(find.text('Semifinal'), findsOneWidget);
    expect(find.text('Final'), findsOneWidget);
  });
}

Fields traceBySport(List traces, String sport) =>
    traces.firstWhere((t) => t['sport'] == sport) as Fields;
