import 'dart:async';
import 'package:arenaflow/core/routing/app_router.dart';
import 'package:arenaflow/sports/commands.dart';
import 'package:arenaflow/sports/domain.dart';
import 'package:arenaflow/sports/repository.dart';
import 'package:arenaflow/sports/scoring/play_history.dart';
import 'package:arenaflow/sports/scoring/action_editor.dart';
import 'package:arenaflow/sports/scoring/scoring_controller.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _Client extends Fake implements CommandClient {}

class _Repo extends Fake implements SportsRepository {
  _Repo(this.sport);
  @override
  final Sport sport;
  @override
  final commands = _Client();
  @override
  String get uid => 'ref';
  bool locked = false;
  int commits = 0, loads = 0;
  Completer<Fields>? first;
  @override
  Future<Fields> getScoringState(String matchId) async {
    if (++loads == 1 && first != null) return first!.future;
    return {
      'version': 2,
      'eventSeq': 1,
      'resultRevision': 1,
      'isScorer': true,
      'isOrganizer': true,
      'locked': locked,
      'status': 'finalized',
      for (final side in ['home', 'away'])
        side: {'name': side, 'teamName': side, 'players': []},
    };
  }

  @override
  Future<Fields> historyPage(String id, int version, {int? before}) async => {
    'rows': <Fields>[
      {
        'seq': 1,
        'kind': 'action',
        'periodLabel': 'First',
        'label': 'Original action',
        'action': {
          'kind': actionTemplates(sport).keys.first,
          ...actionTemplates(sport).values.first,
        },
      },
    ],
  };
  @override
  Future<Fields> correction(
    String id,
    Fields proposal, {
    String? confirmation,
  }) async {
    if (confirmation != null) {
      expect(confirmation, 'confirmed');
      commits++;
    }
    return {
      'previous': '1',
      'summary': '2',
      'winnerName': 'home',
      'previousWinner': 'away',
      'stats': [],
      'confirmation': 'confirmed',
    };
  }
}

void main() {
  test(
    'a newer version during the first load triggers one follow-up',
    () async {
      final repo = _Repo(Sport.cricket)..first = Completer<Fields>();
      final stream = StreamController<Fields?>(sync: true);
      final controller = ScoringController(repo, 'm', fixture: stream.stream);
      final loading = controller.load();
      stream.add({'version': 2});
      repo.first!.complete({'version': 1, 'isScorer': true});
      await loading;
      expect(controller.version, 2);
      expect(repo.loads, 2);
      controller.dispose();
      await stream.close();
    },
  );
  for (final sport in Sport.values) {
    testWidgets(
      '$sport organizer can cancel a preview before committing once',
      (tester) async {
        final repo = _Repo(sport);
        await tester.pumpWidget(
          MaterialApp(
            home: Builder(
              builder: (c) => Scaffold(
                body: TextButton(
                  onPressed: () => Navigator.push(
                    c,
                    MaterialPageRoute<void>(
                      builder: (_) => PlayHistory(repo, 'm'),
                    ),
                  ),
                  child: const Text('Review'),
                ),
              ),
            ),
          ),
        );
        Future<void> tap(String label) async {
          await tester.ensureVisible(find.text(label));
          await tester.tap(find.text(label));
          await tester.pumpAndSettle();
        }

        await tap('Review');
        await tap('Amend');
        await tap('Cancel');
        await tap('Remove');
        await tester.enterText(
          find.byType(TextField).first,
          'Confirmed duplicate',
        );
        await tester.pump();
        await tap('Preview correction');
        await tap('Keep editing');
        expect(repo.commits, 0);
        await tap('Preview correction');
        await tap('Confirm correction');
        expect(repo.commits, 1);
      },
    );
    testWidgets('$sport locked results allow history only', (tester) async {
      final repo = _Repo(sport)..locked = true;
      await tester.pumpWidget(MaterialApp(home: PlayHistory(repo, 'm')));
      await tester.pumpAndSettle();
      expect(find.textContaining('Result locked'), findsOneWidget);
      expect(find.text('Amend'), findsNothing);
      expect(find.text('Preview correction'), findsNothing);
    });
  }

  testWidgets('PlayHistory renders dark 320px 1.5x with long names without overflow', (tester) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final repo = _Repo(Sport.cricket);
    await tester.pumpWidget(
      MaterialApp(
        theme: ThemeData.dark(),
        home: MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(1.5)),
          child: PlayHistory(repo, 'm'),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('Result review'), findsOneWidget);
    expect(find.text('Amend'), findsOneWidget);

    await tester.tap(find.text('Amend'));
    await tester.pumpAndSettle();
    expect(find.text('Use action'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
  });

  testWidgets('legacy /sports/football/matches/{id} route renders Page unavailable', (tester) async {
    final navKey = GlobalKey<NavigatorState>();
    await tester.pumpWidget(
      MaterialApp(
        navigatorKey: navKey,
        home: const SizedBox.shrink(),
        onGenerateRoute: (settings) => AppRouter.generateRoute(
          settings,
          signedIn: true,
          organizer: false,
        ),
      ),
    );
    unawaited(navKey.currentState!.pushNamed('/sports/football/matches/legacy_1'));
    await tester.pumpAndSettle();
    expect(find.text('Page unavailable.'), findsOneWidget);
  });

  test('ScoringController ignores late response after dispose', () async {
    final repo = _Repo(Sport.football)..first = Completer<Fields>();
    final controller = ScoringController(repo, 'm');
    final loading = controller.load();
    controller.dispose();
    repo.first!.complete({'version': 2, 'isScorer': true});
    await loading;
    expect(controller.state, isNull);
  });
}
