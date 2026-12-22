import 'domain.dart';

String? squadError(
  Settings settings,
  Fields selection,
  Map<String, String> roles,
) {
  final starters = List<String>.from(selection['starters']);
  final bench = List<String>.from(selection['bench']);
  final ids = [...starters, ...bench];
  if (starters.length != settings.side) {
    return 'Choose exactly ${settings.side} starters.';
  }
  if (ids.toSet().length != ids.length ||
      ids.length > 30 ||
      ids.any((id) => !settings.sport.roles.contains(roles[id]))) {
    return 'Choose distinct active players.';
  }
  switch (settings) {
    case FootballSettings():
      if (ids.length > settings.squad) {
        return 'Select at most ${settings.squad} players.';
      }
      if (starters.where((id) => roles[id] == 'Goalkeeper').length != 1) {
        return 'Start exactly one goalkeeper.';
      }
    case CricketSettings():
      if (bench.isNotEmpty ||
          !starters.contains(selection['captain']) ||
          !starters.contains(selection['keeper']) ||
          roles[selection['keeper']] != 'Wicketkeeper') {
        return 'Select a captain and wicketkeeper from the side.';
      }
      final bowlers = List<String>.from(selection['bowlers']);
      final needed = (settings.overs / settings.bowlerOvers).ceil();
      if (bowlers.toSet().length != bowlers.length ||
          bowlers.length < needed ||
          bowlers.any(
            (id) =>
                !starters.contains(id) ||
                !['Bowler', 'All-rounder'].contains(roles[id]),
          )) {
        return 'Choose at least $needed eligible bowlers.';
      }
    case VolleyballSettings():
      final libero = selection['libero'];
      if (libero != null &&
          (!bench.contains(libero) || roles[libero] != 'Libero')) {
        return 'Designate a libero outside the starting six.';
      }
    case BasketballSettings():
      break;
  }
  return null;
}
