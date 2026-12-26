import 'package:arenaflow/core/theme/app_theme.dart';
import 'package:arenaflow/core/widgets/arena_ui.dart';
import 'package:arenaflow/sports/home.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('event filters distinguish full, overdue and underway events', () {
    final now = DateTime.utc(2027);
    final event = <String, dynamic>{
      'status': 'open',
      'competitionStatus': 'inProgress',
      'capacity': 8,
      'confirmedCount': 7,
      'startsAt': Timestamp.fromDate(now.add(const Duration(days: 2))),
      'registrationDeadline': Timestamp.fromDate(
        now.add(const Duration(days: 1)),
      ),
    };
    for (int f = 0; f <= 3; f++) {
      expect(eventMatchesFilter(event, f, now), isTrue);
    }
    expect(
      eventMatchesFilter({...event, 'confirmedCount': 8}, 1, now),
      isFalse,
    );
    expect(
      eventMatchesFilter(event, 1, now.add(const Duration(days: 1))),
      isFalse,
    );
    expect(
      eventMatchesFilter({...event, 'status': 'cancelled'}, 2, now),
      isFalse,
    );
    expect(
      eventMatchesFilter({...event, 'competitionStatus': 'completed'}, 3, now),
      isFalse,
    );
  });
  for (final width in [320.0, 390.0, 720.0]) {
    testWidgets('dashboard navigation at $width', (t) async {
      await t.binding.setSurfaceSize(Size(width, 700));
      addTearDown(() => t.binding.setSurfaceSize(null));
      int page = 0;
      await t.pumpWidget(
        MaterialApp(
          theme: width == 390 ? AppTheme.lightTheme : AppTheme.darkTheme,
          home: MediaQuery(
            data: MediaQueryData(
              size: Size(width, 700),
              textScaler: TextScaler.linear(width == 320 ? 1.5 : 1),
            ),
            child: StatefulBuilder(
              builder: (context, refresh) {
                void select(int i) => refresh(() => page = i);
                return Scaffold(
                  bottomNavigationBar: ArenaNavigation(page, select),
                  body: ListView(
                    padding: const EdgeInsets.all(16),
                    children: [
                      SportTiles(selected: null, onSelect: (_) {}),
                      ArenaQuickActions(select),
                    ],
                  ),
                );
              },
            ),
          ),
        ),
      );
      await t.tap(find.text('Find events'));
      await t.pumpAndSettle();
      expect(page, 1);
      await t.tap(find.text('Teams'));
      await t.pumpAndSettle();
      expect(page, 2);
      await t.tap(find.byIcon(Icons.person_outline));
      await t.pumpAndSettle();
      expect(page, 3);
      expect(t.takeException(), isNull);
    });
  }
  testWidgets('sticky score returns to full scoreboard', (t) async {
    await t.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScoreWorkspace(
            summary: '2–1 · Second half',
            accent: Colors.teal,
            children: const [SizedBox(height: 200), SizedBox(height: 900)],
          ),
        ),
      ),
    );
    await t.drag(find.byType(ListView), const Offset(0, -350));
    await t.pumpAndSettle();
    expect(find.text('2–1 · Second half'), findsOneWidget);
    await t.tap(find.byIcon(Icons.keyboard_arrow_up));
    await t.pumpAndSettle();
    expect(find.text('2–1 · Second half'), findsNothing);
  });
}
