import 'dart:async';
import 'package:arenaflow/core/routing/app_router.dart';
import 'package:arenaflow/core/utils/helpers.dart';
import 'package:arenaflow/data/models/auth/user_model.dart';
import 'package:arenaflow/data/repositories/auth/auth_repository.dart';
import 'package:arenaflow/data/services/firebase/local_storage_service.dart';
import 'package:arenaflow/presentation/blocs/auth/auth_bloc.dart';
import 'package:arenaflow/presentation/views/auth/sign_up_page.dart';
import 'package:arenaflow/presentation/views/auth/login_page.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

const captain = UserModel(
  uid: 'a',
  name: 'Captain',
  role: UserRole.participant,
);

class FakeAuth implements AuthRepository {
  final sessions = StreamController<User?>();
  final response = Completer<UserModel>();
  int requests = 0;
  @override
  String? unverifiedEmail;
  int sends = 0;
  @override
  Future<void> sendVerification() async {
    sends++;
  }

  @override
  Stream<void> profileChanges(UserModel profile) => const Stream.empty();
  UserModel? current;
  @override
  Stream<User?> get authStateChanges => sessions.stream;
  @override
  Future<UserModel> signIn(String email, String password) {
    requests++;
    return response.future;
  }

  @override
  Future<UserModel> signUp(String name, String email, String password) =>
      signIn(email, password);
  @override
  Future<UserModel?> checkAuthState({bool refreshIdentity = true}) async =>
      current;
  @override
  Future<void> signOut() async {
    current = null;
  }

  @override
  Future<void> resetPassword(String email) async {}
}

void main() {
  late FakeAuth repo;
  late AuthBloc bloc;
  setUp(() {
    repo = FakeAuth();
    bloc = AuthBloc(authRepository: repo);
  });
  tearDown(() async {
    await bloc.close();
    await repo.sessions.close();
  });
  for (final dark in [true, false]) {
    testWidgets('Sign in to reset keeps the email at large text, dark=$dark', (
      t,
    ) async {
      await t.binding.setSurfaceSize(const Size(320, 580));
      addTearDown(() => t.binding.setSurfaceSize(null));
      await t.pumpWidget(
        BlocProvider.value(
          value: bloc,
          child: MaterialApp(
            theme: dark ? ThemeData.dark() : ThemeData.light(),
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(
                context,
              ).copyWith(textScaler: const TextScaler.linear(1.6)),
              child: child!,
            ),
            home: const LoginPage(),
          ),
        ),
      );
      await t.pumpAndSettle();
      await t.enterText(find.byType(TextFormField).first, 'user@example.org');
      Future<void> tap(Finder f) async {
        await t.ensureVisible(f);
        await t.pumpAndSettle();
        await t.tap(f);
        await t.pumpAndSettle();
      }

      await tap(find.byTooltip('Show password'));
      expect(find.byTooltip('Hide password'), findsOneWidget);
      await tap(find.text('Forgot Password?'));
      expect(find.text('user@example.org'), findsOneWidget);
      await tap(find.text('Back to sign in'));
      expect(find.text('Sign In'), findsOneWidget);
      expect(repo.requests, 0);
      expect(t.takeException(), isNull);
    });
  }
  test('new profiles have exactly the allowed participant fields', () {
    final data = UserModel.newParticipant(' Captain ');
    expect(
      data.keys,
      unorderedEquals([
        'displayName',
        'role',
        'accountStatus',
        'schemaVersion',
        'createdAt',
        'updatedAt',
      ]),
    );
    expect(UserModel.fromMap('a', data), captain);
    expect(
      () => UserModel.fromMap('a', {...data, 'accountStatus': 'suspended'}),
      throwsFormatException,
    );
    expect(
      () => UserModel.fromMap('a', {'role': 'Admin'}),
      throwsFormatException,
    );
  });
  test('email validation accepts long domains and rejects malformed input', () {
    expect(Helpers.isValidEmail(' player+1@example.sports '), isTrue);
    expect(Helpers.isValidEmail('bad@@example.org'), isFalse);
    expect(Helpers.isValidEmail('a@b'), isFalse);
  });
  test(
    'upgrade removes credentials twice without losing unrelated preferences',
    () async {
      SharedPreferences.setMockInitialValues({
        'user_password': 'sample',
        'user_email': 'a',
        'user_id': 'a',
        'user_role': 'Admin',
        'remember_me': true,
        'theme': 'dark',
      });
      await clearLegacySession();
      await clearLegacySession();
      expect((await SharedPreferences.getInstance()).getKeys(), {'theme'});
    },
  );
  const login = AuthLoginRequested(
    email: 'a@example.org',
    password: 'examplepassword',
  );
  test('reject duplicate login while pending and redact event text', () async {
    expect(login.toString(), isNot(contains('examplepassword')));
    final done = bloc.stream.firstWhere((s) => s is AuthAuthenticated);
    bloc
      ..add(login)
      ..add(login);
    repo.response.complete(captain);
    await done;
    expect(repo.requests, 1);
  });
  test('never display raw provider errors', () async {
    final failure = bloc.stream.firstWhere((s) => s is AuthError);
    bloc.add(login);
    await Future<void>.delayed(Duration.zero);
    repo.response.completeError(
      FirebaseAuthException(code: 'wrong-password', message: 'secret'),
    );
    expect(
      (await failure as AuthError).message,
      'Check your email and password.',
    );
  });
  test('retry interrupted profile without signing up again', () async {
    final pending = bloc.stream.firstWhere((s) => s is AuthProfileUnavailable);
    bloc.add(
      const AuthSignUpRequested(
        name: 'Captain',
        email: 'a@example.org',
        password: 'sample',
      ),
    );
    await Future<void>.delayed(Duration.zero);
    repo.response.completeError(const ProfileUnavailable());
    await pending;
    repo.current = captain;
    bloc.add(AuthCheckRequested());
    await bloc.stream.firstWhere((s) => s is AuthAuthenticated);
    expect(repo.requests, 1);
  });
  test('restore session and logout', () async {
    repo.current = captain;
    bloc.add(AuthCheckRequested());
    await bloc.stream.firstWhere((s) => s is AuthAuthenticated);
    bloc.add(AuthLogoutRequested());
    await bloc.stream.firstWhere((s) => s is AuthUnauthenticated);
    expect(repo.current, isNull);
  });
  test('external sign-out invalidates session', () async {
    repo.current = captain;
    bloc.add(AuthCheckRequested());
    await bloc.stream.firstWhere((s) => s is AuthAuthenticated);
    repo.current = null;
    repo.sessions.add(null);
    await bloc.stream.firstWhere((s) => s is AuthUnauthenticated);
  });
  testWidgets('signup has no choice of role and validates matching passwords', (
    tester,
  ) async {
    await tester.pumpWidget(
      BlocProvider.value(
        value: bloc,
        child: const MaterialApp(home: SignUpPage()),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Admin'), findsNothing);
    expect(find.text('Select Role'), findsNothing);
    final inputs = find.byType(TextFormField);
    expect(inputs, findsNWidgets(4));
    for (final entry in [
      'Captain',
      'captain@example.org',
      'sample1',
      'sample2',
    ].asMap().entries) {
      await tester.enterText(inputs.at(entry.key), entry.value);
    }
    await tester.ensureVisible(find.byType(ElevatedButton));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(ElevatedButton));
    await tester.pumpAndSettle();
    expect(find.text('Passwords do not match'), findsOneWidget);
    expect(repo.requests, 0);
  });
  for (final signedIn in [false, true]) {
    testWidgets('guard organizer route signedIn=$signedIn', (tester) async {
      await tester.pumpWidget(
        BlocProvider.value(
          value: bloc,
          child: MaterialApp(
            onGenerateRoute: (_) => AppRouter.generateRoute(
              const RouteSettings(name: AppRouter.adminPanel),
              signedIn: signedIn,
              organizer: false,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        signedIn
            ? find.text('Organizer access required.')
            : find.byType(LoginPage),
        findsOneWidget,
      );
      expect(find.text('Remember me'), findsNothing);
    });
  }
}
