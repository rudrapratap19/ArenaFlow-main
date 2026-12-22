import '../../sports/domain.dart';
import 'package:flutter/material.dart';
import '../../presentation/views/auth/login_page.dart';
import '../../presentation/views/auth/sign_up_page.dart';
import '../../sports/home.dart';

class AppRouter {
  static const String login = '/';
  static const String signUp = '/signup';
  static const String adminPanel = '/admin';
  static const String userPanel = '/user';

  static const String teamsList = '/teams-list';
  static const String addTeam = '/add-team';
  static const String teamRoster = '/team-roster';
  static const String addPlayer = '/add-player';
  static const String playerProfile = '/player-profile';

  static const String createTournament = '/create-tournament';
  static const String tournamentsList = '/tournaments-list';
  static const String tournamentDetails = '/tournament-details';
  static const String bracketView = '/bracket-view';
  static const String standings = '/standings';

  static const String matchMaking = '/match-making';
  static const String scheduledMatches = '/scheduled-matches';
  static const String matchDetails = '/match-details';

  static Route<dynamic> generateRoute(
    RouteSettings settings, {
    required bool signedIn,
    required bool organizer,
  }) {
    if (!signedIn && settings.name != signUp) {
      return _buildRoute(const LoginPage());
    }
    if (signedIn && (settings.name == login || settings.name == signUp)) {
      return _buildRoute(const SportsHome());
    }
    if (!organizer &&
        const {
          adminPanel,
          createTournament,
          matchMaking,
        }.contains(settings.name)) {
      return _buildRoute(
        const Scaffold(body: Center(child: Text('Organizer access required.'))),
      );
    }
    if (settings.name == signUp) return _buildRoute(const SignUpPage());
    if (settings.name == userPanel || settings.name == adminPanel) {
      return _buildRoute(const SportsHome());
    }
    final parts = Uri.tryParse(settings.name ?? '')?.pathSegments;
    if (parts case ['sports', final key, 'publicFixtures', final id]) {
      for (final sport in Sport.values) {
        if (sport.name == key &&
            RegExp(r'^[A-Za-z0-9_-]{1,128}$').hasMatch(id)) {
          return _buildRoute(PublicFixturePage(sport, id));
        }
      }
    }
    return _buildRoute(
      const Scaffold(body: Center(child: Text('Page unavailable.'))),
    );
  }

  static Route<dynamic> _buildRoute(Widget page) {
    return MaterialPageRoute(builder: (_) => page);
  }
}
