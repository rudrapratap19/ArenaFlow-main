import 'package:arenaflow/sports/domain.dart';
import 'package:arenaflow/sports/home.dart';
import 'package:arenaflow/sports/repository.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'management_test.dart' show CommandStub, StoreStub;

void main() {
  for (final sport in Sport.values) {
    testWidgets(
      '${sport.name} submits distinct starters and sport assignments',
      (tester) async {
        await tester.binding.setSurfaceSize(const Size(360, 3400));
        addTearDown(() => tester.binding.setSurfaceSize(null));
        final commands = CommandStub();
        final settings = sport.settings({
          ...sport.defaults,
          if (sport == Sport.cricket) 'side': 6,
        });
        final roles = switch (sport) {
          Sport.football => ['Goalkeeper', ...List.filled(4, 'Forward')],
          Sport.basketball => List.filled(5, 'Guard'),
          Sport.volleyball => [...List.filled(6, 'Setter'), 'Libero'],
          Sport.cricket => ['Wicketkeeper', ...List.filled(5, 'Bowler')],
        };
        final page = SquadEditor(
          SportsRepository(StoreStub(), 'owner', sport, commands),
          'route',
          EditRecord('club', {'name': 'Club', 'rosterVersion': 7}),
          settings,
          [
            for (final (i, role) in roles.indexed)
              EditRecord('$i', {
                'role': role,
                'displayName': 'Player $i',
                'jerseyNumber': i + 1,
              }),
          ],
          null,
        );
        await tester.pumpWidget(
          MaterialApp(
            theme: ThemeData.dark(),
            home: Builder(
              builder: (context) => TextButton(
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute(builder: (_) => page),
                ),
                child: const Text('Start'),
              ),
            ),
          ),
        );
        Future<void> tap(Finder finder) async {
          await tester.tap(finder);
          await tester.pumpAndSettle();
        }

        await tap(find.text('Start'));
        expect(
          tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
          isNull,
        );
        for (int i = 0; i < settings.side; i++) {
          await tap(find.text('Starter').at(sport == Sport.volleyball ? 0 : i));
        }
        if (sport == Sport.cricket) {
          await tap(find.text('Captain').first);
          await tap(find.text('Keeper'));
          for (int i = 0; i < 5; i++) {
            await tap(find.text('Bowling').at(i));
          }
        }
        if (sport == Sport.volleyball) {
          await tap(find.text('Bench').last);
          await tap(find.text('Designate libero'));
        }
        await tap(find.text('Confirm free registration'));
        final selection = commands.data!['selection'];
        expect(
          selection['starters'],
          List.generate(settings.side, (i) => '$i'),
        );
        expect(commands.data!['team'], {'id': 'club', 'sport': sport.name});
        if (sport == Sport.volleyball) expect(selection['libero'], '6');
        if (sport == Sport.cricket) expect(selection['bowlers'], hasLength(5));
      },
    );
  }
}
