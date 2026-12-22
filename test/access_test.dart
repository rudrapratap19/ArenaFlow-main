import 'dart:async';
import 'package:arenaflow/data/models/organizer/organizer_application.dart';
import 'package:arenaflow/data/models/auth/user_model.dart';
import 'package:arenaflow/data/repositories/auth/auth_repository.dart';
import 'package:arenaflow/presentation/blocs/auth/auth_bloc.dart';
import 'package:arenaflow/presentation/views/auth/account_pages.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'auth_test.dart' show FakeAuth, captain;

class AccountFake extends FakeAuth {
  int resets = 0;
  int subscriptions = 0;
  int refreshes = 0;
  bool deliveryFails = false;
  final changes = StreamController<void>.broadcast();
  Restriction? restriction;
  @override
  Future<void> sendVerification() async {
    sends++;
    if (deliveryFails) throw StateError('delivery');
  }

  @override
  Stream<void> profileChanges(UserModel profile) {
    subscriptions++;
    return changes.stream;
  }

  @override
  Future<UserModel?> checkAuthState({bool refreshIdentity = true}) async {
    if (refreshIdentity) refreshes++;
    if (restriction != null) throw AccountRestricted(restriction!);
    return current;
  }

  @override
  Future<void> resetPassword(String email) async {
    resets++;
  }
}

void main() {
  late AccountFake repo;
  late AuthBloc bloc;
  setUp(() {
    repo = AccountFake();
    bloc = AuthBloc(authRepository: repo);
  });
  tearDown(() async {
    await bloc.close();
    await repo.sessions.close();
    await repo.changes.close();
  });
  Future<AuthState> request(AuthEvent event) {
    final result = bloc.stream.firstWhere((s) => s is! AuthLoading);
    bloc.add(event);
    return result;
  }

  const signup = AuthSignUpRequested(
    name: 'Captain',
    email: 'a@example.org',
    password: 'example',
  );
  test('signup sends one link and repeated sends are cooled down', () async {
    repo.unverifiedEmail = signup.email;
    repo.response.complete(captain);
    expect(await request(signup), isA<AuthEmailUnverified>());
    await request(AuthVerificationRequested());
    expect(repo.sends, 1);
  });
  test('delivery failure retains retry', () async {
    repo.unverifiedEmail = signup.email;
    repo.deliveryFails = true;
    repo.response.complete(captain);
    expect((await request(signup) as AuthEmailUnverified).resendAt, isNull);
    repo.deliveryFails = false;
    expect(
      (await request(AuthVerificationRequested()) as AuthEmailUnverified)
          .resendAt,
      isNotNull,
    );
    expect(repo.sends, 2);
  });
  test('unverified restart stays gated until provider confirms', () async {
    repo.current = captain;
    repo.unverifiedEmail = signup.email;
    expect(await request(AuthCheckRequested()), isA<AuthEmailUnverified>());
    expect(repo.sends, 0);
    repo.unverifiedEmail = null;
    expect(await request(AuthCheckRequested()), isA<AuthAuthenticated>());
  });
  for (final restriction in Restriction.values) {
    test('blocked account ${restriction.name} gets restricted state', () async {
      repo.restriction = restriction;
      expect(await request(AuthCheckRequested()), AuthRestricted(restriction));
      expect(await request(AuthLogoutRequested()), isA<AuthUnauthenticated>());
    });
  }
  test(
    'active profile listener receives approval, revocation and suspension',
    () async {
      repo.current = captain;
      await request(AuthCheckRequested());
      repo.current = const UserModel(
        uid: 'a',
        name: 'Captain',
        role: UserRole.organizer,
      );
      repo.changes.add(null);
      final promoted = await bloc.stream.firstWhere(
        (s) => s is AuthAuthenticated,
      );
      expect((promoted as AuthAuthenticated).user.isOrganizer, isTrue);
      repo.current = captain;
      repo.changes.add(null);
      expect(
        await bloc.stream.firstWhere((s) => s is AuthAuthenticated),
        const AuthAuthenticated(user: captain),
      );
      expect(repo.subscriptions, 1);
      expect(repo.refreshes, 1);
      repo.restriction = Restriction.suspended;
      repo.changes.add(null);
      expect(
        await bloc.stream.firstWhere((s) => s is AuthRestricted),
        const AuthRestricted(Restriction.suspended),
      );
    },
  );
  testWidgets('reset validates input and confirms generically', (tester) async {
    final repo = AccountFake();
    addTearDown(repo.sessions.close);
    addTearDown(repo.changes.close);
    await tester.pumpWidget(
      BlocProvider(
        create: (_) => AuthBloc(authRepository: repo),
        child: const MaterialApp(home: ForgotPasswordPage('')),
      ),
    );
    await tester.tap(find.text('Send reset link'));
    await tester.pump();
    expect(find.text('Enter a valid email address'), findsOneWidget);
    expect(repo.resets, 0);
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), signup.email);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send reset link'));
    await tester.pumpAndSettle();
    expect(repo.resets, 1);
    expect(find.textContaining('If an account exists'), findsOneWidget);
    expect(find.textContaining('Resend in'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
  test('organizer submission includes consent without private identity', () {
    const form = OrganizerForm(
      requestedSports: {'football'},
      organization: 'Example FC',
      city: 'Pune',
      category: 'Sports club',
      experience: '',
      reason: 'Host an intercollege tournament',
      accepted: true,
    );
    final data = form.toMap('a' * 20);
    expect(data['status'], 'pending');
    expect(data['termsVersion'], 1);
    expect(data.containsKey('email'), false);
    expect(data.containsKey('reviewedAt'), false);
    expect(OrganizerForm.validate('   ', 2, 80), isNotNull);
  });
}
