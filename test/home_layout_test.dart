import 'package:arenaflow/core/theme/app_theme.dart';
import 'package:arenaflow/sports/home.dart';
import 'package:arenaflow/sports/domain.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  for (final dark in [false, true]) {
    testWidgets(
      'Home controls remain reachable in ${dark ? 'dark' : 'light'} mode with large type',
      (t) async {
        await t.binding.setSurfaceSize(const Size(320, 680));
        addTearDown(() => t.binding.setSurfaceSize(null));
        int access = 0, events = 0;
        Sport? selection;
        await t.pumpWidget(
          MaterialApp(
            theme: dark ? AppTheme.darkTheme : AppTheme.lightTheme,
            home: MediaQuery(
              data: const MediaQueryData(textScaler: TextScaler.linear(1.7)),
              child: Scaffold(
                body: SingleChildScrollView(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      HomeHeader(
                        name: 'A player with a particularly long name',
                        approval: null,
                        onAccess: () => access++,
                      ),
                      SportTiles(
                        selected: Sport.cricket,
                        onSelect: (s) => selection = s,
                      ),
                      HomeEventTile(Sport.football, {
                        'name': 'The intercity football championship',
                        'venue': 'Main field, sports complex',
                        'startsAt': Timestamp.fromDate(
                          DateTime.utc(2027, 1, 2),
                        ),
                        'registrationDeadline': Timestamp.fromDate(
                          DateTime.utc(2026, 1, 1),
                        ),
                        'status': 'open',
                        'capacity': 8,
                        'confirmedCount': 3,
                        'timeZone': 'Asia/Kolkata',
                      }, () => events++),
                    ],
                  ),
                ),
              ),
            ),
          ),
        );
        Future<void> tap(String name) async {
          await t.ensureVisible(find.text(name));
          await t.pumpAndSettle();
          await t.tap(find.text(name));
          await t.pump();
        }

        await tap('Organizer access');
        expect(access, 1);
        for (final sport in Sport.values) {
          await tap(sport.label);
          expect(selection, sport);
        }
        await tap('The intercity football championship');
        expect(events, 1);
        expect(find.text('Registration closed'), findsOneWidget);
        expect(find.text('3/8 teams'), findsOneWidget);
        expect(t.takeException(), isNull);
      },
    );
  }
}
