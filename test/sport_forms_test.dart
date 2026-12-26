import 'package:arenaflow/sports/domain.dart';
import 'package:arenaflow/sports/forms.dart';
import 'package:arenaflow/sports/repository.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class FakeRepo extends Fake implements SportsRepository {
  @override
  final Sport sport;
  FakeRepo(this.sport);
  Player? added;
  Settings? saved;
  @override
  Future<void> addPlayer(String team, Player player) async {
    added = player;
  }

  @override
  Future<void> draft(
    String name,
    String venue,
    DateTime start,
    int capacity,
    Settings settings, {
    required DateTime deadline,
    required String zone,
    EditRecord? current,
  }) async {
    saved = settings;
  }
}

void main() {
  testWidgets(
    'System Back returns through tournament steps with entered details intact',
    (t) async {
      await t.binding.setSurfaceSize(const Size(320, 560));
      addTearDown(() => t.binding.setSurfaceSize(null));
      final repo = FakeRepo(Sport.volleyball);
      await t.pumpWidget(MaterialApp(home: EntryPage(repo, EntryKind.draft)));
      await t.enterText(find.byType(TextFormField).first, 'Coastal Cup');
      await t.enterText(find.byType(TextFormField).at(1), 'North Hall');
      for (int i = 0; i < 2; i++) {
        await t.ensureVisible(find.text('Continue'));
        await t.pumpAndSettle();
        await t.tap(find.text('Continue'));
        await t.pumpAndSettle();
      }
      expect(find.text('Competition rules'), findsOneWidget);
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expect(find.text('Schedule'), findsOneWidget);
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expect(find.text('Coastal Cup'), findsOneWidget);
      expect(find.text('North Hall'), findsOneWidget);
      expect(find.text('Discard changes?'), findsNothing);
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expect(find.text('Discard changes?'), findsOneWidget);
      expect(repo.saved, isNull);
    },
  );

  for (final sport in Sport.values) {
    testWidgets('$sport private draft uses only this sport preset', (
      tester,
    ) async {
      final repo = FakeRepo(sport);
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData.dark(),
          home: EntryPage(repo, EntryKind.draft),
        ),
      );
      await tester.enterText(
        find.byType(TextFormField).first,
        'Test tournament',
      );
      await tester.enterText(find.byType(TextFormField).at(1), 'Main court');
      await tester.pumpAndSettle();
      for (final title in ['Schedule', 'Competition rules']) {
        await tester.ensureVisible(find.text('Continue'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Continue'));
        await tester.pumpAndSettle();
        expect(find.text(title), findsOneWidget);
      }
      await tester.ensureVisible(find.text('Save private draft'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Save private draft'), warnIfMissed: true);
      await tester.pump();
      expect(repo.saved?.sport, sport);
      expect(repo.saved?.toMap(), sport.defaults);
    });
    testWidgets('$sport player creation at large text', (tester) async {
      final repo = FakeRepo(sport);
      tester.view.physicalSize = const Size(320, 780);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        MaterialApp(
          home: MediaQuery(
            data: const MediaQueryData(textScaler: TextScaler.linear(1.5)),
            child: EntryPage(repo, EntryKind.player, team: 'id'),
          ),
        ),
      );
      await tester.enterText(find.byType(TextFormField).first, 'Jordan');
      await tester.enterText(find.byType(TextFormField).last, '7');
      await tester.tap(find.text('Save'));
      await tester.pump();
      expect(repo.added?.role, sport.roles.first);
      expect(repo.added?.jersey, 7);
    });
  }
}
