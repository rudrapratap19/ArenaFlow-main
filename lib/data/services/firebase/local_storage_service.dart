import 'package:shared_preferences/shared_preferences.dart';

/// Remove legacy credentials even when Firebase initialization fails.
Future<void> clearLegacySession() async {
  final prefs = await SharedPreferences.getInstance();
  for (final key in const [
    'user_password',
    'user_role',
    'user_id',
    'user_email',
    'remember_me',
  ]) {
    if (prefs.containsKey(key) && !await prefs.remove(key)) {
      throw StateError('Could not clear legacy preferences');
    }
  }
}
